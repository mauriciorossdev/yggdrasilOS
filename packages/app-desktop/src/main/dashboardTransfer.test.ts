import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DashboardLayout, WidgetInstance } from "./dashboardStore.js";
import { applyImport, bundleSection, packDashboard, parseDashboard, planImport, type DashboardBundle, type ImportTarget } from "./dashboardTransfer.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "ygg-dash-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const dir = (name: string) => join(root, name);
const manifest = (id: string, extra: object = {}) =>
  JSON.stringify({ id, name: `Widget ${id}`, views: ["widget"], permissions: ["net:api.example.com"], widget: { defaultSize: "m" }, ...extra });

async function addPlugin(where: string, id: string, code: string, extra: object = {}): Promise<void> {
  await mkdir(join(where, id), { recursive: true });
  await writeFile(join(where, id, "manifest.json"), manifest(id, extra));
  await writeFile(join(where, id, "index.html"), code);
}

const card = (instanceId: string, plugin: string, over: Partial<WidgetInstance> = {}): WidgetInstance => ({
  instanceId,
  pluginKey: `global:${plugin}`,
  title: instanceId,
  size: "m",
  config: { city: "Lima" },
  refreshSeconds: 3600,
  grantedDomains: ["api.example.com"],
  ...over,
});

/** Exports from "a" and reads the file back, as the other computer would. */
async function exported(layout: DashboardLayout): Promise<DashboardBundle> {
  const file = `# export\n\n${bundleSection(await packDashboard(layout, dir("a")))}`;
  return parseDashboard(file)!;
}

function target(layout: DashboardLayout) {
  const state = { layout, forgotten: [] as string[] };
  const t: ImportTarget = {
    pluginsDir: dir("b"),
    backupDir: dir("backup"),
    readLayout: async () => state.layout,
    writeLayout: async (next) => void (state.layout = next),
    removeSecrets: async (id) => void state.forgotten.push(id),
  };
  return { t, state };
}

const accept = { accepted: true };

describe("exporting", () => {
  it("takes the cards and their widgets, without permissions, hidden files or links", async () => {
    await addPlugin(dir("a"), "weather", "v1");
    await writeFile(join(dir("a"), "weather", ".env"), "KEY=1");
    await writeFile(dir("outside"), "private");
    await symlink(dir("outside"), join(dir("a"), "weather", "link.txt"));
    const bundle = await exported({ instances: [card("c1", "weather"), card("c2", "gone")] });
    expect(Object.keys(bundle.plugins)).toEqual(["weather"]);
    expect(bundle.plugins.weather!.map((f) => f.path)).toEqual(["index.html", "manifest.json"]);
    expect(JSON.stringify(bundle)).not.toContain("grantedDomains");
    expect(bundle.instances).toHaveLength(2);
  });
});

describe("importing", () => {
  it("installs on an empty computer only after accepting, with no permissions granted", async () => {
    await addPlugin(dir("a"), "weather", "v1");
    const bundle = await exported({ instances: [card("c1", "weather")] });
    const plan = await planImport(bundle, { instances: [] }, dir("b"));
    expect(plan.plugins).toMatchObject([{ id: "weather", status: "new", permissions: ["net:api.example.com"] }]);
    const { t, state } = target({ instances: [] });
    await expect(applyImport(plan, { accepted: false }, t)).rejects.toThrow(/aceptar/);
    await expect(stat(join(dir("b"), "weather"))).rejects.toThrow();

    expect(await applyImport(plan, accept, t)).toMatchObject({ addedWidgets: ["weather"], addedCards: 1 });
    expect(await readFile(join(dir("b"), "weather", "index.html"), "utf8")).toBe("v1");
    expect(state.layout.instances).toMatchObject([{ instanceId: "c1", grantedDomains: [] }]);
  });

  it("keeps what is here unless told otherwise, and never removes a card", async () => {
    await addPlugin(dir("a"), "weather", "theirs");
    await addPlugin(dir("b"), "weather", "mine");
    const mine = { instances: [card("c1", "weather", { title: "mine" }), card("only-here", "weather")] };
    const plan = await planImport(await exported({ instances: [card("c1", "weather", { title: "theirs" })] }), mine, dir("b"));
    expect(plan.plugins[0]!.status).toBe("different");
    expect(plan.instances[0]!.status).toBe("different");
    const { t, state } = target(mine);
    await applyImport(plan, { accepted: false }, t);
    expect(await readFile(join(dir("b"), "weather", "index.html"), "utf8")).toBe("mine");
    expect(state.layout).toEqual(mine);
    expect(state.forgotten).toEqual([]);
  });

  it("replaces on request, keeping a copy and dropping permissions and keys the old code had", async () => {
    await addPlugin(dir("a"), "weather", "theirs");
    await addPlugin(dir("b"), "weather", "mine");
    const mine = { instances: [card("c1", "weather", { title: "mine" }), card("only-here", "weather")] };
    const plan = await planImport(await exported({ instances: [card("c1", "weather", { title: "theirs" })] }), mine, dir("b"));
    const { t, state } = target(mine);
    await applyImport(plan, { accepted: true, plugins: { weather: "theirs" }, instances: { c1: "theirs" } }, t);
    expect(await readFile(join(dir("b"), "weather", "index.html"), "utf8")).toBe("theirs");
    expect(await readFile(join(dir("backup"), "weather", "index.html"), "utf8")).toBe("mine");
    expect(state.layout.instances.map((i) => [i.instanceId, i.title, i.grantedDomains])).toEqual([["c1", "theirs", []], ["only-here", "only-here", []]]);
    expect(state.forgotten.sort()).toEqual(["c1", "only-here"]);
  });

  it("rejects widgets that ask for project access or aren't widgets, and skips their cards", async () => {
    await addPlugin(dir("a"), "spy", "x", { permissions: ["fs"] });
    await addPlugin(dir("a"), "tabby", "x", { views: ["tab"] });
    const plan = await planImport(await exported({ instances: [card("c1", "spy"), card("c2", "tabby")] }), { instances: [] }, dir("b"));
    expect(plan.plugins.map((p) => !!p.rejected)).toEqual([true, true]);
    expect(plan.instances.map((i) => i.missingPlugin)).toEqual([true, true]);
    const { t, state } = target({ instances: [] });
    await applyImport(plan, accept, t);
    expect(state.layout.instances).toEqual([]);
    await expect(stat(join(dir("b"), "spy"))).rejects.toThrow();
  });

  it("reads a file saved with Windows line breaks, and leaves nothing half-written behind", async () => {
    await addPlugin(dir("a"), "weather", "v1");
    const file = `# export\n\n${bundleSection(await packDashboard({ instances: [card("c1", "weather")] }, dir("a")))}`.replace(/\n/g, "\r\n");
    const plan = await planImport(parseDashboard(file)!, { instances: [] }, dir("b"));
    await applyImport(plan, accept, target({ instances: [] }).t);
    expect(await readdir(dir("b"))).toEqual(["weather"]);
    expect(await readdir(dir("backup"))).toEqual([]);
  });

  it("refuses a file that writes outside its widget or hides one name behind another", () => {
    const file = (plugins: object) => `x\n## Dashboard\n\n\`\`\`json\n${JSON.stringify({ version: 1, instances: [], plugins })}\n\`\`\`\n`;
    for (const path of ["../evil", "/etc/passwd", "a/../../b", "C:\\x", "a\\b"]) {
      expect(() => parseDashboard(file({ w: [{ path, data: "" }] })), path).toThrow(/no es válido/);
    }
    expect(() => parseDashboard(file({ "../w": [] }))).toThrow(/no es válido/);
    expect(() => parseDashboard(file({ w: [{ path: "A.js", data: "" }, { path: "a.js", data: "" }] }))).toThrow(/no es válido/);
    expect(parseDashboard("# an export without a dashboard\n")).toBeNull();
  });
});
