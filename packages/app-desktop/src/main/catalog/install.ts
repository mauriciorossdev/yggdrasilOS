// Applies a reviewed plan to a project, records what was added, and takes it out again.

import { CatalogError } from "./errors.js";
import { chmod, mkdir, rm, rmdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  HOOK_FILE,
  MCP_FILE,
  readIfPresent,
  resolveInProject,
  sameJson,
  sha256,
  type HookAddition,
  type InstallPlan,
  type McpAddition,
} from "./plan.js";
import type { ComponentType } from "./source.js";

/** Which version of the third-party notice the interface shows; raise it when the text changes. */
export const NOTICE_VERSION = 1;

export type InstallRecord = {
  type: ComponentType;
  id: string;
  repo: string;
  commit: string;
  installedAt: string;
  accepted: { at: string; noticeVersion: number };
  /** Whole files the component brought (the merged JSON files are tracked by entry instead). */
  files: Array<{ path: string; sha256: string; /** What was there before, in base64; null for a new file. */ previous: string | null }>;
  mcpServers: McpAddition[];
  hooks: HookAddition[];
};

type Store = { installs: InstallRecord[]; /** Merged JSON files that didn't exist before an install. */ created: string[] };

// The record can hold the user's own values (a replaced MCP server with its key, a replaced file), so it lives in the
// app's data, never inside the project where it could be committed. `recordFile` is one file per project.
async function loadStore(recordFile: string): Promise<Store> {
  const raw = await readIfPresent(recordFile);
  const value = raw ? (JSON.parse(raw.toString("utf8")) as Partial<Store>) : {};
  return { installs: value.installs ?? [], created: value.created ?? [] };
}

async function saveStore(recordFile: string, store: Store): Promise<void> {
  if (store.installs.length === 0) return rm(recordFile, { force: true });
  await mkdir(dirname(recordFile), { recursive: true });
  await writeFile(recordFile, `${JSON.stringify(store, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

export async function listInstalls(recordFile: string): Promise<InstallRecord[]> {
  return (await loadStore(recordFile)).installs;
}

/**
 * The id of another installed component that already owns one of this one's files or MCP servers. Several catalogue
 * entries share a name; installing a second one would leave files no record can take out again.
 */
export function ownedBy(installs: InstallRecord[], plan: InstallPlan): string | null {
  const { type, id, files } = plan.component;
  const servers = Object.keys((plan.component.definition?.mcpServers ?? {}) as object);
  const owner = installs.find(
    (r) =>
      !(r.type === type && r.id === id) &&
      (r.files.some((f) => files.some((n) => n.path === f.path)) || r.mcpServers.some((s) => servers.includes(s.name))),
  );
  return owner?.id ?? null;
}

/** Writes exactly the bytes the user reviewed. Nothing is written if any target changed since the plan was made. */
export async function applyPlan(
  projectRoot: string,
  plan: InstallPlan,
  opts: { recordFile: string; accepted: boolean; replaceExisting?: boolean },
): Promise<InstallRecord> {
  if (opts.accepted !== true) throw new CatalogError("notAccepted", "The notice about third-party components has to be accepted first");
  if (plan.conflicts.length > 0 && !opts.replaceExisting) throw new CatalogError("needsReplace", `Needs confirmation to replace: ${plan.conflicts.join(", ")}`, { list: plan.conflicts.join(", ") });

  const store = await loadStore(opts.recordFile);
  const owner = ownedBy(store.installs, plan);
  if (owner) throw new CatalogError("ownedBy", `"${owner}" already installed those files; remove it first`, { id: owner });
  const targets: Array<{ target: string; current: Buffer | null }> = [];
  for (const write of plan.writes) {
    const target = await resolveInProject(projectRoot, write.path);
    const current = await readIfPresent(target);
    if ((current ? sha256(current) : null) !== write.before) throw new CatalogError("changed", `${write.path} changed since it was reviewed; review it again`, { path: write.path });
    targets.push({ target, current });
  }

  let done = 0;
  try {
    for (const [i, write] of plan.writes.entries()) {
      const { target } = targets[i]!;
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, write.content);
      done = i + 1;
      if (write.executable) await chmod(target, 0o755);
    }
  } catch (err) {
    for (const { target, current } of targets.slice(0, done)) {
      if (current) await writeFile(target, current);
      else await rm(target, { force: true });
    }
    throw err;
  }

  const { type, id, repo, commit } = plan.component;
  const earlier = store.installs.find((r) => r.type === type && r.id === id);
  const keptHooks = (earlier?.hooks ?? []).filter((h) => !plan.replacedHooks.some((r) => r.event === h.event && sameJson(r.entry, h.entry)));
  const now = new Date().toISOString();
  const files = plan.writes
    .filter((w) => w.path !== MCP_FILE && w.path !== HOOK_FILE)
    .map((w) => {
      // Reinstalling keeps what the first install replaced, so removing still brings the user's own version back.
      const first = earlier?.files.find((e) => e.path === w.path);
      return { path: w.path, sha256: sha256(w.content), previous: first ? first.previous : (w.previous?.toString("base64") ?? null) };
    });
  const record: InstallRecord = {
    type,
    id,
    repo,
    commit,
    installedAt: now,
    accepted: { at: now, noticeVersion: NOTICE_VERSION },
    files: [...files, ...(earlier?.files.filter((e) => !files.some((f) => f.path === e.path)) ?? [])],
    mcpServers: [
      ...plan.mcpServers.map((s) => {
        const before = earlier?.mcpServers.find((e) => e.name === s.name);
        return before ? { name: s.name, entry: s.entry, ...(before.previous ? { previous: before.previous } : {}) } : s;
      }),
      ...(earlier?.mcpServers.filter((e) => !plan.mcpServers.some((s) => s.name === e.name)) ?? []),
    ],
    hooks: [...keptHooks, ...plan.hooks],
  };
  const created = plan.writes.filter((w) => w.before === null && (w.path === MCP_FILE || w.path === HOOK_FILE)).map((w) => w.path);
  await saveStore(opts.recordFile, {
    installs: [...store.installs.filter((r) => r !== earlier), record],
    created: [...new Set([...store.created, ...created])],
  });
  return record;
}

/** Removing files leaves the folders made for them: drop the ones that are now empty. */
async function removeEmptyFolders(projectRoot: string, path: string): Promise<void> {
  const parts = path.split("/").slice(0, -1);
  while (parts.length > 0) {
    const folder = await resolveInProject(projectRoot, parts.join("/"));
    try {
      await rmdir(folder);
    } catch {
      return; // not empty
    }
    parts.pop();
  }
}

/**
 * Edits one of the merged JSON files, dropping `key` once it is empty. A file an install created is deleted when
 * nothing is left in it. Returns true when it was deleted.
 */
async function editJson(
  projectRoot: string,
  path: string,
  key: string,
  createdByUs: boolean,
  edit: (section: Record<string, unknown>) => void,
): Promise<boolean> {
  const target = await resolveInProject(projectRoot, path);
  const raw = await readIfPresent(target);
  if (!raw) return false;
  const value = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
  const section = (value[key] ?? {}) as Record<string, unknown>;
  edit(section);
  if (Object.keys(section).length > 0) value[key] = section;
  else delete value[key];
  if (createdByUs && Object.keys(value).length === 0) {
    await rm(target);
    await removeEmptyFolders(projectRoot, path);
    return true;
  }
  await writeFile(target, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return false;
}

/** Takes out only what the record says was added. Anything the user changed afterwards stays, and is reported. */
export async function removeInstall(
  projectRoot: string,
  recordFile: string,
  type: ComponentType,
  id: string,
): Promise<{ kept: string[] }> {
  const store = await loadStore(recordFile);
  const record = store.installs.find((r) => r.type === type && r.id === id);
  if (!record) throw new CatalogError("notInstalled", "That component isn't installed here");
  const kept: string[] = [];

  for (const file of record.files) {
    const target = await resolveInProject(projectRoot, file.path);
    const current = await readIfPresent(target);
    if (!current) continue;
    if (sha256(current) !== file.sha256) kept.push(file.path);
    else if (file.previous !== null) await writeFile(target, Buffer.from(file.previous, "base64"));
    else {
      await rm(target);
      await removeEmptyFolders(projectRoot, file.path);
    }
  }
  const gone: string[] = [];
  if (record.mcpServers.length > 0) {
    const deleted = await editJson(projectRoot, MCP_FILE, "mcpServers", store.created.includes(MCP_FILE), (servers) => {
      for (const added of record.mcpServers) {
        if (!Object.hasOwn(servers, added.name)) continue;
        if (!sameJson(servers[added.name], added.entry)) kept.push(`MCP "${added.name}"`);
        else if (added.previous) servers[added.name] = added.previous;
        else delete servers[added.name];
      }
    });
    if (deleted) gone.push(MCP_FILE);
  }
  if (record.hooks.length > 0) {
    const deleted = await editJson(projectRoot, HOOK_FILE, "hooks", store.created.includes(HOOK_FILE), (hooks) => {
      for (const { event, entry } of record.hooks) {
        const list = hooks[event] as unknown[] | undefined;
        const index = list?.findIndex((e) => sameJson(e, entry)) ?? -1;
        if (!list || index === -1) {
          kept.push(`hook ${event}`);
          continue;
        }
        list.splice(index, 1);
        if (list.length === 0) delete hooks[event];
      }
    });
    if (deleted) gone.push(HOOK_FILE);
  }
  await saveStore(recordFile, { installs: store.installs.filter((r) => r !== record), created: store.created.filter((p) => !gone.includes(p)) });
  return { kept };
}
