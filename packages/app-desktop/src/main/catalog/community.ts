// The Yggdrasil community catalog (the yggdrasil-community repository): reads its index and downloads one package.
// Nothing here runs third-party code or writes to a project. A package is fetched from the commit the index names,
// never from a moving branch, and must match the sha256 the index gives; installing it goes through the same review
// as a package file (complementoPackage.ts), which checks everything again.

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parsePackage, type YggPackage } from "../complementoPackage.js";
import { PLUGIN_ID_RE } from "../plugins.js";
import { CatalogError } from "./errors.js";

export const COMMUNITY_REPO = "mauriciorossdev/yggdrasil-community";
const MAX_PACKAGE_BYTES = 8 * 1024 * 1024;
const MAX_INDEX_BYTES = 4 * 1024 * 1024;
const MAX_ITEMS = 2000;
const COMMIT_RE = /^[0-9a-f]{40}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
// A generic client name: nothing about the user or the project goes out with these requests.
const HEADERS = { "User-Agent": "yggdrasil" };

export type CommunityEntry = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  tags: string[];
  views: string[];
  permissions: string[];
  warnings: string[];
  /** The commit this version lives in, and the hash of its package file. */
  commit: string;
  sha256: string;
  size: number;
  updatedAt: string;
};

export type CommunityOptions = {
  fetchImpl?: typeof fetch;
  cacheDir?: string;
  /** Where the repository's files are served from. Only tests and QA change it. */
  baseUrl?: string;
};

const baseOf = (opts: CommunityOptions): string => (opts.baseUrl ?? process.env.YGGDRASIL_COMMUNITY_URL ?? `https://raw.githubusercontent.com/${COMMUNITY_REPO}`).replace(/\/+$/, "");

async function download(url: string, limit: number, opts: CommunityOptions): Promise<Buffer> {
  const res = await (opts.fetchImpl ?? fetch)(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new CatalogError("download", `Could not download ${url} (HTTP ${res.status})`, { status: res.status, what: url });
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > limit) throw new CatalogError("tooLarge", `${url} is too large`, { limit });
  return data;
}

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");
const words = (value: unknown, max: number, each: number): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(0, max).map((v) => v.slice(0, each)) : [];

/** The entries of an index, with anything that does not look right left out. */
export function parseIndex(raw: unknown): CommunityEntry[] {
  const items = (raw as { version?: unknown; items?: unknown } | null)?.items;
  if ((raw as { version?: unknown } | null)?.version !== 1 || !Array.isArray(items)) throw new CatalogError("shape", "The community catalog has an unexpected shape");
  const entries: CommunityEntry[] = [];
  for (const item of items.slice(0, MAX_ITEMS) as Array<Record<string, unknown>>) {
    const id = text(item?.id, 64);
    if (item?.kind !== "complemento" || !PLUGIN_ID_RE.test(id) || !COMMIT_RE.test(text(item.commit, 40)) || !HASH_RE.test(text(item.sha256, 64))) continue;
    if (item.path !== `complementos/${id}/package.yggpkg.json`) continue;
    entries.push({
      id,
      name: text(item.name, 120) || id,
      version: text(item.version, 40),
      description: text(item.description, 500),
      author: text(item.author, 39),
      tags: words(item.tags, 8, 24),
      views: words(item.views, 6, 16),
      permissions: words(item.permissions, 20, 80),
      warnings: words(item.warnings, 10, 200),
      commit: item.commit as string,
      sha256: item.sha256 as string,
      size: Number(item.size) || 0,
      updatedAt: text(item.updatedAt, 40),
    });
  }
  return entries;
}

/** The catalog. The last copy is kept in `cacheDir` and used when there is no connection. */
export async function listCommunity(opts: CommunityOptions = {}): Promise<CommunityEntry[]> {
  const cacheFile = opts.cacheDir ? join(opts.cacheDir, "community-index.json") : null;
  try {
    const data = await download(`${baseOf(opts)}/main/index.json`, MAX_INDEX_BYTES, opts);
    const entries = parseIndex(JSON.parse(data.toString("utf8")));
    if (cacheFile && opts.cacheDir) {
      await mkdir(opts.cacheDir, { recursive: true });
      await writeFile(cacheFile, JSON.stringify({ version: 1, items: entries.map((e) => ({ ...e, kind: "complemento", path: `complementos/${e.id}/package.yggpkg.json` })) }), "utf8");
    }
    return entries;
  } catch (err) {
    const cached = cacheFile ? await readFile(cacheFile, "utf8").then((t) => parseIndex(JSON.parse(t))).catch(() => null) : null;
    if (cached) return cached;
    throw err;
  }
}

/** The package of one entry, downloaded from its commit and checked against the hash and version the index gave. */
export async function fetchCommunityPackage(entry: CommunityEntry, opts: CommunityOptions = {}): Promise<YggPackage> {
  const data = await download(`${baseOf(opts)}/${entry.commit}/complementos/${entry.id}/package.yggpkg.json`, MAX_PACKAGE_BYTES, opts);
  if (createHash("sha256").update(data).digest("hex") !== entry.sha256) throw new CatalogError("badSource", "The downloaded package does not match the catalog's hash");
  const pkg = parsePackage(data.toString("utf8"));
  if (pkg.id !== entry.id) throw new CatalogError("badSource", "The package is not the one the catalog lists");
  if (entry.version && pkg.packageVersion !== entry.version) throw new CatalogError("badSource", "The package version is not the one the catalog lists");
  return pkg;
}

export const communitySourceUrl = (entry: CommunityEntry): string => `https://github.com/${COMMUNITY_REPO}/tree/${entry.commit}/complementos/${entry.id}`;
