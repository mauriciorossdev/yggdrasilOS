import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { DEFAULT_CONFIG, mergeConfig } from "../../../config/src/index.js";
import { WebSocket } from "ws";
import { startGatewayServer } from "../../../gateway/src/server.js";
import { hubCall } from "./phoneLinkCore.js";
// The gateway is the reader of this file: check the two agree.
import { findDeviceByKey, isDeviceActive } from "../../../gateway/src/deviceRegistry.js";
import { deviceRegistryPath, issueDevice, listDevices, revokeDevice, setSharedKeyPairOnly, sharedKeyPairOnly } from "./deviceRegistry.js";
import { isSharedKeyPairOnly } from "../../../config/src/shared-key.js";

describe("desktop device registry", () => {
  let dir: string;
  const env = () => ({ YGGDRASIL_DEVICE_REGISTRY: deviceRegistryPath(dir) });

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "ygg-devices-"));
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("issues a key the gateway accepts, and never stores it", async () => {
    const { device, key } = await issueDevice(dir, "  Samsung  ");
    expect(device.name).toBe("Samsung");
    expect(findDeviceByKey(key, env())?.id).toBe(device.id);
    const file = await readFile(deviceRegistryPath(dir), "utf8");
    expect(file).not.toContain(key);
    expect(await listDevices(dir)).toEqual([device]); // no hash outside the file
    if (process.platform !== "win32") expect((await stat(deviceRegistryPath(dir))).mode & 0o777).toBe(0o600);
  });

  it("keeps the shared key switch through issuing and revoking, and the gateway reads it", async () => {
    expect(await sharedKeyPairOnly(dir)).toBe(false);
    expect(isSharedKeyPairOnly(env())).toBe(false); // no file yet
    await setSharedKeyPairOnly(dir, true);
    const { device, key } = await issueDevice(dir, "a");
    await revokeDevice(dir, device.id);
    expect(await sharedKeyPairOnly(dir)).toBe(true);
    expect(isSharedKeyPairOnly(env())).toBe(true);
    expect(findDeviceByKey(key, env())).toBeNull();
    await setSharedKeyPairOnly(dir, false);
    expect(isSharedKeyPairOnly(env())).toBe(false);
    expect(await listDevices(dir)).toHaveLength(1);
  });

  it("keys differ, and revoking one leaves the other", async () => {
    const a = await issueDevice(dir, "a");
    const b = await issueDevice(dir, "b");
    expect(a.key).not.toBe(b.key);
    expect(findDeviceByKey(a.key, env())).not.toBeNull();

    expect(await revokeDevice(dir, a.device.id)).toBe(true);
    expect(findDeviceByKey(a.key, env())).toBeNull(); // seen at once, no reload
    expect(isDeviceActive(a.device.id, env())).toBe(false);
    expect(findDeviceByKey(b.key, env())?.id).toBe(b.device.id);
    expect(await revokeDevice(dir, a.device.id)).toBe(false);
  });

  it("issuing several at once keeps them all", async () => {
    await Promise.all(["a", "b", "c", "d"].map((n) => issueDevice(dir, n)));
    expect(await listDevices(dir)).toHaveLength(4);
  });

  it("revoking reaches a running gateway the way phoneLink.ts calls it, and closes the idle phone", async () => {
    process.env.YGGDRASIL_DEVICE_REGISTRY = deviceRegistryPath(dir);
    // As the desktop starts its gateways: this machine is already signed in.
    process.env.YGGDRASIL_TRUST_LOOPBACK = "1";
    const { device, key } = await issueDevice(dir, "a");
    const config = mergeConfig(DEFAULT_CONFIG, { sessions: { dir }, gateway: { port: 0 }, auth: { gateway: { apiKey: "shared-key-0123456789" } } });
    const gateway = await startGatewayServer({ config, workspaceRoot: dir, startChannels: false });
    const port = (gateway.httpServer.address() as AddressInfo).port;
    const phone = new WebSocket(`ws://127.0.0.1:${port}/?apiKey=${key}`, { headers: { "x-yggdrasil-tunnel": "1" } });
    try {
      await new Promise((r) => phone.once("open", r));
      const closed = new Promise<number>((r) => phone.once("close", (code) => r(code)));
      await revokeDevice(dir, device.id);
      await hubCall(`http://127.0.0.1:${port}`, "", "devices.keys.reload", {}, { signedIn: true });
      expect(await closed).toBe(4001);
    } finally {
      phone.terminate();
      await gateway.close();
      delete process.env.YGGDRASIL_DEVICE_REGISTRY;
      delete process.env.YGGDRASIL_TRUST_LOOPBACK;
    }
  });

  it("without a registry nothing is accepted, and a damaged one is not overwritten", async () => {
    const { key } = await issueDevice(dir, "a");
    expect(findDeviceByKey(key, {})).toBeNull();
    expect(findDeviceByKey("", env())).toBeNull();
    await writeFile(deviceRegistryPath(dir), "{ half");
    expect(findDeviceByKey(key, env())).toBeNull();
    await expect(issueDevice(dir, "b")).rejects.toThrow();
    expect(await readFile(deviceRegistryPath(dir), "utf8")).toBe("{ half");
  });
});
