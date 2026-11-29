// Reads the aitmpl catalogue and downloads one component from it. Nothing here runs third-party code or writes to a
// project: it only returns bytes, pinned to the commit they came from.

import { CatalogError } from "./errors.js";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type ComponentType = "agent" | "skill" | "mcp" | "hook";

export type CatalogEntry = { id: string; type: ComponentType; name: string; category: string; description: string; downloads: number };

export type ComponentFile = { path: string; content: Buffer; executable: boolean };

export type Component = {
  type: ComponentType;
  /** Catalogue path without extension: "category/name". */
  id: string;
  repo: string;
  commit: string;
  /** Where this component is in `repo`: a file, or a folder for skills. */
  sourcePath: string;
  /** Files that go into the project as they are; `path` is the destination, relative to the project root. */
  files: ComponentFile[];
  /** The component's JSON definition (MCP servers or hooks), still to be merged. */
  definition?: Record<string, unknown>;
  /** The definition's text as downloaded, for review. */
  definitionText?: string;
};

export type SourceOptions = { fetchImpl?: typeof fetch; cacheDir?: string };

const REPO = "davila7/claude-code-templates";
const CATALOG_URL = "https://www.aitmpl.com/api/v1";
const FOLDERS: Record<ComponentType, string> = { agent: "agents", skill: "skills", mcp: "mcps", hook: "hooks" };
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const MAX_FILES = 100;
const MAX_BYTES = 5 * 1024 * 1024;
// A generic client name: nothing about the user or the project goes out with these requests.
const HEADERS = { "User-Agent": "yggdrasil" };

/** A relative path with no "..", no root, no drive letter and no backslashes. */
export function isSafeRelativePath(path: string): boolean {
  if (!path || path.startsWith("/") || path.includes("\\") || path.includes("\0") || /^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

function assertComponentId(id: string): void {
  const parts = id.split("/");
  if (parts.length < 1 || parts.length > 3 || !parts.every((p) => SEGMENT_RE.test(p))) throw new CatalogError("badSource", `Invalid component id: ${id}`);
}

async function get(url: string, opts: SourceOptions, headers: Record<string, string> = {}): Promise<Response> {
  const res = await (opts.fetchImpl ?? fetch)(url, { headers: { ...HEADERS, ...headers }, signal: AbortSignal.timeout(30_000) });
  if (res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0")) {
    const reset = Number(res.headers.get("x-ratelimit-reset"));
    const when = reset > 0 ? `after ${new Date(reset * 1000).toLocaleTimeString()}` : "later";
    throw new CatalogError("rateLimit", `GitHub's request limit was reached. Try again ${when}.`, { time: reset > 0 ? new Date(reset * 1000).toLocaleTimeString() : "—" });
  }
  return res;
}

async function getOk(url: string, opts: SourceOptions, headers?: Record<string, string>): Promise<Response> {
  const res = await get(url, opts, headers);
  if (!res.ok) throw new CatalogError("download", `Could not download ${url} (HTTP ${res.status})`, { status: res.status, what: url });
  return res;
}

async function bytes(res: Response): Promise<Buffer> {
  return Buffer.from(await res.arrayBuffer());
}

/** The catalogue of one type. Kept in `cacheDir` and downloaded again only when the catalogue's version changes. */
export async function listCatalog(type: ComponentType, opts: SourceOptions = {}): Promise<CatalogEntry[]> {
  const folder = FOLDERS[type];
  const cacheFile = opts.cacheDir ? join(opts.cacheDir, `${folder}.json`) : null;
  let cached: { version: string; entries: CatalogEntry[] } | null = null;
  if (cacheFile) cached = await readFile(cacheFile, "utf8").then((t) => JSON.parse(t) as typeof cached).catch(() => null);

  let version = "";
  try {
    version = String(((await (await getOk(`${CATALOG_URL}/version.json`, opts)).json()) as { sha256?: string }).sha256 ?? "");
  } catch (err) {
    if (cached) return cached.entries; // offline: the last copy is better than nothing
    throw err;
  }
  if (cached && version && cached.version === version) return cached.entries;

  const data = (await (await getOk(`${CATALOG_URL}/catalog/${folder}.json`, opts)).json()) as unknown;
  const raw = Array.isArray(data) ? data : Object.values(data as Record<string, unknown>).find(Array.isArray);
  if (!raw) throw new CatalogError("shape", "The catalogue has an unexpected shape");
  const entries: CatalogEntry[] = [];
  for (const item of raw as Array<Record<string, unknown>>) {
    const id = String(item.path ?? "").replace(/\.(md|json)$/, "");
    if (!id.split("/").every((p) => SEGMENT_RE.test(p))) continue;
    entries.push({
      id,
      type,
      name: String(item.name ?? id),
      category: String(item.category ?? ""),
      description: String(item.description ?? ""),
      downloads: Number(item.downloads) || 0,
    });
  }
  if (cacheFile && opts.cacheDir) {
    await mkdir(opts.cacheDir, { recursive: true });
    await writeFile(cacheFile, JSON.stringify({ version, entries }), "utf8");
  }
  return entries;
}

const COMMIT_TTL_MS = 5 * 60_000;
let recentCommit: { sha: string; at: number; fetchImpl: typeof fetch } | null = null;

/**
 * The commit `main` points at now: everything a preview shows is then read from exactly that commit. Remembered for a
 * few minutes, because each question counts against GitHub's hourly limit.
 */
export async function resolveCommit(opts: SourceOptions = {}): Promise<string> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  if (recentCommit?.fetchImpl === fetchImpl && Date.now() - recentCommit.at < COMMIT_TTL_MS) return recentCommit.sha;
  const res = await getOk(`https://api.github.com/repos/${REPO}/commits/main`, opts, { Accept: "application/vnd.github.sha" });
  const sha = (await res.text()).trim();
  if (!COMMIT_RE.test(sha)) throw new CatalogError("shape", "GitHub did not return a commit id");
  recentCommit = { sha, at: Date.now(), fetchImpl };
  return sha;
}

function rawUrl(repo: string, commit: string, path: string): string {
  return `https://raw.githubusercontent.com/${repo}/${commit}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

function checkSize(files: ComponentFile[]): void {
  if (files.length > MAX_FILES) throw new CatalogError("tooMany", `Too many files (limit ${MAX_FILES})`, { limit: MAX_FILES });
  const total = files.reduce((n, f) => n + f.content.length, 0);
  if (total > MAX_BYTES) throw new CatalogError("tooLarge", `Component is too large (limit ${MAX_BYTES} bytes)`, { limit: MAX_BYTES });
}

type ExternalManifest = { repo: string; commit: string; path: string; include: string[] | null };

function parseManifest(text: string): ExternalManifest {
  const m = JSON.parse(text) as Record<string, unknown>;
  const repo = String(m.repo ?? "");
  const commit = String(m.commit ?? "");
  const path = String(m.path ?? "").replace(/^\/+|\/+$/g, "");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.includes("..")) throw new CatalogError("badSource", "source.json: invalid repository");
  if (!COMMIT_RE.test(commit)) throw new CatalogError("badSource", "source.json: the commit must be a full commit id");
  if (path && !isSafeRelativePath(path)) throw new CatalogError("badSource", "source.json: invalid path");
  const include = Array.isArray(m.include) ? m.include.map((p) => String(p).replace(/\/+$/, "")) : null;
  return { repo, commit, path, include };
}

function gitBlobSha(content: Buffer): string {
  return createHash("sha1").update(`blob ${content.length}\0`).update(content).digest("hex");
}

/**
 * A folder of a repository at one commit, with a single API request (the unauthenticated limit is 60 an hour);
 * the files come from the raw host and each one is checked against the commit's hash.
 */
async function downloadTree(
  repo: string,
  commit: string,
  folder: string,
  include: string[] | null,
  destination: string,
  opts: SourceOptions,
): Promise<ComponentFile[]> {
  const treeish = folder ? `${commit}:${folder}` : commit;
  const url = `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(treeish)}?recursive=1`;
  const data = (await (await getOk(url, opts)).json()) as { truncated?: boolean; tree?: Array<{ path: string; type: string; mode: string; sha: string }> };
  if (data.truncated) throw new CatalogError("folderTooBig", `The folder in ${repo} is too large to list`, { repo });
  const files: ComponentFile[] = [];
  for (const entry of data.tree ?? []) {
    if (entry.type !== "blob" || entry.mode === "120000") continue; // folders, submodules and links
    if (include && !include.some((i) => entry.path === i || entry.path.startsWith(`${i}/`))) continue;
    if (!isSafeRelativePath(entry.path)) throw new CatalogError("unsafePath", `Unsafe path in the component: ${entry.path}`, { path: entry.path });
    const content = await bytes(await getOk(rawUrl(repo, commit, folder ? `${folder}/${entry.path}` : entry.path), opts));
    if (gitBlobSha(content) !== entry.sha) throw new CatalogError("mismatch", `${entry.path} does not match the pinned commit`, { path: entry.path });
    const executable = entry.mode === "100755" || /\.(sh|py)$/.test(entry.path);
    files.push({ path: `${destination}/${entry.path}`, content, executable });
    checkSize(files);
  }
  return files;
}

const HOOK_KEYS = new Set(["description", "hooks", "supportingFiles", "tags"]);
const HOOK_DESTINATION_RE = /^\.claude\/(hooks|scripts)\//;

async function downloadHookFiles(
  id: string,
  definition: Record<string, unknown>,
  commit: string,
  opts: SourceOptions,
): Promise<ComponentFile[]> {
  const slash = id.lastIndexOf("/");
  const folder = `cli-tool/components/hooks${slash === -1 ? "" : `/${id.slice(0, slash)}`}`;
  const name = id.slice(slash + 1);
  const files = new Map<string, ComponentFile>();
  const supporting = Array.isArray(definition.supportingFiles) ? definition.supportingFiles : [];
  for (const entry of supporting as Array<{ source?: unknown; destination?: unknown; executable?: unknown }>) {
    const source = String(entry.source ?? "");
    const destination = String(entry.destination ?? "");
    if (!isSafeRelativePath(destination) || !HOOK_DESTINATION_RE.test(destination)) {
      throw new CatalogError("hookOutside", `This hook installs files outside the project (${destination}), so it can't be installed here`, { path: destination });
    }
    if (!isSafeRelativePath(source)) throw new CatalogError("unsafePath", `Unsafe path in the component: ${source}`, { path: source });
    const content = await bytes(await getOk(rawUrl(REPO, commit, `${folder}/${source}`), opts));
    files.set(destination, { path: destination, content, executable: entry.executable === true });
  }
  // A script named after the hook sits next to it without being listed.
  for (const ext of ["py", "sh"]) {
    const destination = `.claude/hooks/${name}.${ext}`;
    if (files.has(destination)) continue;
    const res = await get(rawUrl(REPO, commit, `${folder}/${name}.${ext}`), opts);
    if (res.status === 404) continue;
    if (!res.ok) throw new CatalogError("download", `Could not download ${name}.${ext} (HTTP ${res.status})`, { status: res.status, what: `${name}.${ext}` });
    files.set(destination, { path: destination, content: await bytes(res), executable: true });
  }
  const list = [...files.values()];
  checkSize(list);
  return list;
}

export async function downloadComponent(
  type: ComponentType,
  id: string,
  commit: string,
  opts: SourceOptions = {},
): Promise<Component> {
  assertComponentId(id);
  if (!COMMIT_RE.test(commit)) throw new CatalogError("badSource", "Invalid commit id");
  const name = id.slice(id.lastIndexOf("/") + 1);
  const base = `cli-tool/components/${FOLDERS[type]}/${id}`;
  const sourcePath = type === "agent" ? `${base}.md` : type === "skill" ? base : `${base}.json`;
  const component: Component = { type, id, repo: REPO, commit, sourcePath, files: [] };

  if (type === "agent") {
    const content = await bytes(await getOk(rawUrl(REPO, commit, `${base}.md`), opts));
    component.files = [{ path: `.claude/agents/${name}.md`, content, executable: false }];
  } else if (type === "skill") {
    const destination = `.claude/skills/${name}`;
    const manifest = await get(rawUrl(REPO, commit, `${base}/source.json`), opts);
    if (manifest.ok) {
      const external = parseManifest(await manifest.text());
      component.repo = external.repo;
      component.commit = external.commit;
      component.sourcePath = external.path;
      component.files = await downloadTree(external.repo, external.commit, external.path, external.include, destination, opts);
    } else if (manifest.status === 404) {
      component.files = await downloadTree(REPO, commit, base, null, destination, opts);
    } else {
      throw new CatalogError("download", `Could not read the skill (HTTP ${manifest.status})`, { status: manifest.status, what: id });
    }
    if (!component.files.some((f) => f.path === `${destination}/SKILL.md`)) throw new CatalogError("noSkillMd", "This skill has no SKILL.md");
  } else {
    const text = await (await getOk(rawUrl(REPO, commit, `${base}.json`), opts)).text();
    const definition = JSON.parse(text) as Record<string, unknown>;
    component.definition = definition;
    component.definitionText = text;
    if (type === "hook") {
      const extra = Object.keys(definition).filter((k) => !HOOK_KEYS.has(k));
      if (extra.length > 0) throw new CatalogError("otherSettings", `This hook also changes other settings (${extra.join(", ")}), so it can't be installed here`, { keys: extra.join(", ") });
      component.files = await downloadHookFiles(id, definition, commit, opts);
    }
  }
  return component;
}
