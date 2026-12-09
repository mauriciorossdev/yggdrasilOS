// Moving a Dashboard to another computer inside the Export / Import file: the cards and the code of the widgets they
// use, never secrets or granted domains (notes/features/dashboard.md, R3). The file is untrusted: what it brings is
// validated like an installed plugin and nothing is written until the user accepts what they reviewed.

import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sanitizeInstance, type DashboardLayout, type WidgetInstance } from "./dashboardStore.js";
import { PLUGIN_ID_RE, readManifest } from "./plugins.js";

export const DASHBOARD_HEADING = "## Dashboard";

export const MAX_FILES = 100;
export const MAX_PLUGIN_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_INSTANCES = 100;
/** A Dashboard widget has no access to projects; an imported one doesn't get to ask for it. */
const PROJECT_PERMISSION_RE = /^(fs|fs:write|panes|gateway:)/;

type BundleInstance = Omit<WidgetInstance, "grantedDomains">;
export type BundleFile = { path: string; data: string };
export type DashboardBundle = { version: 1; instances: BundleInstance[]; plugins: Record<string, BundleFile[]> };

export type Status = "new" | "same" | "different";

export type PluginPlan = {
  id: string;
  /** Why it can't be installed; the rest of the plan goes on without it. */
  rejected?: string;
  status: Status;
  name: string;
  permissions: string[];
  /** Tools the plugin offers to agents. */
  tools: string[];
  files: Array<{ path: string; text: string | null; size: number }>;
};

export type InstancePlan = {
  instanceId: string;
  pluginId: string;
  title: string;
  status: Status;
  /** True when its widget is neither installed here nor usable from the file. */
  missingPlugin: boolean;
};

export type DashboardPlan = { bundle: DashboardBundle; plugins: PluginPlan[]; instances: InstancePlan[] };

export type Choice = "mine" | "theirs";
export type ImportChoices = { accepted: boolean; plugins?: Record<string, Choice>; instances?: Record<string, Choice> };
export type ImportResult = { addedWidgets: string[]; replacedWidgets: string[]; addedCards: number; replacedCards: number };

const pluginIdOf = (pluginKey: string): string => pluginKey.slice("global:".length);

export function isSafePath(path: string): boolean {
  if (!path || path.startsWith("/") || path.includes("\\") || path.includes("\0") || /^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

/** The files of an installed plugin; links, version control and dependencies stay behind. */
export async function readPlugin(dir: string): Promise<BundleFile[] | null> {
  const files: BundleFile[] = [];
  let total = 0;
  const walk = async (rel: string): Promise<void> => {
    for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) {
        const content = await readFile(join(dir, path));
        total += content.length;
        if (files.length >= MAX_FILES || total > MAX_PLUGIN_BYTES) throw new Error(`El widget en ${dir} es demasiado grande para exportar`);
        files.push({ path, data: content.toString("base64") });
      }
    }
  };
  try {
    await walk("");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

function toBundleInstance({ grantedDomains: _granted, ...rest }: WidgetInstance): BundleInstance {
  return rest;
}

export async function packDashboard(layout: DashboardLayout, pluginsDir: string): Promise<DashboardBundle> {
  const plugins: DashboardBundle["plugins"] = {};
  let total = 0;
  for (const id of new Set(layout.instances.map((i) => pluginIdOf(i.pluginKey)))) {
    if (!PLUGIN_ID_RE.test(id)) continue;
    const files = await readPlugin(join(pluginsDir, id));
    if (!files) continue;
    total += files.reduce((n, f) => n + Buffer.byteLength(f.data, "base64"), 0);
    if (total > MAX_TOTAL_BYTES) throw new Error("Los widgets del Dashboard son demasiado grandes para exportar");
    plugins[id] = files;
  }
  return { version: 1, instances: layout.instances.map(toBundleInstance), plugins };
}

export function bundleSection(bundle: DashboardBundle): string {
  return [
    DASHBOARD_HEADING,
    "",
    "Dashboard cards and the code of the widgets they use. Secrets and network permissions are not included.",
    "",
    "```json",
    JSON.stringify(bundle),
    "```",
    "",
  ].join("\n");
}

/** The Dashboard block of an export, or null when the file has none. Throws when it has one that isn't valid. */
export function parseDashboard(markdown: string): DashboardBundle | null {
  markdown = markdown.replace(/\r\n/g, "\n"); // a file edited on Windows
  const at = markdown.indexOf(`\n${DASHBOARD_HEADING}\n`);
  if (at === -1) return null;
  const block = /```json\n([\s\S]*?)\n```/.exec(markdown.slice(at))?.[1];
  const bad = new Error("El bloque del Dashboard no es válido");
  if (!block || block.length > MAX_TOTAL_BYTES * 2) throw bad;
  let raw: Partial<DashboardBundle>;
  try {
    raw = JSON.parse(block) as Partial<DashboardBundle>;
  } catch {
    throw bad;
  }
  if (raw.version !== 1 || !Array.isArray(raw.instances) || !raw.plugins || typeof raw.plugins !== "object") throw bad;
  if (raw.instances.length > MAX_INSTANCES) throw bad;

  const seen = new Set<string>();
  const instances = raw.instances.flatMap((i) => {
    const clean = sanitizeInstance(i);
    if (!clean || !PLUGIN_ID_RE.test(pluginIdOf(clean.pluginKey)) || seen.has(clean.instanceId)) return [];
    seen.add(clean.instanceId);
    return [toBundleInstance(clean)];
  });

  const plugins: DashboardBundle["plugins"] = {};
  let total = 0;
  for (const [id, files] of Object.entries(raw.plugins)) {
    if (!PLUGIN_ID_RE.test(id) || !Array.isArray(files) || files.length > MAX_FILES) throw bad;
    let size = 0;
    const paths = new Set<string>();
    plugins[id] = files.map((f) => {
      const path = String(f?.path ?? "");
      const data = String(f?.data ?? "");
      // Names that differ only in case are one file on macOS and Windows.
      if (!isSafePath(path) || paths.has(path.toLowerCase())) throw bad;
      paths.add(path.toLowerCase());
      size += Buffer.byteLength(data, "base64");
      return { path, data };
    });
    total += size;
    if (size > MAX_PLUGIN_BYTES || total > MAX_TOTAL_BYTES) throw bad;
  }
  return { version: 1, instances, plugins };
}

export async function writeFiles(dir: string, files: BundleFile[]): Promise<void> {
  for (const file of files) {
    const target = join(dir, file.path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(file.data, "base64"));
  }
}

export function asText(content: Buffer): string | null {
  if (content.includes(0)) return null;
  const text = content.toString("utf8");
  return Buffer.from(text, "utf8").equals(content) ? text : null;
}

async function describePlugin(id: string, files: BundleFile[], pluginsDir: string): Promise<PluginPlan> {
  const installed = await readPlugin(join(pluginsDir, id));
  const sorted = [...files].sort((a, b) => a.path.localeCompare(b.path));
  const status: Status = !installed ? "new" : JSON.stringify(installed) === JSON.stringify(sorted) ? "same" : "different";
  const view = {
    id,
    status,
    name: id,
    permissions: [] as string[],
    tools: [] as string[],
    files: sorted.map((f) => {
      const content = Buffer.from(f.data, "base64");
      return { path: f.path, text: asText(content), size: content.length };
    }),
  };

  const temp = await mkdtemp(join(tmpdir(), "ygg-widget-"));
  try {
    await writeFiles(temp, files);
    const manifest = await readManifest(temp);
    const permissions = manifest.permissions ?? [];
    const described = { ...view, name: manifest.name, permissions, tools: (manifest.tools ?? []).map((t) => t.name) };
    if (manifest.id !== id) return { ...described, rejected: "El id del manifest no coincide con el del widget" };
    if (!manifest.views.includes("widget")) return { ...described, rejected: "No es un widget del Dashboard" };
    const forbidden = permissions.filter((p) => PROJECT_PERMISSION_RE.test(p));
    if (forbidden.length > 0) return { ...described, rejected: `Pide acceso a proyectos (${forbidden.join(", ")})` };
    return described;
  } catch (err) {
    return { ...view, rejected: err instanceof Error ? err.message : String(err) };
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

const settingsOf = (i: BundleInstance): string => JSON.stringify([i.pluginKey, i.title, i.size, i.refreshSeconds, Object.entries(i.config).sort(([a], [b]) => a.localeCompare(b))]);

export async function planImport(bundle: DashboardBundle, layout: DashboardLayout, pluginsDir: string): Promise<DashboardPlan> {
  const plugins: PluginPlan[] = [];
  for (const [id, files] of Object.entries(bundle.plugins)) plugins.push(await describePlugin(id, files, pluginsDir));

  const instances: InstancePlan[] = [];
  for (const instance of bundle.instances) {
    const pluginId = pluginIdOf(instance.pluginKey);
    const mine = layout.instances.find((i) => i.instanceId === instance.instanceId);
    const usable = plugins.some((p) => p.id === pluginId && !p.rejected) || (await readPlugin(join(pluginsDir, pluginId))) !== null;
    instances.push({
      instanceId: instance.instanceId,
      pluginId,
      title: instance.title,
      status: !mine ? "new" : settingsOf(toBundleInstance(mine)) === settingsOf(instance) ? "same" : "different",
      missingPlugin: !usable,
    });
  }
  return { bundle, plugins, instances };
}

export type ImportTarget = {
  pluginsDir: string;
  /** One copy of each replaced widget is kept here. */
  backupDir: string;
  readLayout: () => Promise<DashboardLayout>;
  writeLayout: (layout: DashboardLayout) => Promise<unknown>;
  removeSecrets: (instanceId: string) => Promise<void>;
};

export async function applyImport(plan: DashboardPlan, choices: ImportChoices, target: ImportTarget): Promise<ImportResult> {
  const result: ImportResult = { addedWidgets: [], replacedWidgets: [], addedCards: 0, replacedCards: 0 };
  // Anything not chosen keeps what is here.
  const install = plan.plugins.filter((p) => !p.rejected && (p.status === "new" || (p.status === "different" && choices.plugins?.[p.id] === "theirs")));
  if (install.length > 0 && choices.accepted !== true) throw new Error("Hay que aceptar que se instalará código antes de importar");

  for (const plugin of install) {
    const dir = join(target.pluginsDir, plugin.id);
    // Built outside the plugins folder: a half-written widget must never be picked up from there.
    const staging = join(target.backupDir, `.importing-${plugin.id}`);
    await rm(staging, { recursive: true, force: true });
    await writeFiles(staging, plan.bundle.plugins[plugin.id]!);
    if (plugin.status === "different") {
      const backup = join(target.backupDir, plugin.id);
      await rm(backup, { recursive: true, force: true });
      await mkdir(target.backupDir, { recursive: true });
      await cp(dir, backup, { recursive: true });
      await rm(dir, { recursive: true, force: true });
      result.replacedWidgets.push(plugin.id);
    } else {
      result.addedWidgets.push(plugin.id);
    }
    await mkdir(target.pluginsDir, { recursive: true });
    await rename(staging, dir);
  }

  const layout = await target.readLayout();
  const instances = [...layout.instances];
  const forget = new Set<string>();
  for (const planned of plan.instances) {
    if (planned.missingPlugin) continue;
    const incoming = plan.bundle.instances.find((i) => i.instanceId === planned.instanceId)!;
    const at = instances.findIndex((i) => i.instanceId === planned.instanceId);
    if (at === -1) {
      instances.push({ ...incoming, grantedDomains: [] });
      result.addedCards++;
    } else if (planned.status === "different" && choices.instances?.[planned.instanceId] === "theirs") {
      instances[at] = { ...incoming, grantedDomains: [] };
      forget.add(incoming.instanceId);
      result.replacedCards++;
    }
  }
  // Code that came from the file must not inherit what the user allowed or typed for the code it replaced.
  const replaced = new Set(result.replacedWidgets.map((id) => `global:${id}`));
  for (const [i, instance] of instances.entries()) {
    if (!replaced.has(instance.pluginKey)) continue;
    instances[i] = { ...instance, grantedDomains: [] };
    forget.add(instance.instanceId);
  }
  for (const id of forget) await target.removeSecrets(id);
  await target.writeLayout({ instances });
  return result;
}
