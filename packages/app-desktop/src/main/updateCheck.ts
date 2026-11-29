import { app, BrowserWindow, ipcMain, net, shell } from "electron";
// CommonJS: see autoUpdate.ts for why this comes off the default export.
import electronUpdater from "electron-updater";
import {
  DEFAULT_RELEASES_URL,
  RELEASE_PAGE_PREFIX,
  isNewerVersion,
  parseLatestRelease,
} from "./updateCheckCore.js";
import { canSelfUpdate, createUpdateFlow, type Updater, type UpdateState } from "./updateFlow.js";

/**
 * "A new version is available" notice. Asks the GitHub releases API for the
 * latest stable desktop release and, when it's newer than this build, tells
 * every window so it can show a banner.
 *
 * On the Windows installer and the Linux AppImage the banner can update the app
 * (electron-updater against the same GitHub releases, downloading only the
 * changed blocks when the release has blockmaps). Nothing is downloaded until
 * the user asks. Elsewhere (macOS until the app is signed, .deb) the button
 * opens the release page.
 *
 * Runs only in packaged builds. Environment:
 *   YGGDRASIL_UPDATE_CHECK=0        never check
 *   YGGDRASIL_UPDATE_CHECK=1        also check in dev (`pnpm desktop`)
 *   YGGDRASIL_UPDATE_CHECK_URL=...  ask another endpoint with the same JSON shape
 */

const FIRST_CHECK_DELAY_MS = 10_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

let flow: ReturnType<typeof createUpdateFlow>;

function selfUpdater(): Updater | null {
  // A custom URL means another endpoint, which electron-updater wouldn't follow.
  if (process.env.YGGDRASIL_UPDATE_CHECK_URL?.trim()) return null;
  const env = { isPackaged: app.isPackaged, platform: process.platform, appImage: process.env.APPIMAGE };
  if (!canSelfUpdate(env)) return null;
  const { autoUpdater } = electronUpdater;
  autoUpdater.autoDownload = false;
  // electron-updater sends a random per-install id with every check; send a constant instead.
  autoUpdater.requestHeaders = { "x-user-staging-id": "00000000-0000-0000-0000-000000000000" };
  autoUpdater.on("error", (error) => console.warn("[updateCheck] updater", error.message));
  return autoUpdater;
}

function enabled(): boolean {
  const flag = process.env.YGGDRASIL_UPDATE_CHECK?.trim();
  if (flag === "0") return false;
  // electron-updater already handles updates from that feed.
  if (process.env.YGGDRASIL_UPDATE_URL?.trim()) return false;
  return app.isPackaged || flag === "1";
}

function broadcast(payload: UpdateState | null): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send("update:available", payload);
  }
}

async function check(): Promise<void> {
  const url = process.env.YGGDRASIL_UPDATE_CHECK_URL?.trim() || DEFAULT_RELEASES_URL;
  try {
    const res = await net.fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `Yggdrasil-Desktop/${app.getVersion()}`,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // 403/429 (rate limit), 404 (no release yet): try again next round.
    if (!res.ok) {
      console.warn(`[updateCheck] ${url} answered ${res.status}`);
      return;
    }
    const latest = parseLatestRelease(await res.json());
    if (!latest || !isNewerVersion(latest.version, app.getVersion())) return;
    flow.found(latest);
  } catch (error) {
    console.warn("[updateCheck] check failed", error instanceof Error ? error.message : error);
  }
}

/** See createUpdateFlow().installOnQuit. */
export function installUpdateOnQuit(): boolean {
  return flow?.installOnQuit() ?? false;
}

export function cancelUpdateRestart(): void {
  flow?.cancelRestart();
}

export function installUpdateCheck(): void {
  // electron-updater already handles updates from that feed.
  const customFeed = Boolean(process.env.YGGDRASIL_UPDATE_URL?.trim());
  flow = createUpdateFlow({
    updater: customFeed ? null : selfUpdater(),
    onChange: broadcast,
    onError: (error) => console.warn("[updateCheck] update failed", error instanceof Error ? error.message : error),
    quit: () => app.quit(),
  });
  ipcMain.handle("update:get", () => flow.current());
  // No URL argument on purpose: it only opens the page main fetched itself.
  ipcMain.handle("update:openRelease", async () => {
    const url = flow.current()?.url;
    if (url?.startsWith(RELEASE_PAGE_PREFIX)) await shell.openExternal(url);
  });
  ipcMain.handle("update:download", () => flow.download());
  ipcMain.handle("update:install", () => flow.install());
  ipcMain.handle("update:dismiss", () => flow.dismiss());

  if (!enabled()) return;
  setTimeout(() => void check(), FIRST_CHECK_DELAY_MS);
  setInterval(() => void check(), CHECK_INTERVAL_MS).unref?.();
}
