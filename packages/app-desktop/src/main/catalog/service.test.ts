import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createCatalogService } from "./service.js";

const COMMIT = "c".repeat(40);
const sha = (text: string) => createHash("sha1").update(`blob ${text.length}\0${text}`).digest("hex");
let project: string;
let dataDir: string;
let body: string;

const fetchImpl = (async (url: string) => {
  if (url.endsWith("/commits/main")) return new Response(COMMIT);
  if (url.endsWith("/agents/x/a.md")) return new Response(body);
  if (url.endsWith("/mcps/x/m.json")) return Response.json({ mcpServers: { m: { command: "run", env: { M_API_KEY: "<your-key>" } } } });
  if (url.endsWith("/mcps/x/r.json")) return Response.json({ mcpServers: { r: { type: "http", url: "https://mcp.example.com/mcp" } } });
  if (url.endsWith("/skills/x/s/source.json")) return new Response("", { status: 404 });
  if (url.includes("/git/trees/")) return Response.json({ tree: ["SKILL.md", "scripts/audit.mjs"].map((path) => ({ path, type: "blob", mode: "100644", sha: sha("x") })) });
  if (url.includes("/skills/x/s/")) return new Response("x");
  return new Response("", { status: 404 });
}) as unknown as typeof fetch;

beforeEach(async () => {
  project = await mkdtemp(join(tmpdir(), "ygg-svc-project-"));
  dataDir = await mkdtemp(join(tmpdir(), "ygg-svc-data-"));
  body = "reviewed";
});
afterEach(async () => {
  await rm(project, { recursive: true, force: true });
  await rm(dataDir, { recursive: true, force: true });
});

it("installs the bytes that were previewed, even if the source changes afterwards", async () => {
  const service = createCatalogService({ dataDir, fetchImpl });
  const preview = await service.preview(project, "agent", "x/a");
  expect(preview.files).toMatchObject([{ path: ".claude/agents/a.md", text: "reviewed", isNew: true }]);
  expect(preview.sourceUrl).toBe(`https://github.com/davila7/claude-code-templates/blob/${COMMIT}/cli-tool/components/agents/x/a.md`);
  body = "changed upstream";
  expect(() => service.role(project, preview.planId, false)).toThrow(/accepted/);
  expect(service.role(project, preview.planId, true)).toEqual({ label: "a", prompt: "reviewed", source: { id: "x/a", repo: "davila7/claude-code-templates", commit: COMMIT } });

  await expect(service.install(project, preview.planId, { accepted: false })).rejects.toThrow(/accepted/);
  await expect(service.install("/another/project", preview.planId, { accepted: true })).rejects.toThrow(/expired/);
  await service.install(project, preview.planId, { accepted: true });

  expect(await readFile(join(project, ".claude/agents/a.md"), "utf8")).toBe("reviewed");
  expect(await service.installed(project)).toMatchObject([{ type: "agent", id: "x/a", commit: COMMIT }]);
  await expect(service.install(project, preview.planId, { accepted: true })).rejects.toThrow(/expired/);
  expect(await service.remove(project, "agent", "x/a")).toEqual({ kept: [] });
  expect(await service.installed(project)).toEqual([]);
});

it("flags a skill's scripts even when they aren't marked executable", async () => {
  const preview = await createCatalogService({ dataDir, fetchImpl }).preview(project, "skill", "x/s");
  expect(preview.files.filter((f) => f.script).map((f) => f.path)).toEqual([".claude/skills/s/scripts/audit.mjs"]);
});

it("shows only what gets added to a shared file, without the user's keys or the app's token", async () => {
  const existing = { mcpServers: { yggdrasil: { command: "app", env: { PANE_CONTROL_TOKEN: "app-token" } }, m: { command: "old", env: { M_API_KEY: "user-key" } } } };
  await writeFile(join(project, ".mcp.json"), JSON.stringify(existing));
  const preview = await createCatalogService({ dataDir, fetchImpl }).preview(project, "mcp", "x/m");
  expect(preview.files).toMatchObject([{ path: ".mcp.json", merge: true }]);
  expect(JSON.stringify(preview)).not.toMatch(/app-token|user-key/);
  expect(preview.conflicts).toEqual(['MCP "m"']);
});

it("takes the front matter out of a role, so its tool list is not mistaken for a permission", async () => {
  body = "---\nname: a\ntools: Bash, Write\nmodel: opus\n---\n\nYou test.\n---\nKeep this rule.";
  const service = createCatalogService({ dataDir, fetchImpl });
  const preview = await service.preview(project, "agent", "x/a");
  expect(service.role(project, preview.planId, true).prompt).toBe("You test.\n---\nKeep this rule.");
});

it("offers to ask a remote server for its tools, only for the project that reviewed it", async () => {
  const asked: string[] = [];
  const service = createCatalogService({
    dataDir,
    fetchImpl,
    probe: {
      lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchImpl: (async (url: URL) => (asked.push(url.href), new Response("", { status: 401 }))) as unknown as typeof fetch,
    },
  });
  const local = await service.preview(project, "mcp", "x/m");
  expect(local.probe).toBeNull();
  await expect(service.probe(project, local.planId)).rejects.toThrow(/no server/);

  const remote = await service.preview(project, "mcp", "x/r");
  expect(remote.probe).toEqual({ host: "mcp.example.com" });
  expect(asked).toEqual([]);
  await expect(service.probe("/another/project", remote.planId)).rejects.toThrow(/expired/);
  expect(await service.probe(project, remote.planId)).toEqual({ status: "account" });
  expect(asked).toEqual(["https://mcp.example.com/mcp"]);
});
