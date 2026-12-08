// Asks a remote MCP server from the catalogue which tools it offers, before it is installed. Only `initialize` and
// `tools/list`: no tool is ever called, no key or saved variable is sent and nothing runs on this computer. What comes
// back is third-party text for a person to read; it never reaches an agent or a model.
// Design: notes/features/aitmpl-mcp-probar.md

import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";

/** What the review can offer for a component: a server to ask, one that needs a key or editing first, or nothing. */
export type ProbeTarget = { url: string; host: string } | "needsSetup" | null;

export type ProbedTool = { name: string; description: string; readOnly: boolean; destructive: boolean };

export type ProbeResult =
  | { status: "ok"; tools: ProbedTool[]; more: boolean }
  | { status: "account" }
  | { status: "failed"; reason: "timeout" | "redirect" | "tooBig" | "blocked" | "answer" };

export type ProbeOptions = {
  fetchImpl?: typeof fetch;
  lookupImpl?: (host: string) => Promise<Array<{ address: string; family: number }>>;
  timeoutMs?: number;
};

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1024 * 1024;
const MAX_PAGES = 5;
const MAX_TOOLS = 200;
const MAX_NAME = 128;
const MAX_DESCRIPTION = 600;

const privateV4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) privateV4.addSubnet(address, prefix, "ipv4");

// For IPv6 it is the other way round: only global unicast passes, minus the ranges that wrap an IPv4 address.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const tunnelledV6 = new BlockList();
tunnelledV6.addSubnet("2001::", 32, "ipv6");
tunnelledV6.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !privateV4.check(address, "ipv4");
  if (family === 6) return globalV6.check(address, "ipv6") && !tunnelledV6.check(address, "ipv6");
  return false;
}

const bare = (hostname: string): string => hostname.replace(/^\[|\]$/g, "");

/** Read from the catalogue's own definition, never from what the project already has (that may hold the user's keys). */
export function probeTarget(definition: Record<string, unknown> | undefined): ProbeTarget {
  const servers = Object.values((definition?.mcpServers ?? {}) as Record<string, Record<string, unknown>>);
  const server = servers.length === 1 ? servers[0] : undefined;
  const raw = server?.url;
  if (!server || typeof raw !== "string" || server.command || server.type === "sse") return null;
  if (server.headers || server.env || /[<>{}$]|YOUR|your[-_]/.test(raw)) return "needsSetup";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const host = bare(url.hostname);
  if (url.protocol !== "https:" || url.username || url.password || /\/sse\/?$/.test(url.pathname)) return null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return null;
  if (isIP(host) && !isPublicAddress(host)) return null;
  return { url: url.href, host: url.host };
}

// Control, zero-width and text-direction characters can make a description read differently from what it says.
const HIDDEN_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]+/gu;

function clean(text: unknown, max: number): string {
  const out = String(text ?? "").replace(HIDDEN_RE, " ").replace(/\s+/g, " ").trim();
  return out.length > max ? `${out.slice(0, max)}…` : out;
}

/** The tool list of a connected server, cut to what is worth showing. Shared with the Docker trial. */
export async function listTools(client: Client, timeout: number): Promise<{ status: "ok"; tools: ProbedTool[]; more: boolean }> {
  const tools: ProbedTool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    // A plain request, not listTools() of the SDK: that one also compiles the server's output schemas.
    const res = await client.request({ method: "tools/list", params: cursor ? { cursor } : {} }, ListToolsResultSchema, { timeout });
    for (const tool of res.tools) {
      if (tools.length === MAX_TOOLS) return { status: "ok", tools, more: true };
      tools.push({
        name: clean(tool.name, MAX_NAME),
        description: clean(tool.description, MAX_DESCRIPTION),
        readOnly: tool.annotations?.readOnlyHint === true,
        destructive: tool.annotations?.destructiveHint === true,
      });
    }
    cursor = res.nextCursor;
    if (!cursor) break;
  }
  return { status: "ok", tools, more: !!cursor };
}

export async function probeServer(target: { url: string }, opts: ProbeOptions = {}): Promise<ProbeResult> {
  const resolve = opts.lookupImpl ?? ((host: string) => lookup(host, { all: true }));
  const stop = new AbortController();
  let outcome: Exclude<ProbeResult, { status: "ok" }> | null = null;
  const end = (result: NonNullable<typeof outcome>): Error => {
    outcome ??= result;
    stop.abort();
    return new Error("probe stopped");
  };
  let received = 0;

  const guarded = async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
    // The optional stream for messages the server starts on its own is of no use here.
    if (init.method === "GET") return new Response(null, { status: 405 });
    const url = new URL(input);
    const host = bare(url.hostname);
    // Checked before every request: a name can point somewhere else the next time it is asked.
    const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await resolve(host);
    if (url.protocol !== "https:" || addresses.length === 0 || !addresses.every((a) => isPublicAddress(a.address))) {
      throw end({ status: "failed", reason: "blocked" });
    }
    const signal = init.signal ? AbortSignal.any([init.signal, stop.signal]) : stop.signal;
    const res = await (opts.fetchImpl ?? fetch)(url, { ...init, signal, redirect: "manual" });
    if (res.status === 401 || res.status === 403) throw end({ status: "account" });
    if (res.status >= 300 && res.status < 400) throw end({ status: "failed", reason: "redirect" });
    if (!res.body) return res;
    const limit = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        received += chunk.byteLength;
        if (received > MAX_BYTES) controller.error(end({ status: "failed", reason: "tooBig" }));
        else controller.enqueue(chunk);
      },
    });
    return new Response(res.body.pipeThrough(limit), { status: res.status, headers: res.headers });
  };

  const transport = new StreamableHTTPClientTransport(new URL(target.url), {
    fetch: guarded,
    requestInit: { headers: { "User-Agent": "yggdrasil" } },
  });
  // No capabilities: the server can't ask this client for a model, for folders or for input.
  const client = new Client({ name: "yggdrasil", version: "1.0.0" });
  const timeout = opts.timeoutMs ?? TIMEOUT_MS;
  const timer = setTimeout(() => end({ status: "failed", reason: "timeout" }), timeout);
  // A stream that stops half way leaves its request waiting, so the whole exchange races the stop signal.
  const stopped = new Promise<never>((_, reject) => stop.signal.addEventListener("abort", () => reject(new Error("probe stopped"))));

  const ask = async (): Promise<ProbeResult> => {
    await client.connect(transport, { timeout });
    return listTools(client, timeout);
  };

  try {
    return await Promise.race([ask(), stopped]);
  } catch {
    // The server's own error text is not shown: it is more third-party text, and rarely useful.
    return outcome ?? { status: "failed", reason: "answer" };
  } finally {
    clearTimeout(timer);
    if (!stop.signal.aborted) {
      const bye = setTimeout(() => stop.abort(), 2_000);
      await transport.terminateSession().catch(() => {});
      clearTimeout(bye);
    }
    stop.abort();
    await client.close().catch(() => {});
  }
}
