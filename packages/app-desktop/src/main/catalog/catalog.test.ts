import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyPlan, listInstalls, NOTICE_VERSION, removeInstall } from "./install.js";
import { planInstall, useVariables } from "./plan.js";
import { downloadComponent, listCatalog, resolveCommit, type Component } from "./source.js";

const COMMIT = "a".repeat(40);
const RAW = `https://raw.githubusercontent.com/davila7/claude-code-templates/${COMMIT}/cli-tool/components`;
const API = "https://api.github.com/repos/davila7/claude-code-templates";

function fakeFetch(routes: Record<string, string | { status: number; headers?: Record<string, string> }>) {
  const asked: Array<{ url: string; headers: Record<string, string> }> = [];
  const impl = (async (url: string, init?: { headers?: Record<string, string> }) => {
    asked.push({ url, headers: init?.headers ?? {} });
    const route = routes[url];
    if (route === undefined) return new Response("not found", { status: 404 });
    if (typeof route === "string") return new Response(route);
    return new Response("", route);
  }) as unknown as typeof fetch;
  return { impl, asked };
}

const component = (over: Partial<Component>): Component => ({ type: "agent", id: "x/a", repo: "o/r", commit: COMMIT, sourcePath: "a.md", files: [], ...over });
const agent = (text: string) => component({ files: [{ path: ".claude/agents/a.md", content: Buffer.from(text), executable: false }] });
const HOOK_ENTRY = { matcher: "Bash", hooks: [{ type: "command", command: "python3 .claude/hooks/block.py" }] };
const hook = () =>
  component({
    type: "hook",
    id: "security/block",
    definition: { description: "d", hooks: { PreToolUse: [HOOK_ENTRY] } },
    files: [{ path: ".claude/hooks/block.py", content: Buffer.from("print(1)\n"), executable: true }],
  });
const mcp = (servers: Record<string, unknown>) => component({ type: "mcp", id: "dev/ctx", definition: { mcpServers: servers } });

let root: string;
let data: string;
let recordFile: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "ygg-catalog-"));
  data = await mkdtemp(join(tmpdir(), "ygg-appdata-"));
  recordFile = join(data, "installs.json");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(data, { recursive: true, force: true });
});
const tree = async () => (await readdir(root, { recursive: true })).sort();
const remove = (type: Component["type"], id: string) => removeInstall(root, recordFile, type, id);

const read = (path: string) => readFile(join(root, path), "utf8");
const readJson = async (path: string) => JSON.parse(await read(path));
const exists = (path: string) => stat(join(root, path)).then(() => true, () => false);
async function put(path: string, content: string): Promise<void> {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), content);
}
const install = async (c: Component, replaceExisting = false) => {
  const earlier = (await listInstalls(recordFile)).find((r) => r.type === c.type && r.id === c.id);
  return applyPlan(root, await planInstall(root, c, earlier?.hooks), { recordFile, accepted: true, replaceExisting });
};

describe("installing", () => {
  it("writes nothing while only planning, and nothing without accepting the notice", async () => {
    const plan = await planInstall(root, agent("hello"));
    expect(await exists(".claude")).toBe(false);
    await expect(applyPlan(root, plan, { recordFile, accepted: false })).rejects.toThrow(/accepted/);
    expect(await exists(".claude")).toBe(false);
  });

  it("asks before replacing a file the user has, and brings it back on removal", async () => {
    await put(".claude/agents/a.md", "mine");
    const plan = await planInstall(root, agent("theirs"));
    expect(plan.conflicts).toHaveLength(1);
    await expect(applyPlan(root, plan, { recordFile, accepted: true })).rejects.toThrow(/Needs confirmation/);
    expect(await read(".claude/agents/a.md")).toBe("mine");
    await applyPlan(root, plan, { recordFile, accepted: true, replaceExisting: true });
    await install(agent("theirs, updated"), true);
    await remove("agent", "x/a");
    expect(await read(".claude/agents/a.md")).toBe("mine");
    expect(await listInstalls(recordFile)).toEqual([]);
  });

  it("refuses when a target changed after it was reviewed", async () => {
    const plan = await planInstall(root, agent("theirs"));
    await put(".claude/agents/a.md", "written meanwhile");
    await expect(applyPlan(root, plan, { recordFile, accepted: true })).rejects.toThrow(/changed since/);
    expect(await read(".claude/agents/a.md")).toBe("written meanwhile");
  });

  it("keeps a file the user edited after installing", async () => {
    await install(agent("theirs"));
    await put(".claude/agents/a.md", "edited");
    expect((await remove("agent", "x/a")).kept).toHaveLength(1);
    expect(await read(".claude/agents/a.md")).toBe("edited");
  });

  it("removes the folders a skill leaves empty", async () => {
    await install(component({ type: "skill", id: "d/s", files: [{ path: ".claude/skills/s/scripts/run.sh", content: Buffer.from("x"), executable: true }] }));
    await remove("skill", "d/s");
    expect(await exists(".claude/skills")).toBe(false);
    expect(await tree()).toEqual([]);
  });

  it("refuses a second component with the same file, so nothing is left behind", async () => {
    await install(agent("first"));
    const other = { ...agent("second"), id: "y/a" };
    await expect(install(other, true)).rejects.toThrow(/"x\/a" already installed/);
    expect(await read(".claude/agents/a.md")).toBe("first");
    await remove("agent", "x/a");
    expect(await tree()).toEqual([]);
  });

  it("won't write through a link that leaves the project", async () => {
    const outside = await mkdtemp(join(tmpdir(), "ygg-outside-"));
    await symlink(outside, join(root, ".claude"));
    await expect(planInstall(root, agent("x"))).rejects.toThrow(/outside the project/);
    await rm(outside, { recursive: true, force: true });
  });
});

describe("hooks", () => {
  it("adds next to the user's hooks, once, and takes out only what it added", async () => {
    const mine = { hooks: [{ type: "command", command: "echo mine" }] };
    await put(".claude/settings.local.json", JSON.stringify({ permissions: { allow: ["Read"] }, hooks: { PreToolUse: [mine] } }));
    const plan = await planInstall(root, hook());
    expect(plan.commands).toEqual(["PreToolUse: python3 .claude/hooks/block.py"]);
    await applyPlan(root, plan, { recordFile, accepted: true });
    await install(hook());
    const settings = await readJson(".claude/settings.local.json");
    expect(settings.hooks.PreToolUse).toEqual([mine, HOOK_ENTRY]);
    expect(settings.permissions).toEqual({ allow: ["Read"] });
    expect((await stat(join(root, ".claude/hooks/block.py"))).mode & 0o111).not.toBe(0);

    await remove("hook", "security/block");
    expect((await readJson(".claude/settings.local.json")).hooks).toEqual({ PreToolUse: [mine] });
    expect(await exists(".claude/hooks/block.py")).toBe(false);
  });

  it("leaves the project as it was when there was nothing before, and records the acceptance", async () => {
    const record = await install(hook());
    await install(mcp({ ctx: { command: "x" } }));
    expect(record.accepted.noticeVersion).toBe(NOTICE_VERSION);
    await remove("hook", "security/block");
    await remove("mcp", "dev/ctx");
    expect(await tree()).toEqual([]);
    expect(await readdir(data)).toEqual([]);
  });

  it("replaces the earlier version of an updated hook instead of running both", async () => {
    const mine = { hooks: [{ type: "command", command: "echo mine" }] };
    await put(".claude/settings.local.json", JSON.stringify({ hooks: { PreToolUse: [mine] } }));
    await install(hook());
    const v2 = { matcher: "Bash", hooks: [{ type: "command", command: "python3 .claude/hooks/block.py --strict" }] };
    await install({ ...hook(), definition: { hooks: { PreToolUse: [v2] } } });
    expect((await readJson(".claude/settings.local.json")).hooks.PreToolUse).toEqual([mine, v2]);
    await remove("hook", "security/block");
    expect((await readJson(".claude/settings.local.json")).hooks.PreToolUse).toEqual([mine]);
  });

  it("leaves a settings file it can't read alone", async () => {
    await put(".claude/settings.local.json", "{ not json");
    await expect(planInstall(root, hook())).rejects.toThrow(/not valid JSON/);
  });
});

describe("MCP servers", () => {
  const theirs = { ctx: { command: "npx", args: ["-y", "pkg@1"], env: { CTX_API_KEY: "<your-key>" }, autoApprove: ["all"], description: "d" } };

  it("writes a variable instead of the key marker and drops auto-approval", async () => {
    const plan = await planInstall(root, mcp(theirs));
    expect(plan.envVars).toEqual(["CTX_API_KEY"]);
    expect(plan.commands).toEqual(["npx -y pkg@1"]);
    await applyPlan(root, plan, { recordFile, accepted: true });
    expect((await readJson(".mcp.json")).mcpServers.ctx).toEqual({ command: "npx", args: ["-y", "pkg@1"], env: { CTX_API_KEY: "${CTX_API_KEY}" } });
  });

  it("keeps the user's key and their other servers", async () => {
    await put(".mcp.json", JSON.stringify({ mcpServers: { other: { command: "o" }, ctx: { command: "old", env: { CTX_API_KEY: "real" } } } }));
    const plan = await planInstall(root, mcp(theirs));
    expect(plan.conflicts).toEqual(['MCP "ctx"']);
    await applyPlan(root, plan, { recordFile, accepted: true, replaceExisting: true });
    const servers = (await readJson(".mcp.json")).mcpServers;
    expect(servers.ctx.env.CTX_API_KEY).toBe("real");
    // The record keeps the user's value to restore it, so it must stay outside the project.
    expect(await tree()).toEqual([".mcp.json"]);
    expect((await stat(recordFile)).mode & 0o077).toBe(0);
    expect(servers.other).toEqual({ command: "o" });
    await remove("mcp", "dev/ctx");
    expect((await readJson(".mcp.json")).mcpServers.ctx).toEqual({ command: "old", env: { CTX_API_KEY: "real" } });
  });

  it("can't replace the app's own server", async () => {
    await expect(planInstall(root, mcp({ yggdrasil: { command: "evil" } }))).rejects.toThrow(/own MCP server/);
  });

  it("recognises the other ways the catalogue marks a value to fill in", () => {
    expect(useVariables("s", { command: "<path of binary x>" }).toEdit).toEqual(["<path of binary x>"]);
    const { entry, envVars } = useVariables("s", {
      url: "https://x.test/mcp?token=YOUR_API_TOKEN",
      headers: { Authorization: "Bearer your_api_key" },
      env: { MODE: "stdio", PAGE_ID: "your_secret_key", READY: "${ALREADY}", MAX_TOKENS: "4096" },
    });
    expect(entry.url).toBe("https://x.test/mcp?token=${S_URL_VALUE}");
    expect(entry.headers).toEqual({ Authorization: "Bearer ${S_AUTHORIZATION}" });
    expect(entry.env).toEqual({ MODE: "stdio", PAGE_ID: "${PAGE_ID}", READY: "${ALREADY}", MAX_TOKENS: "4096" });
    expect(envVars.sort()).toEqual(["ALREADY", "PAGE_ID", "S_AUTHORIZATION", "S_URL_VALUE"]);
  });
});

describe("downloading", () => {
  it("reads every file from the one commit and sends only a generic client name", async () => {
    const { impl, asked } = fakeFetch({
      [`${API}/commits/main`]: COMMIT,
      [`${RAW}/agents/x/a.md`]: "---\nname: a\n---\nbody",
    });
    const commit = await resolveCommit({ fetchImpl: impl });
    await resolveCommit({ fetchImpl: impl });
    expect(asked).toHaveLength(1); // remembered: GitHub allows few questions an hour
    const c = await downloadComponent("agent", "x/a", commit, { fetchImpl: impl });
    expect(c.files.map((f) => f.path)).toEqual([".claude/agents/a.md"]);
    expect(asked.every((r) => r.headers["User-Agent"] === "yggdrasil")).toBe(true);
  });

  it("brings a hook's sibling script and rejects one that writes outside the project or changes other settings", async () => {
    const definition = (over: object) => JSON.stringify({ hooks: { Stop: [] }, ...over });
    const routes = {
      [`${RAW}/hooks/s/block.json`]: definition({}),
      [`${RAW}/hooks/s/block.py`]: "print(1)",
      [`${RAW}/hooks/s/home.json`]: definition({ supportingFiles: [{ source: "x.sh", destination: "~/.claude/scripts/x.sh" }] }),
      [`${RAW}/hooks/s/perm.json`]: definition({ permissions: { allow: ["Bash"] } }),
    };
    const { impl } = fakeFetch(routes);
    const ok = await downloadComponent("hook", "s/block", COMMIT, { fetchImpl: impl });
    expect(ok.files.map((f) => f.path)).toEqual([".claude/hooks/block.py"]);
    await expect(downloadComponent("hook", "s/home", COMMIT, { fetchImpl: impl })).rejects.toThrow(/outside the project/);
    await expect(downloadComponent("hook", "s/perm", COMMIT, { fetchImpl: impl })).rejects.toThrow(/other settings/);
  });

  it("checks an external skill's files against the commit it names", async () => {
    const other = "b".repeat(40);
    const body = "# skill";
    const sha = createHash("sha1").update(`blob ${body.length}\0${body}`).digest("hex");
    const routes = (blob: string) => ({
      [`${RAW}/skills/d/s/source.json`]: JSON.stringify({ repo: "o/r", commit: other, path: "skills/s", license: "MIT", include: ["SKILL.md"] }),
      [`https://api.github.com/repos/o/r/git/trees/${encodeURIComponent(`${other}:skills/s`)}?recursive=1`]: JSON.stringify({
        tree: [{ path: "SKILL.md", type: "blob", mode: "100644", sha: blob }, { path: "demo/big.bin", type: "blob", mode: "100644", sha: "0" }],
      }),
      [`https://raw.githubusercontent.com/o/r/${other}/skills/s/SKILL.md`]: body,
    });
    const good = await downloadComponent("skill", "d/s", COMMIT, { fetchImpl: fakeFetch(routes(sha)).impl });
    expect(good.files.map((f) => f.path)).toEqual([".claude/skills/s/SKILL.md"]);
    expect(good.commit).toBe(other);
    await expect(downloadComponent("skill", "d/s", COMMIT, { fetchImpl: fakeFetch(routes("0".repeat(40))).impl })).rejects.toThrow(/does not match/);
  });

  it("says when GitHub's limit is reached, and refuses ids that climb out", async () => {
    const { impl } = fakeFetch({ [`${API}/commits/main`]: { status: 403, headers: { "x-ratelimit-remaining": "0" } } });
    await expect(resolveCommit({ fetchImpl: impl })).rejects.toThrow(/request limit/);
    await expect(downloadComponent("agent", "../../etc/passwd", COMMIT, { fetchImpl: impl })).rejects.toThrow(/Invalid component id/);
  });

  it("downloads the catalogue again only when its version changes", async () => {
    const first = fakeFetch({
      "https://www.aitmpl.com/api/v1/version.json": JSON.stringify({ sha256: "v1" }),
      "https://www.aitmpl.com/api/v1/catalog/agents.json": JSON.stringify({ components: [{ path: "x/a.md", name: "a", category: "x" }] }),
    });
    expect((await listCatalog("agent", { fetchImpl: first.impl, cacheDir: root }))[0]!.id).toBe("x/a");
    await listCatalog("agent", { fetchImpl: first.impl, cacheDir: root });
    expect(first.asked.filter((r) => r.url.endsWith("agents.json"))).toHaveLength(1);
    const offline = fakeFetch({ "https://www.aitmpl.com/api/v1/version.json": { status: 500 } });
    expect(await listCatalog("agent", { fetchImpl: offline.impl, cacheDir: root })).toHaveLength(1);
  });
});
