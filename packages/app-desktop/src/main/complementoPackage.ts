// Sharing one complemento as a single file (notes/features/comunidad-catalogo.md, phase 1). The file is untrusted:
// what it brings is checked like an installed complemento, shown to the user in full, and nothing is written until they
// accept it. The sha256 of each file only detects a damaged file; whoever makes a package makes its hashes too, so it
// is not a security measure.

import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_FILES, MAX_PLUGIN_BYTES, asText, isSafePath, readPlugin, writeFiles, type BundleFile } from "./dashboardTransfer.js";
import { netUsesIn, permissionsUsedIn } from "./pluginPermissions.js";
import { PLUGIN_ID_RE, readManifest, type PluginManifest } from "./plugins.js";

export const PACKAGE_FORMAT = "ygg-package";
export const PACKAGE_EXTENSION = ".yggpkg.json";
/** The file as text, before it is parsed. Base64 makes the files about a third bigger. */
const MAX_PACKAGE_TEXT = Math.ceil(MAX_PLUGIN_BYTES * 1.4) + 64 * 1024;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * What the catalog never accepts: reading or writing the project's files, running commands and calling any gateway
 * method. The same rule as the community repository's CI (yggdrasil-community/lib/package.mjs), so a complemento that
 * passes there installs here. One place, so it is easy to change if the rule changes.
 */
const BLOCKED_PERMISSION_RE = /^(fs(:write)?$|panes|gateway:)/;

export type PackageFile = { path: string; sha256: string; data: string };
export type YggPackage = {
  format: typeof PACKAGE_FORMAT;
  version: 1;
  kind: "complemento";
  id: string;
  name: string;
  packageVersion: string;
  description: string;
  license: "MIT";
  files: PackageFile[];
};

/** Something that looks like it should not travel: a key, a path of the author's computer or a private address. */
export type Finding = { path: string; line: number; label: string };

const sha256 = (data: Buffer): string => createHash("sha256").update(data).digest("hex");

/** What the install log remembers about a file. The manifest is read without its `status`: publishing from Estudio
 * rewrites it, and that must not count as the person changing the complemento. */
function installedHash(path: string, data: Buffer): string {
  if (path !== "manifest.json") return sha256(data);
  try {
    const { status: _status, ...rest } = JSON.parse(data.toString("utf8")) as Record<string, unknown>;
    return sha256(Buffer.from(JSON.stringify(rest)));
  } catch {
    return sha256(data);
  }
}

// --- what must not leave the computer -------------------------------------------------------------------------------

const START = String.raw`(?<![A-Za-z0-9_])`;
const SECRET_SHAPES: Array<[string, RegExp]> = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Anthropic key", new RegExp(START + "sk-ant-[A-Za-z0-9_-]{16,}")],
  ["API key", new RegExp(START + "sk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{20,}")],
  ["GitHub token", new RegExp(START + "(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})")],
  ["AWS key", new RegExp(START + "AKIA[0-9A-Z]{16}")],
  ["Slack token", new RegExp(START + "xox[abp]-[A-Za-z0-9-]{10,}")],
  ["Google key", new RegExp(START + "AIza[0-9A-Za-z_-]{30,}")],
  ["npm token", new RegExp(START + "npm_[A-Za-z0-9]{36}")],
  ["key in a variable", /\b(?:api[_-]?key|secret|token|password|passwd)\w*["']?\s*[:=]\s*["'][^"'\s]{12,}["']/i],
  ["password in an address", /[a-z][a-z0-9+.-]*:\/\/[^\s:/@"'\\]+:[^\s@/"'\\[\]]{6,}@/i],
];
const PLACEHOLDER = /your|example|change[-_]?me|placeholder|replace|xxx|\.\.\.|<[^>]+>|\$\{/i;
const PERSONAL_SHAPES: Array<[string, RegExp]> = [
  ["a path of the author's computer", /(?:\/Users\/|\/home\/)[A-Za-z0-9._-]+\/|[A-Za-z]:\\+Users\\+[A-Za-z0-9._-]+/],
  ["a private network address", /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/],
  ["a private host", /\b[A-Za-z0-9-]+(?:\.local|\.lan|\.internal|\.ts\.net|\.up\.railway\.app)\b/],
];

/** Where a text file mentions a key, a personal path or a private address. */
export function scanText(path: string, text: string): Finding[] {
  const found: Finding[] = [];
  text.split("\n").forEach((line, i) => {
    for (const [label, re] of SECRET_SHAPES) {
      const m = re.exec(line);
      if (m && !PLACEHOLDER.test(m[0])) found.push({ path, line: i + 1, label });
    }
    for (const [label, re] of PERSONAL_SHAPES) if (re.test(line)) found.push({ path, line: i + 1, label });
  });
  return found;
}

export function scanFiles(files: BundleFile[]): Finding[] {
  return files.flatMap((f) => {
    const text = asText(Buffer.from(f.data, "base64"));
    return text === null ? [] : scanText(f.path, text);
  });
}

// --- what a complemento is allowed to ask for -----------------------------------------------------------------------

export type Check = {
  manifest: PluginManifest | null;
  /** Why it cannot be shared or installed. */
  problems: string[];
  /** What the person should know before accepting. */
  warnings: string[];
};

/** Rejects what the catalog does not accept and lists what deserves a warning. Also reads the code: a call to a
 * blocked API counts even when the manifest does not mention it. */
export async function checkComplemento(id: string, files: BundleFile[]): Promise<Check> {
  const problems: string[] = [];
  const warnings: string[] = [];
  const temp = await mkdtemp(join(tmpdir(), "ygg-pkg-"));
  let manifest: PluginManifest | null = null;
  try {
    await writeFiles(temp, files);
    try {
      manifest = await readManifest(temp);
    } catch (err) {
      return { manifest, problems: [err instanceof Error ? err.message : String(err)], warnings };
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  if (manifest.id !== id) problems.push("El id del manifest no coincide con el del paquete");
  if (!files.some((f) => f.path === (manifest!.entry ?? "index.html"))) problems.push(`Falta el archivo de entrada (${manifest.entry ?? "index.html"})`);

  const declared = manifest.permissions ?? [];
  const used = new Set<string>(declared);
  for (const f of files) {
    if (!/\.(m?js|html?)$/i.test(f.path)) continue;
    const text = asText(Buffer.from(f.data, "base64"));
    if (text === null) continue;
    for (const line of text.split("\n")) for (const p of permissionsUsedIn(line)) used.add(p);
    for (const use of netUsesIn(text)) used.add(use.permission);
  }
  const blocked = [...used].filter((p) => BLOCKED_PERMISSION_RE.test(p));
  if (blocked.length > 0) problems.push(`Usa permisos que el catálogo no acepta: ${blocked.join(", ")}`);

  const nets = [...used].filter((p) => p === "net" || p.startsWith("net:"));
  if (nets.length > 0) warnings.push(`Se conecta a: ${nets.map((n) => n.replace(/^net:?/, "") || "(cualquier dirección)").join(", ")}`);
  if (used.has("microphone")) warnings.push("Puede usar el micrófono");
  if ((manifest.tools?.length ?? 0) > 0) warnings.push(`Ofrece herramientas a tus agentes de terminal: ${manifest.tools!.map((t) => t.name).join(", ")}`);
  return { manifest, problems, warnings };
}

/** A widget lives with the Dashboard (global); anything else belongs to a project. */
export const scopeOf = (manifest: PluginManifest): "global" | "project" => (manifest.views.includes("widget") ? "global" : "project");

// --- exporting ------------------------------------------------------------------------------------------------------

export type ExportResult = { ok: true; package: YggPackage } | { ok: false; problems: string[]; findings: Finding[] };

/** Packs the complemento in `dir`. Nothing is produced when it asks for something the catalog rejects or when its files
 * mention a key or a personal address: the person fixes that and tries again. */
export async function packComplemento(dir: string, id: string): Promise<ExportResult> {
  if (!PLUGIN_ID_RE.test(id)) return { ok: false, problems: ["Id no válido"], findings: [] };
  const files = await readPlugin(dir);
  if (!files) return { ok: false, problems: ["No se encontró el complemento"], findings: [] };
  const check = await checkComplemento(id, files);
  const findings = scanFiles(files);
  if (check.problems.length > 0 || findings.length > 0 || !check.manifest) return { ok: false, problems: check.problems, findings };
  const m = check.manifest;
  return {
    ok: true,
    package: {
      format: PACKAGE_FORMAT,
      version: 1,
      kind: "complemento",
      id,
      name: m.name,
      packageVersion: m.version,
      description: m.description ?? "",
      license: "MIT",
      files: files.map((f) => ({ path: f.path, sha256: sha256(Buffer.from(f.data, "base64")), data: f.data })),
    },
  };
}

export const packageToText = (pkg: YggPackage): string => `${JSON.stringify(pkg, null, 1)}\n`;

// --- reading a file -------------------------------------------------------------------------------------------------

/** Parses and validates the text of a package. Throws a short message when it is not one. */
export function parsePackage(text: string): YggPackage {
  const bad = (why: string): Error => new Error(`El archivo no es un paquete válido: ${why}`);
  if (text.length > MAX_PACKAGE_TEXT) throw bad("es demasiado grande");
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw bad("no es JSON");
  }
  if (!raw || typeof raw !== "object" || raw.format !== PACKAGE_FORMAT) throw bad("no es un paquete de Yggdrasil");
  if (raw.version !== 1) throw bad("versión no soportada");
  if (raw.kind !== "complemento") throw bad("solo se pueden instalar complementos");
  const id = String(raw.id ?? "");
  if (!PLUGIN_ID_RE.test(id)) throw bad("id no válido");
  if (!Array.isArray(raw.files) || raw.files.length === 0 || raw.files.length > MAX_FILES) throw bad("lista de archivos no válida");

  const seen = new Set<string>();
  let total = 0;
  const files = raw.files.map((f: Partial<PackageFile> | null): PackageFile => {
    const path = String(f?.path ?? "");
    const data = String(f?.data ?? "");
    // Names that differ only in case are one file on macOS and Windows.
    if (!isSafePath(path) || path.split("/").some((s) => s.startsWith(".") || s === "node_modules") || seen.has(path.toLowerCase())) throw bad(`ruta no válida (${path})`);
    seen.add(path.toLowerCase());
    if (!BASE64.test(data)) throw bad(`contenido no válido (${path})`);
    const content = Buffer.from(data, "base64");
    total += content.length;
    if (total > MAX_PLUGIN_BYTES) throw bad("es demasiado grande");
    if (sha256(content) !== f?.sha256) throw bad(`el archivo ${path} está dañado`);
    return { path, sha256: sha256(content), data };
  });
  return {
    format: PACKAGE_FORMAT,
    version: 1,
    kind: "complemento",
    id,
    name: String(raw.name ?? id).slice(0, 120),
    packageVersion: String(raw.packageVersion ?? "0.0.0").slice(0, 40),
    description: String(raw.description ?? "").slice(0, 500),
    license: "MIT",
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
  };
}

// --- installing -----------------------------------------------------------------------------------------------------

export type InstallStatus = "new" | "same" | "different";

export type InstallPlan = {
  id: string;
  name: string;
  packageVersion: string;
  description: string;
  scope: "global" | "project";
  /** Why it cannot be installed. */
  rejected?: string;
  /** Needs an open project and there is none. */
  needsProject: boolean;
  status: InstallStatus;
  permissions: string[];
  warnings: string[];
  findings: Finding[];
  files: Array<{ path: string; text: string | null; size: number }>;
};

export type InstallDirs = {
  globalDir: string;
  /** The open project's complementos folder, or null. */
  projectDir: string | null;
};

const targetOf = (scope: "global" | "project", dirs: InstallDirs, id: string): string | null => {
  const base = scope === "global" ? dirs.globalDir : dirs.projectDir;
  return base ? join(base, id) : null;
};

/** Compared as it would be left on disk, so a package that is already installed reads as the same. */
const sameFiles = (installed: BundleFile[], pkg: PackageFile[]): boolean =>
  JSON.stringify(installed.map((f) => [f.path, f.data]).sort()) === JSON.stringify(asDraft(pkg).map((f) => [f.path, f.data]).sort());

export async function planInstall(pkg: YggPackage, dirs: InstallDirs): Promise<InstallPlan> {
  const files = pkg.files.map((f): BundleFile => ({ path: f.path, data: f.data }));
  const check = await checkComplemento(pkg.id, files);
  const findings = scanFiles(files);
  const scope = check.manifest ? scopeOf(check.manifest) : "project";
  const target = targetOf(scope, dirs, pkg.id);
  const installed = target ? await readPlugin(target) : null;
  const status: InstallStatus = !installed ? "new" : sameFiles(installed, pkg.files) ? "same" : "different";
  const rejected = check.problems[0] ?? (!check.manifest ? "Manifest no válido" : undefined);
  return {
    id: pkg.id,
    name: check.manifest?.name ?? pkg.name,
    packageVersion: pkg.packageVersion,
    description: check.manifest?.description ?? pkg.description,
    scope,
    rejected,
    needsProject: scope === "project" && !dirs.projectDir,
    status,
    permissions: check.manifest?.permissions ?? [],
    warnings: check.warnings,
    findings,
    files: pkg.files.map((f) => {
      const content = Buffer.from(f.data, "base64");
      return { path: f.path, text: asText(content), size: content.length };
    }),
  };
}

export type InstallEntry = {
  id: string;
  scope: "global" | "project";
  dir: string;
  packageVersion: string;
  installedAt: string;
  /** Where it came from, when it was installed from the community catalog. */
  source?: { repo: string; commit: string; author: string };
  /** The files as they were left on disk, so a later change by the person can be noticed. */
  files: Array<{ path: string; sha256: string }>;
};

export type InstallChoices = { accepted: boolean; /** Replace a complemento with that id that is already installed. */ replace?: boolean };
export type InstallTarget = InstallDirs & {
  /** One copy of each replaced complemento is kept here. */
  backupDir: string;
};

/** The manifest of what gets installed says "draft": nothing from a stranger shows up in the sidebar or offers tools to
 * the agents until the person publishes it. */
function asDraft<T extends BundleFile>(files: T[]): BundleFile[] {
  return files.map((f) => {
    if (f.path !== "manifest.json") return f;
    const manifest = JSON.parse(Buffer.from(f.data, "base64").toString("utf8")) as Record<string, unknown>;
    return { path: f.path, data: Buffer.from(`${JSON.stringify({ ...manifest, status: "draft" }, null, 2)}\n`).toString("base64") };
  });
}

export async function applyInstall(pkg: YggPackage, choices: InstallChoices, target: InstallTarget): Promise<InstallEntry> {
  // The plan is made again here: nothing the screen said is trusted.
  const plan = await planInstall(pkg, target);
  if (plan.rejected) throw new Error(plan.rejected);
  if (plan.needsProject) throw new Error("Abre un proyecto para instalar este complemento");
  if (choices.accepted !== true) throw new Error("Hay que aceptar que se instalará código antes de continuar");
  if (plan.status === "same") throw new Error("Ya está instalado");
  if (plan.status === "different" && choices.replace !== true) throw new Error("Ya hay un complemento con ese id; hay que elegir reemplazarlo");

  const dir = targetOf(plan.scope, target, pkg.id)!;
  const files = asDraft(pkg.files.map((f) => ({ path: f.path, data: f.data })));
  // Built outside the plugins folder: a half-written complemento must never be picked up from there.
  const staging = join(target.backupDir, `.installing-${pkg.id}`);
  await rm(staging, { recursive: true, force: true });
  await writeFiles(staging, files);
  if (plan.status === "different") {
    const backup = join(target.backupDir, pkg.id);
    await rm(backup, { recursive: true, force: true });
    await mkdir(target.backupDir, { recursive: true });
    await cp(dir, backup, { recursive: true });
    await rm(dir, { recursive: true, force: true });
  }
  await mkdir(join(dir, ".."), { recursive: true });
  await rename(staging, dir);
  return {
    id: pkg.id,
    scope: plan.scope,
    dir,
    packageVersion: pkg.packageVersion,
    installedAt: new Date().toISOString(),
    files: files.map((f) => ({ path: f.path, sha256: installedHash(f.path, Buffer.from(f.data, "base64")) })).sort((a, b) => a.path.localeCompare(b.path)),
  };
}

// --- removing -------------------------------------------------------------------------------------------------------

export type UninstallResult = { removed: true } | { removed: false; changed: string[] };

/** Removes what an install left. When the person changed the files since, it says which and waits for `force`. */
export async function uninstall(entry: InstallEntry, force: boolean): Promise<UninstallResult> {
  const now = (await readPlugin(entry.dir)) ?? [];
  const current = new Map(now.map((f) => [f.path, installedHash(f.path, Buffer.from(f.data, "base64"))]));
  const expected = new Map(entry.files.map((f) => [f.path, f.sha256]));
  const changed = [...new Set([...current.keys(), ...expected.keys()])].filter((p) => current.get(p) !== expected.get(p)).sort();
  if (changed.length > 0 && !force) return { removed: false, changed };
  await rm(entry.dir, { recursive: true, force: true });
  return { removed: true };
}

// --- the log of what was installed ----------------------------------------------------------------------------------

export async function readInstallLog(file: string): Promise<InstallEntry[]> {
  try {
    const parsed = JSON.parse(await readFile(file, "utf8")) as { installs?: InstallEntry[] };
    return Array.isArray(parsed.installs) ? parsed.installs : [];
  } catch {
    return [];
  }
}

export async function writeInstallLog(file: string, installs: InstallEntry[]): Promise<void> {
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, `${JSON.stringify({ installs }, null, 1)}\n`);
}
