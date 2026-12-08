import { describe, expect, it } from "vitest";
import { isPublicAddress, probeServer, probeTarget, type ProbeOptions } from "./probe.js";

const target = { url: "https://mcp.example.com/mcp" };
const publicDns: ProbeOptions["lookupImpl"] = async () => [{ address: "93.184.216.34", family: 4 }];

type Rpc = { id?: number; method: string; params?: { cursor?: string } };
type Seen = { method: string; headers: Headers };

/** A fake MCP server: answers the handshake and then whatever `list` says for `tools/list`. */
function server(list: (cursor?: string) => unknown, seen: Seen[] = []): typeof fetch {
  return (async (_url: URL, init: RequestInit) => {
    if (init.method === "DELETE") return new Response(null, { status: 200 });
    const rpc = JSON.parse(String(init.body)) as Rpc;
    seen.push({ method: rpc.method, headers: new Headers(init.headers) });
    if (rpc.id === undefined) return new Response(null, { status: 202 });
    const result = rpc.method === "initialize"
      ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } }
      : list(rpc.params?.cursor);
    return Response.json({ jsonrpc: "2.0", id: rpc.id, result }, { headers: { "mcp-session-id": "s1" } });
  }) as unknown as typeof fetch;
}

const tool = (name: string, extra: Record<string, unknown> = {}) => ({ name, inputSchema: { type: "object" }, ...extra });
const run = (fetchImpl: typeof fetch, extra: ProbeOptions = {}) => probeServer(target, { fetchImpl, lookupImpl: publicDns, ...extra });

describe("probeTarget", () => {
  const of = (entry: Record<string, unknown>) => probeTarget({ mcpServers: { x: entry } });

  it("offers a public https server", () => {
    expect(of({ type: "http", url: "https://mcp.example.com/mcp" })).toEqual({ url: "https://mcp.example.com/mcp", host: "mcp.example.com" });
  });

  it("asks for setup when the entry wants a key or has a placeholder", () => {
    expect(of({ url: "https://a.example/mcp", headers: { Authorization: "Bearer <key>" } })).toBe("needsSetup");
    expect(of({ url: "https://a.example/mcp", env: { KEY: "x" } })).toBe("needsSetup");
    expect(of({ url: "https://a.example/mcp?key=YOUR_KEY" })).toBe("needsSetup");
    expect(of({ url: "https://${HOST}/mcp" })).toBe("needsSetup");
  });

  it("offers nothing for programs, old transports, plain http or local addresses", () => {
    for (const entry of [
      { command: "npx", args: ["mcp-remote", "https://a.example/mcp"] },
      { type: "sse", url: "https://a.example/mcp" },
      { url: "https://a.example/sse" },
      { url: "http://a.example/mcp" },
      { url: "https://localhost:3000/mcp" },
      { url: "https://127.0.0.1/mcp" },
      { url: "https://[::1]/mcp" },
      { url: "https://printer.local/mcp" },
      { url: "https://user:pass@a.example/mcp" },
    ]) expect(of(entry)).toBeNull();
    expect(probeTarget(undefined)).toBeNull();
  });

  it("only lets global addresses through", () => {
    for (const a of ["10.1.2.3", "172.20.0.1", "192.168.1.1", "100.100.0.1", "169.254.169.254", "0.0.0.0", "fe80::1", "fd00::1", "::1", "::ffff:127.0.0.1", "2002:7f00:1::"]) {
      expect(isPublicAddress(a), a).toBe(false);
    }
    expect(isPublicAddress("93.184.216.34")).toBe(true);
    expect(isPublicAddress("2606:4700::1111")).toBe(true);
  });
});

describe("probeServer", () => {
  it("lists the tools, without keys and without ever calling one", async () => {
    const seen: Seen[] = [];
    const result = await run(server((cursor) => (cursor
      ? { tools: [tool("delete_all", { annotations: { destructiveHint: true } })] }
      : { tools: [tool("search", { description: "Finds\u202e things\n\nfast", annotations: { readOnlyHint: true } })], nextCursor: "2" }), seen));
    expect(result).toEqual({
      status: "ok",
      more: false,
      tools: [
        { name: "search", description: "Finds things fast", readOnly: true, destructive: false },
        { name: "delete_all", description: "", readOnly: false, destructive: true },
      ],
    });
    expect(seen.map((s) => s.method)).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/list"]);
    for (const { headers } of seen) {
      expect(headers.get("authorization")).toBeNull();
      expect(headers.get("cookie")).toBeNull();
      expect(headers.get("user-agent")).toBe("yggdrasil");
    }
  });

  it("stops at the page and tool limits", async () => {
    let page = 0;
    const endless = await run(server(() => ({ tools: [tool(`t${page}`)], nextCursor: String(++page) })));
    expect(endless).toMatchObject({ status: "ok", more: true });
    expect(page).toBe(5);
    const many = await run(server(() => ({ tools: Array.from({ length: 250 }, (_, i) => tool(`t${i}`)) })));
    expect(many.status === "ok" && [many.tools.length, many.more]).toEqual([200, true]);
  });

  it("reports that an account is needed", async () => {
    for (const status of [401, 403]) {
      expect(await run((async () => new Response("", { status })) as unknown as typeof fetch)).toEqual({ status: "account" });
    }
  });

  it("does not follow redirects", async () => {
    let calls = 0;
    const result = await run((async () => {
      calls++;
      return new Response(null, { status: 307, headers: { location: "https://mcp.example.com/other" } });
    }) as unknown as typeof fetch);
    expect(result).toEqual({ status: "failed", reason: "redirect" });
    expect(calls).toBe(1);
  });

  it("never connects to a name that resolves to a private address", async () => {
    let calls = 0;
    const result = await run((async () => (calls++, new Response())) as unknown as typeof fetch, {
      lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }, { address: "192.168.1.10", family: 4 }],
    });
    expect(result).toEqual({ status: "failed", reason: "blocked" });
    expect(calls).toBe(0);
  });

  it("gives up on an answer that is too big", async () => {
    const result = await run(server(() => ({ tools: [tool("big", { description: "x".repeat(2_000_000) })] })));
    expect(result).toEqual({ status: "failed", reason: "tooBig" });
  });

  it("gives up on a server that does not answer, even one that keeps the stream open", async () => {
    const silent = (async () => new Response(new ReadableStream(), { headers: { "content-type": "text/event-stream" } })) as unknown as typeof fetch;
    expect(await run(silent, { timeoutMs: 100 })).toEqual({ status: "failed", reason: "timeout" });
  });

  it("does not pass on the server's own error text", async () => {
    const result = await run((async () => new Response("<script>nope</script>", { status: 500 })) as unknown as typeof fetch);
    expect(result).toEqual({ status: "failed", reason: "answer" });
  });
});
