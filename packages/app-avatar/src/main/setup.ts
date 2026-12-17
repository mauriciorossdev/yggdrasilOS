import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { readSettingsFile, updateSettingsFile } from "./settingsFile.js";

/** What the desktop app already knows about the user, offered as the wizard's starting point. */
export type DesktopProfile = { language: "" | "en" | "es"; userName: string };

export type SetupState = { needed: boolean; desktop: DesktopProfile };

type Stored = { pending?: boolean; completedAt?: string };

const exists = (path: string) => access(path).then(() => true, () => false);

/**
 * Call before anything writes to the folder: an install with no settings and no config is a new one,
 * and stays marked as such until the wizard is finished or dismissed.
 */
export async function markNewInstall(userDataDir: string): Promise<void> {
  if (await exists(join(userDataDir, "avatar-settings.json"))) return;
  if (await exists(join(userDataDir, "yggdrasil.config.json"))) return;
  await updateSettingsFile(userDataDir, (existing) => ({ ...existing, setup: { pending: true } }));
}

export function parseDesktopProfile(raw: string): DesktopProfile {
  try {
    const onboarding = (JSON.parse(raw) as { onboarding?: { language?: unknown; userName?: unknown } }).onboarding;
    const language = onboarding?.language;
    const userName = onboarding?.userName;
    return {
      language: language === "en" || language === "es" ? language : "",
      userName: typeof userName === "string" ? userName.trim().slice(0, 40) : "",
    };
  } catch {
    return { language: "", userName: "" };
  }
}

export async function loadSetupState(userDataDir: string, appDataDir: string): Promise<SetupState> {
  const stored = ((await readSettingsFile(userDataDir)) as { setup?: Stored }).setup;
  // The desktop keeps its settings in a folder named after its package.
  const raw = await readFile(join(appDataDir, "@yggdrasil", "app-desktop", "desktop-settings.json"), "utf8").catch(() => "");
  return { needed: stored?.pending === true && !stored.completedAt, desktop: parseDesktopProfile(raw) };
}

export async function completeSetup(userDataDir: string): Promise<void> {
  await updateSettingsFile(userDataDir, (existing) => ({ ...existing, setup: { completedAt: new Date().toISOString() } }));
}
