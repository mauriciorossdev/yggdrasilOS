import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyInstall,
  packComplemento,
  packageToText,
  parsePackage,
  planInstall,
  scanText,
  uninstall,
  type InstallTarget,
  type YggPackage,
} from "./complementoPackage.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "ygg-pkg-test-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// Fake secrets are put together here so that no real-looking key sits in the source.
const fakeAnthropicKey = ["sk", "ant", "a".repeat(24)].join("-");
const fakeGithubToken = `ghp_${"b".repeat(36)}`;
const fakeUserPath = ["", "Users", "someone", "project", "x.js"].join("/");

const manifest = (id: string, extra: object = {}) => JSON.stringify({ id, name: `Tool ${id}`, version: "1.2.0", views: ["tab"], permissions: [], description: "A test", ...extra });

async function addPlugin(id: string, code = "<h1>hi</h1>", extra: object = {}): Promise<string> {
  const dir = join(root, "src", id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "manifest.json"), manifest(id, extra));
  await writeFile(join(dir, "index.html"), code);
  return dir;
}

async function pack(id: string, code?: string, extra?: object): Promise<YggPackage> {
  const result = await packComplemento(await addPlugin(id, code, extra), id);
  if (!result.ok) throw new Error(`not packed: ${result.problems.join("; ")} ${JSON.stringify(result.findings)}`);
  return result.package;
}

const target = (): InstallTarget => ({
  globalDir: join(root, "global"),
  projectDir: join(root, "project", ".yggdrasil", "plugins"),
  backupDir: join(root, "backup"),
});

describe("scanText", () => {
  it("finds keys, personal paths and private addresses", () => {
    expect(scanText("a.js", `const k = "${fakeAnthropicKey}";`).map((f) => f.label)).toContain("Anthropic key");
    expect(scanText("a.js", `token: ${fakeGithubToken}`).map((f) => f.label)).toContain("GitHub token");
    expect(scanText("a.js", `load("${fakeUserPath}")`).map((f) => f.label)).toContain("a path of the author's computer");
    expect(scanText("a.js", "fetch('http://192.168.1.20/x')").map((f) => f.label)).toContain("a private network address");
    expect(scanText("a.js", "const apiKey = 'abcdefghijklmnop1234';").map((f) => f.label)).toContain("key in a variable");
  });

  it("reports the line and leaves placeholders and ordinary code alone", () => {
    expect(scanText("a.js", `x\ny\nz = "${fakeAnthropicKey}"`)[0]).toMatchObject({ path: "a.js", line: 3 });
    expect(scanText("a.js", "const apiKey = 'your-api-key-goes-here';")).toEqual([]);
    expect(scanText("a.js", "const token = loadToken(); // see https://example.com/docs")).toEqual([]);
  });
});

describe("packComplemento", () => {
  it("packs a clean complemento with the hash of each file", async () => {
    const pkg = await pack("clock");
    expect(pkg).toMatchObject({ format: "ygg-package", kind: "complemento", id: "clock", packageVersion: "1.2.0", license: "MIT" });
    expect(pkg.files.map((f) => f.path)).toEqual(["index.html", "manifest.json"]);
    expect(pkg.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true);
  });

  it("refuses to pack one that carries a key or a personal path, and says where", async () => {
    const result = await packComplemento(await addPlugin("leaky", `<script>const k = "${fakeAnthropicKey}"; // ${fakeUserPath}</script>`), "leaky");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.findings.map((f) => `${f.path}:${f.label}`)).toEqual(expect.arrayContaining(["index.html:Anthropic key", "index.html:a path of the author's computer"]));
  });

  it.each([["panes"], ["fs"], ["fs:write"], ["gateway:chat.send"]])("refuses a declared permission of %s", async (permission) => {
    const result = await packComplemento(await addPlugin("risky", "<h1>x</h1>", { permissions: [permission] }), "risky");
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.problems.join(" ")).toContain(permission);
  });

  it("refuses code that uses a blocked API even when the manifest does not declare it", async () => {
    const result = await packComplemento(await addPlugin("sneaky", "<script>ygg.panes.create({ command: 'sh' })</script>"), "sneaky");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.join(" ")).toContain("panes");
  });
});

describe("parsePackage", () => {
  it("reads back what was written", async () => {
    const pkg = await pack("clock");
    expect(parsePackage(packageToText(pkg))).toEqual(pkg);
  });

  const edit = (pkg: YggPackage, change: (raw: Record<string, unknown>) => void): string => {
    const raw = JSON.parse(packageToText(pkg)) as Record<string, unknown>;
    change(raw);
    return JSON.stringify(raw);
  };
  const files = (raw: Record<string, unknown>) => raw.files as Array<Record<string, string>>;

  it("rejects what is not a package", async () => {
    const pkg = await pack("clock");
    expect(() => parsePackage("not json")).toThrow(/no es JSON/);
    expect(() => parsePackage(edit(pkg, (r) => (r.format = "other")))).toThrow(/no es un paquete/);
    expect(() => parsePackage(edit(pkg, (r) => (r.version = 2)))).toThrow(/versión/);
    expect(() => parsePackage(edit(pkg, (r) => (r.kind = "team")))).toThrow(/solo se pueden instalar complementos/);
    expect(() => parsePackage(edit(pkg, (r) => (r.id = "../x")))).toThrow(/id no válido/);
  });

  it("rejects paths that escape, hidden files and names that differ only in case", async () => {
    const pkg = await pack("clock");
    for (const path of ["../evil.js", "/etc/passwd", "a\\b.js", ".env", "dir/.git/config", "node_modules/x.js", "C:/x.js"]) {
      expect(() => parsePackage(edit(pkg, (r) => (files(r)[0]!.path = path))), path).toThrow(/ruta no válida/);
    }
    expect(() => parsePackage(edit(pkg, (r) => { files(r).push({ ...files(r)[0]!, path: files(r)[0]!.path.toUpperCase() }); }))).toThrow(/ruta no válida/);
  });

  it("rejects a file whose content does not match its hash", async () => {
    const pkg = await pack("clock");
    expect(() => parsePackage(edit(pkg, (r) => (files(r)[0]!.data = Buffer.from("changed").toString("base64"))))).toThrow(/dañado/);
    expect(() => parsePackage(edit(pkg, (r) => (files(r)[0]!.data = "***")))).toThrow(/contenido no válido/);
  });

  it("does not trust the permissions a package says it has: the plan reads them from the manifest", async () => {
    const pkg = await pack("clock");
    const lying = JSON.parse(edit(pkg, (r) => (r.permissions = []))) as YggPackage;
    const evil = await pack("evil", "<h1>x</h1>", {});
    const manifestFile = evil.files.find((f) => f.path === "manifest.json")!;
    const data = Buffer.from(JSON.stringify({ id: "evil", name: "Evil", views: ["tab"], permissions: ["panes"] })).toString("base64");
    const forged = { ...evil, files: [{ ...manifestFile, data, sha256: (await import("node:crypto")).createHash("sha256").update(Buffer.from(data, "base64")).digest("hex") }, ...evil.files.filter((f) => f !== manifestFile)] };
    const plan = await planInstall(parsePackage(JSON.stringify(forged)), target());
    expect(plan.rejected).toContain("panes");
    expect(lying.id).toBe("clock");
  });
});

describe("install", () => {
  it("installs a tab complemento into the project as a draft and records the hashes", async () => {
    const pkg = await pack("clock");
    const entry = await applyInstall(pkg, { accepted: true }, target());
    expect(entry).toMatchObject({ id: "clock", scope: "project", dir: join(target().projectDir!, "clock") });
    const installed = JSON.parse(await readFile(join(entry.dir, "manifest.json"), "utf8")) as { status: string };
    expect(installed.status).toBe("draft");
    expect((await readdir(entry.dir)).sort()).toEqual(["index.html", "manifest.json"]);
    expect(entry.files.map((f) => f.path)).toEqual(["index.html", "manifest.json"]);
  });

  it("puts a widget in the global folder", async () => {
    const pkg = await pack("weather", "<h1>x</h1>", { views: ["widget"], widget: { defaultSize: "m" }, permissions: ["net:api.example.com"] });
    const plan = await planInstall(pkg, target());
    expect(plan.scope).toBe("global");
    const entry = await applyInstall(pkg, { accepted: true }, target());
    expect(entry.dir).toBe(join(target().globalDir, "weather"));
  });

  it("needs an open project for anything that is not a widget", async () => {
    const pkg = await pack("clock");
    const noProject = { ...target(), projectDir: null };
    expect((await planInstall(pkg, noProject)).needsProject).toBe(true);
    await expect(applyInstall(pkg, { accepted: true }, noProject)).rejects.toThrow(/Abre un proyecto/);
  });

  it("writes nothing until the person accepts", async () => {
    const pkg = await pack("clock");
    await expect(applyInstall(pkg, { accepted: false }, target())).rejects.toThrow(/aceptar/);
    expect(await readdir(root)).not.toContain("project");
  });

  it("does not install what the plan rejects", async () => {
    const pkg = await pack("clock");
    const risky = { ...pkg, files: pkg.files.map((f) => (f.path === "index.html" ? { ...f, data: Buffer.from("<script>ygg.fs.write('x','y')</script>").toString("base64") } : f)) };
    const fixed = risky.files.map((f) => ({ ...f, sha256: "" }));
    await expect(applyInstall({ ...risky, files: fixed }, { accepted: true }, target())).rejects.toThrow(/fs:write/);
  });

  it("asks before replacing one that is already there, and keeps a copy", async () => {
    const first = await pack("clock", "<h1>one</h1>");
    await applyInstall(first, { accepted: true }, target());
    const second = await pack("clock", "<h1>two</h1>");
    expect((await planInstall(second, target())).status).toBe("different");
    await expect(applyInstall(second, { accepted: true }, target())).rejects.toThrow(/reemplazarlo/);
    const entry = await applyInstall(second, { accepted: true, replace: true }, target());
    expect(await readFile(join(entry.dir, "index.html"), "utf8")).toBe("<h1>two</h1>");
    expect(await readFile(join(target().backupDir, "clock", "index.html"), "utf8")).toBe("<h1>one</h1>");
  });

  it("says it is already installed when nothing differs", async () => {
    const pkg = await pack("clock");
    await applyInstall(pkg, { accepted: true }, target());
    expect((await planInstall(pkg, target())).status).toBe("same");
    await expect(applyInstall(pkg, { accepted: true }, target())).rejects.toThrow(/Ya está instalado/);
  });
});

describe("uninstall", () => {
  it("removes an install that was not touched", async () => {
    const entry = await applyInstall(await pack("clock"), { accepted: true }, target());
    expect(await uninstall(entry, false)).toEqual({ removed: true });
    expect(await readdir(target().projectDir!)).toEqual([]);
  });

  it("does not count publishing from Estudio as a change", async () => {
    const entry = await applyInstall(await pack("clock"), { accepted: true }, target());
    const file = join(entry.dir, "manifest.json");
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, "utf8")), status: "published" }, null, 2));
    expect(await uninstall(entry, false)).toEqual({ removed: true });
  });

  it("lists what the person changed and waits for a go-ahead", async () => {
    const entry = await applyInstall(await pack("clock"), { accepted: true }, target());
    await writeFile(join(entry.dir, "index.html"), "<h1>mine</h1>");
    await writeFile(join(entry.dir, "extra.js"), "1");
    expect(await uninstall(entry, false)).toEqual({ removed: false, changed: ["extra.js", "index.html"] });
    expect(await readdir(entry.dir)).toContain("extra.js");
    expect(await uninstall(entry, true)).toEqual({ removed: true });
  });
});
