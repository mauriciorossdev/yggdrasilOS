import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fetchCommunityPackage, listCommunity, parseIndex, type CommunityEntry } from "./community.js";
import { packageToText, type YggPackage } from "../complementoPackage.js";

const commit = "a".repeat(40);
const sha = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex");

function makePackage(id = "clock", version = "1.0.0"): { pkg: YggPackage; text: string } {
  const manifest = JSON.stringify({ id, name: "Clock", version, views: ["tab"], permissions: [] });
  const files = { "manifest.json": manifest, "index.html": "<h1>hi</h1>" };
  const pkg: YggPackage = {
    format: "ygg-package", version: 1, kind: "complemento", id, name: "Clock", packageVersion: version, description: "", license: "MIT",
    files: Object.entries(files).map(([path, c]) => ({ path, sha256: sha(c), data: Buffer.from(c).toString("base64") })),
  };
  return { pkg, text: packageToText(pkg) };
}

const item = (over: Record<string, unknown> = {}) => ({
  id: "clock", kind: "complemento", name: "Clock", version: "1.0.0", description: "Shows the time", author: "someone", license: "MIT",
  tags: ["clock"], views: ["tab"], permissions: [], warnings: [], path: "complementos/clock/package.yggpkg.json",
  sha256: "b".repeat(64), size: 100, commit, updatedAt: "2026-12-09T00:00:00Z", ...over,
});

const reply = (body: string, status = 200): Response => new Response(body, { status });
const stub = (routes: Record<string, string | number>): { fetchImpl: typeof fetch; urls: string[] } => {
  const urls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    const hit = Object.entries(routes).find(([suffix]) => url.endsWith(suffix));
    if (!hit) return reply("not found", 404);
    return typeof hit[1] === "number" ? reply("x", hit[1]) : reply(hit[1]);
  }) as typeof fetch;
  return { fetchImpl, urls };
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ygg-community-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("parseIndex", () => {
  it("reads the entries of an index", () => {
    expect(parseIndex({ version: 1, items: [item()] })).toEqual([expect.objectContaining({ id: "clock", author: "someone", commit, tags: ["clock"] })]);
  });

  it("leaves out what does not look right instead of trusting it", () => {
    const entries = parseIndex({
      version: 1,
      items: [
        item({ id: "../evil", path: "complementos/../evil/package.yggpkg.json" }),
        item({ id: "other", path: "complementos/clock/package.yggpkg.json" }),
        item({ id: "bad-commit", path: "complementos/bad-commit/package.yggpkg.json", commit: "main" }),
        item({ id: "bad-hash", path: "complementos/bad-hash/package.yggpkg.json", sha256: "zzz" }),
        item({ kind: "team" }),
        item({ id: "ok", path: "complementos/ok/package.yggpkg.json" }),
      ],
    });
    expect(entries.map((e) => e.id)).toEqual(["ok"]);
  });

  it("rejects an index of another shape", () => {
    expect(() => parseIndex({ version: 2, items: [] })).toThrow(/unexpected shape/);
    expect(() => parseIndex(null)).toThrow(/unexpected shape/);
  });
});

describe("listCommunity", () => {
  it("downloads the index, and keeps a copy for when there is no connection", async () => {
    const { fetchImpl, urls } = stub({ "/main/index.json": JSON.stringify({ version: 1, items: [item()] }) });
    expect((await listCommunity({ fetchImpl, cacheDir: dir, baseUrl: "https://example.test/repo" })).map((e) => e.id)).toEqual(["clock"]);
    expect(urls).toEqual(["https://example.test/repo/main/index.json"]);
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect((await listCommunity({ fetchImpl: offline, cacheDir: dir, baseUrl: "https://example.test/repo" })).map((e) => e.id)).toEqual(["clock"]);
  });

  it("fails when there is no connection and no copy", async () => {
    const { fetchImpl } = stub({});
    await expect(listCommunity({ fetchImpl, cacheDir: dir, baseUrl: "https://example.test/repo" })).rejects.toThrow(/HTTP 404/);
  });
});

describe("fetchCommunityPackage", () => {
  const entryFor = (text: string, over: Partial<CommunityEntry> = {}): CommunityEntry =>
    ({ ...parseIndex({ version: 1, items: [item({ sha256: sha(text) })] })[0]!, ...over });

  it("downloads from the commit the index names, never from a branch", async () => {
    const { text } = makePackage();
    const { fetchImpl, urls } = stub({ "/package.yggpkg.json": text });
    const pkg = await fetchCommunityPackage(entryFor(text), { fetchImpl, baseUrl: "https://example.test/repo" });
    expect(pkg.id).toBe("clock");
    expect(urls).toEqual([`https://example.test/repo/${commit}/complementos/clock/package.yggpkg.json`]);
  });

  it("refuses a package whose hash is not the one in the index", async () => {
    const { text } = makePackage();
    const { fetchImpl } = stub({ "/package.yggpkg.json": text });
    await expect(fetchCommunityPackage(entryFor(text, { sha256: "c".repeat(64) }), { fetchImpl, baseUrl: "https://example.test/repo" })).rejects.toThrow(/hash/);
  });

  it("refuses a package that is not the one listed", async () => {
    const other = makePackage("other").text;
    const { fetchImpl } = stub({ "/package.yggpkg.json": other });
    await expect(fetchCommunityPackage(entryFor(other), { fetchImpl, baseUrl: "https://example.test/repo" })).rejects.toThrow(/not the one the catalog lists/);
    const newer = makePackage("clock", "2.0.0").text;
    await expect(fetchCommunityPackage(entryFor(newer), { fetchImpl: stub({ "/package.yggpkg.json": newer }).fetchImpl, baseUrl: "https://example.test/repo" })).rejects.toThrow(/version/);
  });

  it("refuses a package that is not valid even if its hash matches", async () => {
    const broken = JSON.stringify({ format: "ygg-package", version: 1, kind: "complemento", id: "clock", files: [] });
    const { fetchImpl } = stub({ "/package.yggpkg.json": broken });
    await expect(fetchCommunityPackage(entryFor(broken), { fetchImpl, baseUrl: "https://example.test/repo" })).rejects.toThrow(/válido/);
  });

  it("reports a failed download", async () => {
    const { text } = makePackage();
    await expect(fetchCommunityPackage(entryFor(text), { fetchImpl: stub({ "/package.yggpkg.json": 500 }).fetchImpl, baseUrl: "https://example.test/repo" })).rejects.toThrow(/HTTP 500/);
  });
});
