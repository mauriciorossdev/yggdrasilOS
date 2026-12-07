import { readFileSync, statSync } from "node:fs";

/**
 * The desktop's shared key is the one in every old QR. When its owner turns old-style access off, it only
 * serves to ask for a device key. The switch lives in the desktop's device registry
 * (YGGDRASIL_DEVICE_REGISTRY), checked on each use so it counts at once in every open gateway.
 */
let cache: { path: string; stamp: string; pairOnly: boolean } | null = null;

export function isSharedKeyPairOnly(env: NodeJS.ProcessEnv = process.env): boolean {
  const path = env.YGGDRASIL_DEVICE_REGISTRY;
  if (!path) return false;
  try {
    // This runs for every event sent: re-read only when the file changes.
    const s = statSync(path);
    const stamp = `${s.mtimeMs}:${s.size}:${s.ino}`;
    if (cache?.path === path && cache.stamp === stamp) return cache.pairOnly;
    const pairOnly = (JSON.parse(readFileSync(path, "utf8")) as { sharedKeyPairOnly?: unknown }).sharedKeyPairOnly === true;
    cache = { path, stamp, pairOnly };
    return pairOnly;
  } catch (err) {
    // No file yet: never turned off. A file that cannot be read must not reopen what was closed.
    return (err as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

/** True if [key] is the desktop's shared key. */
export function isSharedKey(key: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const shared = env.YGGDRASIL_API_KEY?.trim();
  return !!shared && key?.trim() === shared;
}

/** True if [key] is the desktop's shared key and it is limited to pairing. */
export function isPairOnlyKey(key: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  return isSharedKey(key, env) && isSharedKeyPairOnly(env);
}
