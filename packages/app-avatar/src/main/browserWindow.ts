import { BrowserWindow, ipcMain, screen } from "electron";
import { loadBrowserSettings, saveBrowserSettings, sideBySideLayout, writeBrowserConfig, type Bounds, type BrowserSettings } from "./browserLayout.js";

function layoutFor(window?: BrowserWindow) {
  const display = window ? screen.getDisplayMatching(window.getBounds()) : screen.getPrimaryDisplay();
  return sideBySideLayout(display.workArea);
}

function moveTo(window: BrowserWindow, bounds: Bounds): void {
  const place = () => window.setBounds(bounds);
  if (window.isFullScreen()) {
    window.once("leave-full-screen", place);
    window.setFullScreen(false);
  } else {
    window.unmaximize();
    place();
  }
}

/** Call before the gateway starts: its browser server reads the file as it boots. */
export async function prepareBrowserLayout(workspaceRoot: string): Promise<void> {
  const { sideBySide } = await loadBrowserSettings(workspaceRoot);
  await writeBrowserConfig(workspaceRoot, sideBySide ? (layoutFor()?.browser ?? null) : null);
}

export function registerBrowserIpc(workspaceRoot: string): void {
  // Where the window was before it made room; moved once, so a window the user moves stays put.
  let before: Bounds | undefined;

  ipcMain.handle("browser:getSettings", () => loadBrowserSettings(workspaceRoot));

  /** True when the setting changed, so the browser server has to be restarted to pick it up. */
  ipcMain.handle("browser:saveSettings", async (event, settings: BrowserSettings) => {
    const changed = (await loadBrowserSettings(workspaceRoot)).sideBySide !== settings.sideBySide;
    if (!changed) return false;
    await saveBrowserSettings(workspaceRoot, settings);
    const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
    await writeBrowserConfig(workspaceRoot, settings.sideBySide ? (layoutFor(window)?.browser ?? null) : null);
    if (!settings.sideBySide && before) {
      window?.setBounds(before);
      before = undefined;
    }
    return true;
  });

  /** Puts both back side by side. Returns where the browser goes, for the renderer to have it moved. */
  ipcMain.handle("browser:arrange", async (event): Promise<Bounds | null> => {
    const window = BrowserWindow.fromWebContents(event.sender);
    const layout = window && layoutFor(window);
    if (!window || !layout) return null;
    before ??= window.getBounds();
    moveTo(window, layout.app);
    await writeBrowserConfig(workspaceRoot, layout.browser);
    return layout.browser;
  });

  ipcMain.handle("browser:makeRoom", async (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || before || !(await loadBrowserSettings(workspaceRoot)).sideBySide) return;
    const layout = layoutFor(window);
    if (!layout) return;
    before = window.getBounds();
    moveTo(window, layout.app);
  });
}
