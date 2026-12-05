import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

/**
 * Keys of the desktop's own devices, one per phone. The
 * desktop writes the file (app-desktop main/deviceRegistry.ts) and points its gateways at it with
 * YGGDRASIL_DEVICE_REGISTRY; gateways only read it, since several run at once. Only the SHA-256 of each
 * key is stored. Without the variable nothing here accepts anything.
 */
export type DeviceKeyEntry = {
  id: string;
  name: string;
  /** SHA-256 of the key, hex. */
  hash: string;
  createdAt: string;
  revokedAt?: string;
};

/** How a verified device is named in trust lists and approvals. Clients may not declare ids like this. */
export const DEVICE_KEY_PREFIX = "key:";

let cache: { path: string; stamp: string; entries: DeviceKeyEntry[] } | null = null;

function entries(env: NodeJS.ProcessEnv): DeviceKeyEntry[] {
  const path = env.YGGDRASIL_DEVICE_REGISTRY;
  if (!path) return [];
  try {
    // Re-read when the file changes: a revocation must count on the very next check.
    const s = statSync(path);
    const stamp = `${s.mtimeMs}:${s.size}:${s.ino}`;
    if (cache?.path === path && cache.stamp === stamp) return cache.entries;
    const raw = JSON.parse(readFileSync(path, "utf8")) as { devices?: unknown };
    const list = (Array.isArray(raw?.devices) ? raw.devices : []).filter(
      (d): d is DeviceKeyEntry => !!d && typeof (d as DeviceKeyEntry).id === "string" && typeof (d as DeviceKeyEntry).hash === "string",
    );
    cache = { path, stamp, entries: list };
    return list;
  } catch {
    return []; // missing or unreadable: no device key is accepted
  }
}

/** The active device this key belongs to, or null. */
export function findDeviceByKey(key: string | null | undefined, env: NodeJS.ProcessEnv = process.env): DeviceKeyEntry | null {
  if (!key) return null;
  const hash = createHash("sha256").update(key).digest();
  for (const d of entries(env)) {
    const stored = Buffer.from(d.hash, "hex");
    if (stored.length === hash.length && timingSafeEqual(stored, hash) && !d.revokedAt) return d;
  }
  return null;
}

export function isDeviceActive(id: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return entries(env).some((d) => d.id === id && !d.revokedAt);
}
