import { describe, expect, it } from "vitest";
import {
  askAgain,
  blockedByEnv,
  buildPayload,
  pingDue,
  sanitizeTelemetry,
  telemetryAvailable,
  type TelemetryState,
} from "./telemetryCore.js";
import { createPinger } from "./telemetrySender.js";

const NOW = new Date("2026-11-30T23:30:00Z");
const seen = { noticeClosed: true };
const on = (lastPingDay: string | null = null): TelemetryState => ({ enabled: true, disabledVersion: null, ...seen, lastPingDay });
const off = (disabledVersion = "0.1.20"): TelemetryState => ({ enabled: false, disabledVersion, ...seen, lastPingDay: null });

describe("telemetryCore", () => {
  it("is on by default and stays off for anything but true", () => {
    expect(sanitizeTelemetry(undefined)).toEqual({ enabled: true, disabledVersion: null, noticeClosed: false, lastPingDay: null });
    expect(sanitizeTelemetry({ enabled: "false", lastPingDay: "yesterday" })).toEqual({ enabled: false, disabledVersion: null, noticeClosed: false, lastPingDay: null });
    const stored = { enabled: false, disabledVersion: "0.1.20", noticeClosed: true, lastPingDay: "2026-11-01" };
    expect(sanitizeTelemetry(stored)).toEqual(stored);
  });

  it("asks again only after an update, and only who switched it off", () => {
    expect(askAgain(off("0.1.20"), "0.1.20")).toBe(false);
    expect(askAgain(off("0.1.20"), "0.1.21")).toBe(true);
    expect(askAgain(on(), "0.1.21")).toBe(false);
  });

  it("lets the environment turn it off", () => {
    expect(blockedByEnv({ YGGDRASIL_TELEMETRY: "0" })).toBe(true);
    expect(blockedByEnv({ DO_NOT_TRACK: "1" })).toBe(true);
    expect(blockedByEnv({ DO_NOT_TRACK: "true" })).toBe(true);
    expect(blockedByEnv({ DO_NOT_TRACK: "0" })).toBe(false);
    expect(telemetryAvailable({ DO_NOT_TRACK: "1", YGGDRASIL_TELEMETRY: "1" }, true)).toBe(false);
  });

  it("is only available in packaged builds unless asked for", () => {
    expect(telemetryAvailable({}, true)).toBe(true);
    expect(telemetryAvailable({}, false)).toBe(false);
    expect(telemetryAvailable({ YGGDRASIL_TELEMETRY: "1" }, false)).toBe(true);
  });

  it("sends exactly four fields", () => {
    expect(buildPayload(on(), "0.1.20", "darwin", NOW)).toEqual({ v: 1, version: "0.1.20", platform: "darwin", firstThisMonth: true });
    expect(buildPayload(on("2026-11-02"), "0.1.20", "linux", NOW)?.firstThisMonth).toBe(false);
    expect(buildPayload(on("2026-10-31"), "0.1.20", "win32", NOW)?.firstThisMonth).toBe(true);
    expect(buildPayload(on(), "0.1.20", "freebsd", NOW)).toBeNull();
  });

  it("is due on the first start, before anyone touched the notice", () => {
    expect(pingDue(sanitizeTelemetry(undefined), NOW)).toBe(true);
  });

  it("is due once per UTC day, never when off", () => {
    expect(pingDue(on(), NOW)).toBe(true);
    expect(pingDue(on("2026-11-29"), NOW)).toBe(true);
    expect(pingDue(on("2026-11-30"), NOW)).toBe(false);
    expect(pingDue(on("2026-12-01"), NOW)).toBe(false);
    expect(pingDue(off(), NOW)).toBe(false);
  });
});

function harness(state: TelemetryState, ok = true) {
  const sent: string[] = [];
  const store = { ...state };
  let now = NOW;
  const ping = createPinger({
    load: async () => ({ ...store }),
    markSent: async (day) => {
      store.lastPingDay = day;
    },
    post: async (body) => {
      sent.push(body);
      return { ok };
    },
    version: "0.1.20",
    platform: "darwin",
    now: () => now,
  });
  return { sent, store, ping, setNow: (next: string) => (now = new Date(next)) };
}

describe("createPinger", () => {
  it("sends nothing while off", async () => {
    const h = harness(off());
    await h.ping();
    expect(h.sent).toEqual([]);
  });

  it("stops at the next round once switched off", async () => {
    const h = harness(on());
    await h.ping();
    h.store.enabled = false;
    h.setNow("2026-12-01T00:10:00Z");
    await h.ping();
    expect(h.sent).toHaveLength(1);
  });

  it("sends once a day, even when asked twice at the same time", async () => {
    const h = harness(on());
    await Promise.all([h.ping(), h.ping()]);
    await h.ping();
    expect(h.sent).toHaveLength(1);
    h.setNow("2026-12-01T00:10:00Z");
    await h.ping();
    expect(h.sent.map((s) => JSON.parse(s).firstThisMonth)).toEqual([true, true]);
  });

  it("retries a ping the server did not accept", async () => {
    const h = harness(on(), false);
    await h.ping();
    await h.ping();
    expect(h.sent).toHaveLength(2);
    expect(h.store.lastPingDay).toBeNull();
  });
});
