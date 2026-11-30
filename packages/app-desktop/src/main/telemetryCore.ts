// Pure half of the anonymous usage ping (telemetry.ts): who may send, what is sent, when.

export const DEFAULT_PING_URL = "https://yggdrasil.mross.dev/api/ping";

export type TelemetryState = {
  /** On unless the user switched it off. */
  enabled: boolean;
  /** App version in which it was last switched off; a newer install asks once more. */
  disabledVersion: string | null;
  /** The user closed the notice, or made a choice some other way. */
  noticeClosed: boolean;
  /** UTC day (YYYY-MM-DD) of the last ping the server accepted. */
  lastPingDay: string | null;
};

/** Everything that leaves the machine, besides what any HTTP request carries. */
export type PingPayload = {
  v: 1;
  version: string;
  platform: "darwin" | "win32" | "linux";
  firstThisMonth: boolean;
};

export type TelemetryEnv = Record<string, string | undefined>;

export function sanitizeTelemetry(raw: unknown): TelemetryState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    // Anything else written there by hand counts as off, never as on.
    enabled: r.enabled === undefined || r.enabled === true,
    disabledVersion: typeof r.disabledVersion === "string" ? r.disabledVersion : null,
    noticeClosed: r.noticeClosed === true,
    lastPingDay: typeof r.lastPingDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.lastPingDay) ? r.lastPingDay : null,
  };
}

/** Environment switches that turn telemetry off whatever the setting says. */
export function blockedByEnv(env: TelemetryEnv): boolean {
  const dnt = env.DO_NOT_TRACK?.trim().toLowerCase();
  return env.YGGDRASIL_TELEMETRY?.trim() === "0" || dnt === "1" || dnt === "true";
}

/** Whether this process may report at all: packaged builds, unless asked for while developing. */
export function telemetryAvailable(env: TelemetryEnv, isPackaged: boolean): boolean {
  return !blockedByEnv(env) && (isPackaged || env.YGGDRASIL_TELEMETRY?.trim() === "1");
}

export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function buildPayload(state: TelemetryState, version: string, platform: string, now: Date): PingPayload | null {
  if (platform !== "darwin" && platform !== "win32" && platform !== "linux") return null;
  return {
    v: 1,
    version,
    platform,
    firstThisMonth: state.lastPingDay?.slice(0, 7) !== utcDay(now).slice(0, 7),
  };
}

/** Someone who switched it off is asked again only after updating the app. */
export function askAgain(state: TelemetryState, version: string): boolean {
  return !state.enabled && state.disabledVersion !== version;
}

/** At most one ping per UTC day, and none once switched off. */
export function pingDue(state: TelemetryState, now: Date): boolean {
  // `<` rather than `!==`: a clock set back must not report the same days again.
  return state.enabled && (state.lastPingDay === null || state.lastPingDay < utcDay(now));
}
