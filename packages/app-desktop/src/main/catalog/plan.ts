// What installing a component would change in a project: the exact bytes to write, what it would replace and what it
// would run. Reads the project, never writes to it.

import { CatalogError } from "./errors.js";
import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import { isSafeRelativePath, type Component } from "./source.js";

export type PlannedWrite = {
  path: string;
  /** sha256 of the file as it is now, or null when it doesn't exist. Applying checks it hasn't changed since. */
  before: string | null;
  previous: Buffer | null;
  content: Buffer;
  executable: boolean;
};

export type HookAddition = { event: string; entry: unknown };
export type McpAddition = { name: string; entry: Record<string, unknown>; previous?: Record<string, unknown> };

export type InstallPlan = {
  component: Component;
  writes: PlannedWrite[];
  /** Names (paths, MCP servers) of the user's own things that would be replaced; installing then needs a separate confirmation. */
  conflicts: string[];
  mcpServers: McpAddition[];
  hooks: HookAddition[];
  /** Entries an earlier version of this same component added, which this install takes out. */
  replacedHooks: HookAddition[];
  /** Command lines the component would run. */
  commands: string[];
  /** Environment variables to define before using it. */
  envVars: string[];
  /** Values the component left for the user to edit that aren't variables. */
  toEdit: string[];
};

export const MCP_FILE = ".mcp.json";
export const HOOK_FILE = ".claude/settings.local.json";
/** The app's own MCP server: a component may not define or replace it. */
const RESERVED_SERVERS = new Set(["yggdrasil"]);
// Not part of a server definition, or (autoApprove) a permission the user didn't give.
const DROPPED_SERVER_KEYS = ["description", "descrption", "autoApprove"];
const PLACEHOLDER_RE = /<[^<>]{2,80}>|\bYOUR[_-][A-Z0-9_-]+|\byour[_-](?:[a-z0-9]+[_-])*(?:key|token|secret|password)(?:[_-]here)?|\bx{6,}\b|\*{4,}/g;
const SECRET_NAME_RE = /key|token|secret|password|passwd|credential|dsn|connection/i;

export const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");

export const sameJson = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Throws unless `path` stays inside the project, following any symlink that already exists on the way. */
export async function resolveInProject(projectRoot: string, path: string): Promise<string> {
  if (!isSafeRelativePath(path)) throw new CatalogError("unsafePath", `Unsafe path: ${path}`, { path });
  const root = await realpath(projectRoot);
  const target = join(root, path);
  const info = await lstat(target).catch(() => null);
  if (info?.isSymbolicLink()) throw new CatalogError("link", `${path} is a link, so nothing is written there`, { path });
  let existing = dirname(target);
  for (;;) {
    const real = await realpath(existing).catch(() => null);
    if (real !== null) {
      if (real !== root && !real.startsWith(root + sep)) throw new CatalogError("outside", `${path} points outside the project`, { path });
      return target;
    }
    existing = dirname(existing);
  }
}

export async function readIfPresent(file: string): Promise<Buffer | null> {
  try {
    return await readFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

function parseObject(raw: Buffer | null, path: string): Record<string, unknown> {
  if (raw === null) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw.toString("utf8"));
  } catch {
    value = null;
  }
  // Replacing a file we can't read would lose whatever the user has in it.
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CatalogError("badJson", `${path} is not valid JSON; fix it first`, { path });
  return value as Record<string, unknown>;
}

const variableName = (...parts: string[]): string =>
  parts.join("_").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "_$1");

/** Swaps the catalogue's "put your key here" markers for `${VARIABLE}` references, so no key goes into the file. */
export function useVariables(server: string, entry: Record<string, unknown>): { entry: Record<string, unknown>; envVars: string[]; toEdit: string[] } {
  const envVars = new Set<string>();
  const toEdit: string[] = [];
  const variable = (name: string): string => {
    envVars.add(name);
    return `\${${name}}`;
  };
  const replaceIn = (text: string, name: string): string => text.replace(PLACEHOLDER_RE, () => variable(name));
  const noteVariables = (text: string): void => {
    for (const m of text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)(:-[^}]*)?\}/g)) if (!m[2]) envVars.add(m[1]!);
    if (/\$\{input:|\/path\/to\/|example\.com/.test(text)) toEdit.push(text);
  };

  const out: Record<string, unknown> = { ...entry };
  for (const key of DROPPED_SERVER_KEYS) delete out[key];
  if (out.env && typeof out.env === "object") {
    out.env = Object.fromEntries(
      Object.entries(out.env as Record<string, unknown>).map(([name, value]) => {
        const text = String(value);
        // A secret-looking name is enough, except for plain settings (MAX_TOKENS=4096, TOKEN_URL=https://…).
        const plain = /^(\d+|true|false|https?:\/\/[^@?]*)$/i.test(text);
        const whole = text === "" || text.replace(PLACEHOLDER_RE, "") === "" || (SECRET_NAME_RE.test(name) && !plain && !text.includes("${"));
        return [name, whole ? variable(variableName(name)) : replaceIn(text, variableName(name))];
      }),
    );
  }
  if (out.headers && typeof out.headers === "object") {
    out.headers = Object.fromEntries(
      Object.entries(out.headers as Record<string, unknown>).map(([name, value]) => [name, replaceIn(String(value), variableName(server, name))]),
    );
  }
  if (Array.isArray(out.args)) out.args = out.args.map((a, i) => (typeof a === "string" ? replaceIn(a, variableName(server, "ARG", String(i + 1))) : a));
  if (typeof out.url === "string") out.url = replaceIn(out.url, variableName(server, "URL_VALUE"));
  for (const part of [out.url, ...(Array.isArray(out.args) ? out.args : []), ...Object.values((out.env ?? {}) as object), ...Object.values((out.headers ?? {}) as object)]) {
    if (typeof part === "string") noteVariables(part);
  }
  // A marker in the command itself is a path to fill in, not something a variable should carry.
  if (typeof out.command === "string" && /<[^<>]{2,80}>|\/path\/to\//.test(out.command)) toEdit.push(out.command);
  return { entry: out, envVars: [...envVars], toEdit };
}

async function write(projectRoot: string, path: string, content: Buffer, executable: boolean): Promise<PlannedWrite | null> {
  const target = await resolveInProject(projectRoot, path);
  const current = await readIfPresent(target);
  if (current?.equals(content)) return null;
  return { path, before: current ? sha256(current) : null, previous: current, content, executable };
}

const json = (value: unknown): Buffer => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");

async function planMcp(projectRoot: string, plan: InstallPlan): Promise<void> {
  const servers = plan.component.definition?.mcpServers;
  if (!servers || typeof servers !== "object") throw new CatalogError("noServer", "This component defines no MCP server");
  const current = await readIfPresent(await resolveInProject(projectRoot, MCP_FILE));
  const file = parseObject(current, MCP_FILE);
  const merged = { ...((file.mcpServers ?? {}) as Record<string, Record<string, unknown>>) };

  for (const [name, raw] of Object.entries(servers as Record<string, Record<string, unknown>>)) {
    if (RESERVED_SERVERS.has(name)) throw new CatalogError("reserved", `"${name}" is the app's own MCP server; this component can't replace it`, { name });
    const { entry, envVars, toEdit } = useVariables(name, raw);
    plan.envVars.push(...envVars);
    plan.toEdit.push(...toEdit);
    const previous = Object.hasOwn(merged, name) ? merged[name] : undefined;
    // The user's own values (often a key) stay when the server is already configured.
    for (const field of ["env", "headers"]) {
      if (previous?.[field]) entry[field] = { ...(entry[field] as object), ...(previous[field] as object) };
    }
    if (typeof entry.command === "string") plan.commands.push([entry.command, ...((entry.args as unknown[]) ?? [])].join(" "));
    else if (typeof entry.url === "string") plan.commands.push(`connects to ${entry.url}`);
    if (previous && sameJson(previous, entry)) continue;
    if (previous) plan.conflicts.push(`MCP "${name}"`);
    merged[name] = entry;
    plan.mcpServers.push({ name, entry, ...(previous ? { previous } : {}) });
  }
  if (plan.mcpServers.length > 0) {
    const planned = await write(projectRoot, MCP_FILE, json({ ...file, mcpServers: merged }), false);
    if (planned) plan.writes.push(planned);
  }
}

function hookCommands(entry: unknown): string[] {
  const hooks = (entry as { hooks?: Array<{ command?: unknown; url?: unknown; prompt?: unknown }> } | null)?.hooks ?? [];
  return hooks.map((h) => String(h.command ?? h.url ?? h.prompt ?? "")).filter(Boolean);
}

async function planHooks(projectRoot: string, plan: InstallPlan, earlier: HookAddition[]): Promise<void> {
  const additions = plan.component.definition?.hooks;
  if (!additions || typeof additions !== "object") throw new CatalogError("noHook", "This component defines no hook");
  const current = await readIfPresent(await resolveInProject(projectRoot, HOOK_FILE));
  const settings = parseObject(current, HOOK_FILE);
  const hooks = { ...((settings.hooks ?? {}) as Record<string, unknown>) };

  // An updated hook must not run next to the version it replaces. Entries the user edited no longer match and stay.
  const wanted = additions as Record<string, unknown[]>;
  for (const old of earlier) {
    const list = hooks[old.event];
    if (!Array.isArray(list) || (wanted[old.event] ?? []).some((e) => sameJson(e, old.entry))) continue;
    const index = list.findIndex((e) => sameJson(e, old.entry));
    if (index === -1) continue;
    const rest = [...list.slice(0, index), ...list.slice(index + 1)];
    if (rest.length > 0) hooks[old.event] = rest;
    else delete hooks[old.event];
    plan.replacedHooks.push(old);
  }

  for (const [event, entries] of Object.entries(additions as Record<string, unknown>)) {
    if (!Array.isArray(entries)) throw new CatalogError("badHook", `Unexpected hook definition for ${event}`, { event });
    const existing = hooks[event] ?? [];
    if (!Array.isArray(existing)) throw new CatalogError("badSettings", `${HOOK_FILE} has an unexpected "${event}" entry; fix it first`, { path: HOOK_FILE, event });
    const list = [...existing];
    for (const entry of entries) {
      plan.commands.push(...hookCommands(entry).map((c) => `${event}: ${c}`));
      if (list.some((e) => sameJson(e, entry))) continue;
      list.push(entry);
      plan.hooks.push({ event, entry });
    }
    hooks[event] = list;
  }
  if (plan.hooks.length > 0 || plan.replacedHooks.length > 0) {
    const planned = await write(projectRoot, HOOK_FILE, json({ ...settings, hooks }), false);
    if (planned) plan.writes.push(planned);
  }
}

/** `earlierHooks`: what a previous install of this component added, from the install record. */
export async function planInstall(projectRoot: string, component: Component, earlierHooks: HookAddition[] = []): Promise<InstallPlan> {
  const plan: InstallPlan = { component, writes: [], conflicts: [], mcpServers: [], hooks: [], replacedHooks: [], commands: [], envVars: [], toEdit: [] };
  for (const file of component.files) {
    const planned = await write(projectRoot, file.path, file.content, file.executable);
    if (!planned) continue;
    if (planned.before !== null) plan.conflicts.push(file.path);
    plan.writes.push(planned);
  }
  if (component.type === "mcp") await planMcp(projectRoot, plan);
  if (component.type === "hook") await planHooks(projectRoot, plan, earlierHooks);
  plan.envVars = [...new Set(plan.envVars)];
  return plan;
}
