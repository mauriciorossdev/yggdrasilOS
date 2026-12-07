/**
 * Phones that came in with the shared key since this gateway started, so the owner can tell who still
 * has to pair before limiting it. The id is the one the phone declares: a hint, not an identity.
 */
const seen = new Map<string, number>();
const MAX = 50;

export function noteSharedKeyDevice(deviceId: string, at = Date.now()): void {
  if (!deviceId) return;
  seen.delete(deviceId);
  seen.set(deviceId, at);
  if (seen.size > MAX) seen.delete(seen.keys().next().value!);
}

/** It came back with a key of its own. */
export function forgetSharedKeyDevice(deviceId: string): void {
  seen.delete(deviceId);
}

export function sharedKeyDevices(): Array<{ deviceId: string; lastSeen: number }> {
  return [...seen].map(([deviceId, lastSeen]) => ({ deviceId, lastSeen }));
}
