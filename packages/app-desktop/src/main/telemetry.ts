import { app, BrowserWindow, ipcMain, net } from "electron";
import { readSettingsFile, updateSettingsFile } from "./settingsFile.js";
import {
  DEFAULT_PING_URL,
  askAgain,
  buildPayload,
  sanitizeTelemetry,
  telemetryAvailable,
  type PingPayload,
  type TelemetryState,
} from "./telemetryCore.js";
import { createPinger } from "./telemetrySender.js";

/**
 * Anonymous usage ping, on until the user switches it off. From the first start
 * on, once a day it posts the app version, the platform and whether it is the month's first ping: no id of
 * any kind. See notes/features/desktop-telemetry.md.
 *
 * Environment:
 *   YGGDRASIL_TELEMETRY=0 / DO_NOT_TRACK=1  never send
 *   YGGDRASIL_TELEMETRY=1                   also available in dev (`pnpm desktop`)
 *   YGGDRASIL_TELEMETRY_URL=...             send somewhere else (testing)
 */

// Short, so a first start that is closed right away still counts.
const FIRST_PING_DELAY_MS = 3_000;
const PING_INTERVAL_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;

export type TelemetryView = {
  enabled: boolean;
  /** The first-use notice is still to be closed. */
  notice: boolean;
  /** Switched off in an earlier version: time to ask once more. */
  askAgain: boolean;
  /** False in dev builds and when the environment turns telemetry off. */
  available: boolean;
  /** What the next ping would contain. */
  preview: PingPayload | null;
};

async function load(): Promise<TelemetryState> {
  const raw = await readSettingsFile(app.getPath("userData"));
  return sanitizeTelemetry(raw.telemetry);
}

async function save(patch: Partial<TelemetryState>): Promise<void> {
  await updateSettingsFile(app.getPath("userData"), (existing) => ({
    ...existing,
    telemetry: { ...sanitizeTelemetry(existing.telemetry), ...patch },
  }));
}

async function view(): Promise<TelemetryView> {
  const state = await load();
  return {
    enabled: state.enabled,
    notice: state.enabled && !state.noticeClosed,
    askAgain: askAgain(state, app.getVersion()),
    available: telemetryAvailable(process.env, app.isPackaged),
    preview: buildPayload(state, app.getVersion(), process.platform, new Date()),
  };
}

export function installTelemetry(): void {
  const url = process.env.YGGDRASIL_TELEMETRY_URL?.trim() || DEFAULT_PING_URL;
  const ping = createPinger({
    load,
    markSent: (day) => save({ lastPingDay: day }),
    post: (body) =>
      net.fetch(url, {
        method: "POST",
        // Chromium's defaults would name the OS version, the Chromium build and the system language.
        headers: {
          "Content-Type": "application/json",
          "User-Agent": `Yggdrasil-Desktop/${app.getVersion()}`,
          "Accept-Language": "*",
        },
        body,
        credentials: "omit",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }),
    version: app.getVersion(),
    platform: process.platform,
    now: () => new Date(),
  });
  const send = () => {
    if (!telemetryAvailable(process.env, app.isPackaged)) return;
    ping().catch((error) => console.warn("[telemetry] ping failed", error instanceof Error ? error.message : error));
  };

  const broadcast = async (): Promise<TelemetryView> => {
    const next = await view();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send("telemetry:changed", next);
    }
    return next;
  };

  ipcMain.handle("telemetry:get", view);
  ipcMain.handle("telemetry:setEnabled", async (_event, enabled: unknown) => {
    const on = enabled === true;
    await save({ enabled: on, disabledVersion: on ? null : app.getVersion(), noticeClosed: true });
    const next = await broadcast();
    if (on) send();
    return next;
  });
  ipcMain.handle("telemetry:closeNotice", async () => {
    await save({ noticeClosed: true });
    await broadcast();
  });

  setTimeout(send, FIRST_PING_DELAY_MS).unref?.();
  // Hourly, so an app left open still reports the next day.
  setInterval(send, PING_INTERVAL_MS).unref?.();
}
