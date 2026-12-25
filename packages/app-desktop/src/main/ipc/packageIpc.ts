// IPC for sharing a complemento as a file: export one, review a package someone sent, install it, remove it.
// The window only ever gets summaries; the parsed package waits here until the person has reviewed and accepted it.
import { randomUUID } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BrowserWindow, app, dialog, ipcMain } from "electron";
import {
  PACKAGE_EXTENSION,
  applyInstall,
  packComplemento,
  packageToText,
  parsePackage,
  planInstall,
  readInstallLog,
  uninstall,
  writeInstallLog,
  type InstallChoices,
  type InstallDirs,
  type InstallEntry,
  type InstallPlan,
  type YggPackage,
} from "../complementoPackage.js";
import { CatalogError } from "../catalog/errors.js";
import { COMMUNITY_REPO, communitySourceUrl, fetchCommunityPackage, fetchCommunityTheme, listCommunity, type CommunityEntry, type CommunityThemeEntry } from "../catalog/community.js";
import { MAX_PLUGIN_BYTES, readPlugin } from "../dashboardTransfer.js";
import { PLUGIN_ID_RE, globalPluginsDir, projectPluginsDir, type PluginScope } from "../plugins.js";
import { getProject } from "../projects.js";
import { addTheme, ThemeFileError, type SavedTheme } from "../themeLibrary.js";

const logFile = (): string => join(app.getPath("userData"), "catalog-installs.json");
const backupDir = (): string => join(app.getPath("userData"), "plugins-backup");

async function dirsFor(projectId: string): Promise<InstallDirs> {
  const project = projectId ? await getProject(projectId) : null;
  return { globalDir: globalPluginsDir(), projectDir: project ? projectPluginsDir(project.path) : null };
}

type Pending = { id: string; pkg: YggPackage; projectId: string; source?: InstallEntry["source"] };
let pending: Pending | null = null;

export type PackageExportResult =
  | { ok: true; path: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; problems: string[]; findings: Array<{ path: string; line: number; label: string }> };

export type PackageOpenResult = { ok: true; planId: string; plan: InstallPlan } | { ok: false; canceled?: true; error?: string };


type Failure = { ok: false; error: string; code?: string; params?: Record<string, string | number> };
/** Errors come back as values, so the window can show the reason instead of Electron's wrapper around it. */
const answer = async <T>(run: () => Promise<T>): Promise<{ ok: true; value: T } | Failure> => {
  try {
    return { ok: true, value: await run() };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    if (err instanceof CatalogError) return { ok: false, error, code: err.code, params: err.params };
    const offline = err instanceof Error && (err.name === "TimeoutError" || /fetch failed/i.test(err.message));
    return { ok: false, error, ...(offline ? { code: "offline" } : {}) };
  }
};

/** What the window gets to review a community package: the plan, never the package itself. */
export type CommunityReview = { planId: string; plan: InstallPlan; sourceUrl: string; commit: string; author: string };

export function registerPackageIpc(): void {
  // What the last listing returned. A review is made from this, never from hashes or commits the window sends.
  let community: CommunityEntry[] = [];
  let communityThemes: CommunityThemeEntry[] = [];
  const refresh = async (): Promise<CommunityEntry[]> => {
    const index = await listCommunity({ cacheDir: join(app.getPath("userData"), "community-cache") });
    communityThemes = index.themes;
    return (community = index.complementos);
  };

  ipcMain.handle("package:communityThemes", () =>
    answer(async (): Promise<CommunityThemeEntry[]> => {
      await refresh();
      return communityThemes;
    }),
  );

  // Downloads the theme and keeps it in the user's own themes. The window applies what comes back.
  ipcMain.handle("package:communityTheme", (_event, id: string) =>
    answer(async (): Promise<SavedTheme> => {
      if (!communityThemes.some((t) => t.id === id)) await refresh();
      const entry = communityThemes.find((t) => t.id === id);
      if (!entry) throw new CatalogError("badSource", "That theme is not in the catalog");
      // The file was already checked: what can still refuse it is a full list of saved themes.
      return addTheme(app.getPath("userData"), await fetchCommunityTheme(entry)).catch((err) => {
        throw err instanceof ThemeFileError ? new CatalogError("themesFull", err.message) : err;
      });
    }),
  );

  ipcMain.handle("package:communityList", () => answer(refresh));

  ipcMain.handle("package:communityReview", (_event, projectId: string, id: string) =>
    answer(async (): Promise<CommunityReview> => {
      const entry = community.find((e) => e.id === id) ?? (await refresh()).find((e) => e.id === id);
      if (!entry) throw new CatalogError("badSource", "That complemento is not in the catalog");
      const pkg = await fetchCommunityPackage(entry);
      const plan = await planInstall(pkg, await dirsFor(projectId));
      pending = { id: randomUUID(), pkg, projectId, source: { repo: COMMUNITY_REPO, commit: entry.commit, author: entry.author } };
      return { planId: pending.id, plan, sourceUrl: communitySourceUrl(entry), commit: entry.commit, author: entry.author };
    }),
  );

  ipcMain.handle("package:export", async (event, projectId: string, scope: PluginScope, id: string): Promise<PackageExportResult> => {
    if (!PLUGIN_ID_RE.test(String(id))) return { ok: false, problems: ["Id no válido"], findings: [] };
    const dirs = await dirsFor(projectId);
    const base = scope === "global" ? dirs.globalDir : dirs.projectDir;
    if (!base) return { ok: false, problems: ["Abre un proyecto para exportar este complemento"], findings: [] };
    const packed = await packComplemento(join(base, id), id);
    if (!packed.ok) return { ok: false, problems: packed.problems, findings: packed.findings };
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = { defaultPath: `${id}${PACKAGE_EXTENSION}`, filters: [{ name: "Yggdrasil package", extensions: ["json"] }] };
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
    await writeFile(picked.filePath, packageToText(packed.package));
    return { ok: true, path: picked.filePath };
  });

  ipcMain.handle("package:open", async (event, projectId: string): Promise<PackageOpenResult> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = { properties: ["openFile" as const], filters: [{ name: "Yggdrasil package", extensions: ["json"] }] };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
    try {
      const file = picked.filePaths[0];
      if ((await stat(file)).size > MAX_PLUGIN_BYTES * 2) throw new Error("El archivo es demasiado grande");
      const pkg = parsePackage(await readFile(file, "utf8"));
      const plan = await planInstall(pkg, await dirsFor(projectId));
      pending = { id: randomUUID(), pkg, projectId };
      return { ok: true, planId: pending.id, plan };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("package:install", async (_event, planId: string, choices: InstallChoices): Promise<{ ok: true; entry: InstallEntry } | { ok: false; error: string }> => {
    if (!pending || pending.id !== planId) return { ok: false, error: "expired" };
    try {
      const dirs = await dirsFor(pending.projectId);
      const applied = await applyInstall(pending.pkg, { accepted: choices?.accepted === true, replace: choices?.replace === true }, { ...dirs, backupDir: backupDir() });
      const entry: InstallEntry = pending.source ? { ...applied, source: pending.source } : applied;
      const log = (await readInstallLog(logFile())).filter((e) => e.dir !== entry.dir);
      await writeInstallLog(logFile(), [...log, entry]);
      pending = null;
      return { ok: true, entry };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle("package:installs", async (): Promise<InstallEntry[]> => {
    const log = await readInstallLog(logFile());
    // An install the person already deleted by hand is no longer worth listing.
    const alive: InstallEntry[] = [];
    for (const entry of log) if ((await readPlugin(entry.dir)) !== null) alive.push(entry);
    if (alive.length !== log.length) await writeInstallLog(logFile(), alive);
    return alive;
  });

  ipcMain.handle("package:uninstall", async (_event, dir: string, force: boolean) => {
    const log = await readInstallLog(logFile());
    const entry = log.find((e) => e.dir === dir);
    if (!entry) return { removed: false as const, changed: [] as string[], unknown: true };
    const result = await uninstall(entry, force === true);
    if (result.removed) await writeInstallLog(logFile(), log.filter((e) => e !== entry));
    return result;
  });
}
