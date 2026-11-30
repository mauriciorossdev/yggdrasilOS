// The send step, with its surroundings passed in so tests can watch every request.
import { buildPayload, pingDue, utcDay, type TelemetryState } from "./telemetryCore.js";

export type SenderDeps = {
  /** Read right before every send, so switching it off stops the next one. */
  load: () => Promise<TelemetryState>;
  markSent: (day: string) => Promise<void>;
  post: (body: string) => Promise<{ ok: boolean }>;
  version: string;
  platform: string;
  now: () => Date;
};

export function createPinger(deps: SenderDeps): () => Promise<void> {
  let sending = false;
  return async () => {
    if (sending) return;
    sending = true;
    try {
      const state = await deps.load();
      const now = deps.now();
      if (!pingDue(state, now)) return;
      const payload = buildPayload(state, deps.version, deps.platform, now);
      if (!payload) return;
      // A refused or failed ping is retried on the next round.
      if ((await deps.post(JSON.stringify(payload))).ok) await deps.markSent(utcDay(now));
    } finally {
      sending = false;
    }
  };
}
