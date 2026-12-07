import { createHash, randomBytes, randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * One key per phone. This desktop is the only writer; its project gateways read the file
 * (packages/gateway/src/deviceRegistry.ts) and accept a key whose hash is listed and not revoked.
 * The key itself is returned once, when issued, and never stored.
 */
export type DeviceRecord = { id: string; name: string; createdAt: string; revokedAt?: string };
type Stored = DeviceRecord & { hash: string };

export function deviceRegistryPath(userDataDir: string): string {
  return join(userDataDir, "device-keys.json");
}

type Registry = { devices: Stored[]; sharedKeyPairOnly?: boolean };

async function load(userDataDir: string): Promise<Registry> {
  try {
    const raw = JSON.parse(await readFile(deviceRegistryPath(userDataDir), "utf8")) as Partial<Registry>;
    return { ...raw, devices: Array.isArray(raw.devices) ? raw.devices : [] };
  } catch (err) {
    // A damaged file must not be overwritten as if there were no devices.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { devices: [] };
    throw err;
  }
}

const read = async (userDataDir: string): Promise<Stored[]> => (await load(userDataDir)).devices;

// Whole-file replace through a temporary one: a gateway never reads half a file. Owner-only.
async function store(userDataDir: string, registry: Registry): Promise<void> {
  const path = deviceRegistryPath(userDataDir);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(registry, null, 2), { encoding: "utf8", mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
}

// Keeps the rest of the file (the shared key switch) as it was.
async function write(userDataDir: string, devices: Stored[]): Promise<void> {
  await store(userDataDir, { ...(await load(userDataDir)), devices });
}

// One change at a time, so two of them cannot drop each other's entry.
let queue: Promise<unknown> = Promise.resolve();
function change<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

const publicFields = ({ hash: _hash, ...rest }: Stored): DeviceRecord => rest;

export async function listDevices(userDataDir: string): Promise<DeviceRecord[]> {
  return (await read(userDataDir)).map(publicFields);
}

export function issueDevice(userDataDir: string, name: string): Promise<{ device: DeviceRecord; key: string }> {
  return change(async () => {
    const key = randomBytes(32).toString("base64url");
    const device: Stored = {
      id: randomUUID(),
      name: name.trim().slice(0, 80) || "Phone",
      createdAt: new Date().toISOString(),
      hash: createHash("sha256").update(key).digest("hex"),
    };
    await write(userDataDir, [...(await read(userDataDir)), device]);
    return { device: publicFields(device), key };
  });
}

/** Hashes of the keys still valid, for the link server's relay. */
export async function activeKeyHashes(userDataDir: string): Promise<string[]> {
  return (await read(userDataDir)).filter((d) => !d.revokedAt).map((d) => d.hash);
}

/** True if there was an active device with this id. */
export function revokeDevice(userDataDir: string, id: string): Promise<boolean> {
  return change(async () => {
    const devices = await read(userDataDir);
    const device = devices.find((d) => d.id === id && !d.revokedAt);
    if (!device) return false;
    device.revokedAt = new Date().toISOString();
    await write(userDataDir, devices);
    return true;
  });
}

/** Whether the shared key (old QR) only serves to ask for a device key. */
export async function sharedKeyPairOnly(userDataDir: string): Promise<boolean> {
  return (await load(userDataDir)).sharedKeyPairOnly === true;
}

export function setSharedKeyPairOnly(userDataDir: string, value: boolean): Promise<void> {
  return change(async () => store(userDataDir, { ...(await load(userDataDir)), sharedKeyPairOnly: value }));
}
