/**
 * Standalone entry (its own electron-vite bundle, like attentionBridge.ts),
 * run by an Antigravity pane's agent from its shell:
 *
 *   node "$YGG_PANE_CLI" list
 *   node "$YGG_PANE_CLI" write <pane id or title> <message...>   (no quotes needed)
 *   node "$YGG_PANE_CLI" read <pane id or title> [maxChars]
 *
 * `agy` can't load the panes MCP server (it only reads its own global MCP
 * config), so these are the same pane-control routes the MCP shim proxies to.
 * Where to send them and which pane is calling come from the pane's
 * environment (YGG_PANE_URL / YGG_PANE_TOKEN / YGG_PANE_ID, set by
 * terminals.ts). Doing the JSON here means the agent never has to quote or
 * escape a message inside a curl command.
 */

export type PaneInfo = { id: string; title?: string };

/** A pane id, a title (any case) or an unambiguous title prefix → the pane's id. Throws a message the agent can act on. */
export function resolvePane(panes: PaneInfo[], target: string): string {
  const wanted = target.trim().toLowerCase();
  const byId = panes.find((p) => p.id.toLowerCase() === wanted);
  if (byId) return byId.id;
  const exact = panes.filter((p) => (p.title ?? "").trim().toLowerCase() === wanted);
  if (exact.length === 1) return exact[0]!.id;
  const matches = exact.length > 1 ? exact : panes.filter((p) => (p.title ?? "").trim().toLowerCase().startsWith(wanted));
  if (matches.length === 1) return matches[0]!.id;
  const known = panes.map((p) => `${p.id}  ${p.title ?? ""}`).join("\n");
  throw new Error(
    (matches.length > 1 ? `"${target}" matches several panes` : `no pane matches "${target}"`) +
      (known ? `. Panes:\n${known}` : ". There are no panes."),
  );
}

/**
 * `write Agent 2 hola que tal`: the pane's title can have spaces and the message is free text, so there is no
 * delimiter between them. Take the longest run of leading words that is exactly a pane id or title (any case);
 * the rest is the message. Falls back to the first word (an unambiguous title prefix) when none is.
 */
export function splitWriteArgs(panes: PaneInfo[], words: string[]): { id: string; text: string } {
  for (let n = words.length - 1; n >= 1; n--) {
    const candidate = words.slice(0, n).join(" ").toLowerCase();
    const hits = panes.filter((p) => p.id.toLowerCase() === candidate || (p.title ?? "").trim().toLowerCase() === candidate);
    if (hits.length === 1) return { id: hits[0]!.id, text: words.slice(n).join(" ") };
  }
  return { id: resolvePane(panes, words[0] ?? ""), text: words.slice(1).join(" ") };
}

export type Command =
  | { kind: "list" }
  | { kind: "write"; words: string[] }
  | { kind: "read"; target: string; maxChars?: number };

/** argv after the script path → a command, or an error message with the usage. */
export function parseCommand(args: string[]): Command | { error: string } {
  const usage = "usage: list | write <pane id or title> <message...> | read <pane id or title> [maxChars]";
  const [verb, target, ...rest] = args;
  if (verb === "list") return { kind: "list" };
  if (verb === "write") {
    const words = [target, ...rest].filter((w): w is string => !!w);
    return words.length >= 2 ? { kind: "write", words } : { error: `write needs a pane and a message — ${usage}` };
  }
  if (verb === "read") {
    if (!target) return { error: `read needs a pane — ${usage}` };
    const n = Number(rest[0]);
    return { kind: "read", target, maxChars: Number.isFinite(n) && n > 0 ? n : undefined };
  }
  return { error: usage };
}

/** GET /panes answers `{ panes: [...] }` (paneControlServer.ts doListPanes). */
export function panesFrom(body: Record<string, unknown>): PaneInfo[] {
  return Array.isArray(body.panes) ? (body.panes as PaneInfo[]) : [];
}

async function call(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const res = await fetch(`${process.env.YGG_PANE_URL}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${process.env.YGG_PANE_TOKEN}`, "content-type": "application/json" },
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof body.error === "string" ? body.error : `request failed (${res.status})`);
  return body;
}

async function run(args: string[]): Promise<string> {
  if (!process.env.YGG_PANE_URL || !process.env.YGG_PANE_TOKEN) {
    throw new Error("YGG_PANE_URL / YGG_PANE_TOKEN are not set — this only works inside a pane opened by the Yggdrasil app");
  }
  const cmd = parseCommand(args);
  if ("error" in cmd) throw new Error(cmd.error);
  const list = async () => panesFrom(await call("/panes"));
  if (cmd.kind === "list") {
    const self = process.env.YGG_PANE_ID;
    return (await list()).map((p) => `${p.id}  ${p.title ?? ""}${p.id === self ? "  (you)" : ""}`).join("\n") || "no panes";
  }
  if (cmd.kind === "write") {
    const { id, text } = splitWriteArgs(await list(), cmd.words);
    await call(`/panes/${id}/write`, { method: "POST", body: JSON.stringify({ text, sourcePaneId: process.env.YGG_PANE_ID }) });
    return `sent to ${id}`;
  }
  const id = resolvePane(await list(), cmd.target);
  const out = await call(`/panes/${id}/read?maxChars=${cmd.maxChars ?? 4000}`);
  return typeof out.text === "string" ? out.text : "";
}

// Only when run as the CLI itself, not when a test imports the helpers.
if (process.argv[1] && /panesCli\.(js|cjs|mjs)$/.test(process.argv[1])) {
  run(process.argv.slice(2)).then(
    (out) => {
      console.log(out);
    },
    (err) => {
      console.error(`ygg-pane: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    },
  );
}
