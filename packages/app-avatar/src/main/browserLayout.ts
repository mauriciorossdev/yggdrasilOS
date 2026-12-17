/**
 * Puts the avatar's window and the browser it controls next to each other. The browser is a separate
 * Chrome, so its place is set when it opens, through the Playwright config file written here.
 * Some Linux desktops (Wayland) place windows themselves and ignore it.
 */
import { writeFile } from "node:fs/promises";
import { readSettingsFile, updateSettingsFile } from "./settingsFile.js";

export type BrowserSettings = { sideBySide: boolean };

export type Bounds = { x: number; y: number; width: number; height: number };

/** Narrower than this and two windows side by side are both too small to use. */
const MIN_SCREEN_WIDTH = 1100;

/** The chat on the left, the browser with the rest; null when the screen is too narrow for both. */
export function sideBySideLayout(area: Bounds): { app: Bounds; browser: Bounds } | null {
  if (area.width < MIN_SCREEN_WIDTH) return null;
  const width = Math.min(560, Math.max(400, Math.round(area.width * 0.34)));
  return {
    app: { x: area.x, y: area.y, width, height: area.height },
    browser: { x: area.x + width, y: area.y, width: area.width - width, height: area.height },
  };
}

/** Where the gateway's Playwright server reads it; next to the workspace, like the browser's profile. */
export function browserConfigPath(workspaceRoot: string): string {
  return `${workspaceRoot}-browser.json`;
}

export async function writeBrowserConfig(workspaceRoot: string, place: Bounds | null): Promise<void> {
  const config = place
    ? {
        browser: {
          launchOptions: { args: [`--window-position=${place.x},${place.y}`, `--window-size=${place.width},${place.height}`] },
          // The page follows the window instead of keeping a size of its own.
          contextOptions: { viewport: null },
        },
      }
    : {};
  await writeFile(browserConfigPath(workspaceRoot), JSON.stringify(config, null, 2), "utf8");
}

export async function loadBrowserSettings(userDataDir: string): Promise<BrowserSettings> {
  const raw = await readSettingsFile(userDataDir);
  return { sideBySide: true, ...((raw as { browser?: Partial<BrowserSettings> }).browser ?? {}) };
}

export async function saveBrowserSettings(userDataDir: string, settings: BrowserSettings): Promise<void> {
  await updateSettingsFile(userDataDir, (existing) => ({ ...existing, browser: settings }));
}
