import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import type { Mock } from "vitest";
import { WebSocket } from "ws";

vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();
  return { ...actual, homedir: vi.fn() };
});

import { homedir } from "node:os";
import { DEFAULT_CONFIG, mergeConfig } from "@yggdrasil/config";
import { startGatewayServer, type GatewayServer } from "./server.js";

/**
 * Per-device keys and pairing. A socket marked as tunnel
 * traffic is treated as remote, which lets this test act as a phone.
 */
type Msg = { id?: string; event?: string; payload?: Record<string, unknown>; result?: Record<string, unknown>; error?: { message: string } };

const SHARED = "shared-key-0123456789";
const PHONE = "phone-key-abcdefghij";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("device keys", () => {
  let gateway: GatewayServer;
  let dir: string;
  let url: string;
  let registry: string;
  let id = 0;
  const sockets: WebSocket[] = [];

  const writeRegistry = (devices: Array<Record<string, unknown>>) => writeFile(registry, JSON.stringify({ devices }));
  const phone = (extra: Record<string, unknown> = {}) => ({ id: "d1", name: "Phone", hash: sha(PHONE), createdAt: "2026-12-05", ...extra });

  function open(remote: boolean): Promise<{ ws: WebSocket; events: Msg[]; closed: Promise<number> }> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, remote ? { headers: { "x-yggdrasil-tunnel": "1" } } : undefined);
      sockets.push(ws);
      const events: Msg[] = [];
      ws.on("message", (raw) => {
        const m = JSON.parse(String(raw)) as Msg;
        if (m.event) events.push(m);
      });
      const closed = new Promise<number>((r) => ws.once("close", (code) => r(code)));
      ws.once("open", () => resolve({ ws, events, closed }));
      ws.once("error", reject);
    });
  }

  function call(ws: WebSocket, method: string, params: Record<string, unknown> = {}): Promise<Msg> {
    const rid = String(++id);
    return new Promise((resolve) => {
      const on = (raw: Buffer) => {
        const m = JSON.parse(raw.toString()) as Msg;
        if (m.id !== rid) return;
        ws.off("message", on);
        resolve(m);
      };
      ws.on("message", on);
      ws.send(JSON.stringify({ id: rid, method, params }));
    });
  }

  async function signedIn(key: string, remote = true) {
    const c = await open(remote);
    const res = await call(c.ws, "auth", { apiKey: key });
    expect(res.error).toBeUndefined();
    return c;
  }

  beforeEach(async () => {
    (homedir as unknown as Mock).mockReturnValue(await mkdtemp(join(tmpdir(), "ygg-home-devkeys-")));
    dir = await mkdtemp(join(tmpdir(), "ygg-devkeys-"));
    registry = join(dir, "device-keys.json");
    await writeRegistry([phone()]);
    process.env.YGGDRASIL_DEVICE_REGISTRY = registry;
    const config = mergeConfig(DEFAULT_CONFIG, { sessions: { dir }, gateway: { port: 0 }, auth: { gateway: { apiKey: SHARED } } });
    gateway = await startGatewayServer({ config, workspaceRoot: dir, startChannels: false });
    url = `ws://127.0.0.1:${(gateway.httpServer.address() as AddressInfo).port}/`;
  });

  afterEach(async () => {
    for (const ws of sockets.splice(0)) ws.terminate();
    await gateway.close();
    await rm(dir, { recursive: true, force: true });
    delete process.env.YGGDRASIL_DEVICE_REGISTRY;
  });

  const waitFor = async <T>(get: () => T | undefined): Promise<T> => {
    for (let i = 0; i < 200; i++) {
      const v = get();
      if (v !== undefined) return v;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("timed out");
  };

  /** Lists files; if the gateway asks for approval, answers no from this computer and reports the request. */
  async function listFiles(c: Awaited<ReturnType<typeof signedIn>>) {
    const local = await signedIn(SHARED, false);
    const reply = call(c.ws, "fs.list", { relativePath: "" });
    const first = await Promise.race([
      reply.then((r) => ({ reply: r })),
      waitFor(() => local.events.find((e) => e.event === "tool.approval.requested")).then((asked) => ({ asked })),
    ]);
    if ("reply" in first) return { asked: null, reply: first.reply };
    await call(local.ws, "tools.approve", { requestId: first.asked.payload!.requestId, approved: false });
    return { asked: first.asked.payload!, reply: await reply };
  }

  it("a device's own key signs in from another device; a wrong one does not", async () => {
    await signedIn(PHONE);
    const c = await open(true);
    expect((await call(c.ws, "auth", { apiKey: "nope" })).error).toBeDefined();
  });

  it("without a registry the device key means nothing and the shared key works as before", async () => {
    delete process.env.YGGDRASIL_DEVICE_REGISTRY;
    const c = await open(true);
    expect((await call(c.ws, "auth", { apiKey: PHONE })).error).toBeDefined();
    await signedIn(SHARED);
  });

  it("asks approval naming the key's id, and trusting that id lets only that key through", async () => {
    const before = await listFiles(await signedIn(PHONE));
    expect(before.asked?.deviceId).toBe("key:d1");

    const local = await signedIn(SHARED, false);
    await call(local.ws, "devices.trust.set", { deviceId: "key:d1", trusted: true });
    expect((await listFiles(await signedIn(PHONE))).asked).toBeNull();

    // Another client with the shared key that declares that id does not get its trust.
    const impostor = await signedIn(SHARED);
    await call(impostor.ws, "device.tools.register", { deviceId: "key:d1", tools: [] });
    const res = await listFiles(impostor);
    expect(res.asked).not.toBeNull();
    expect(res.asked?.deviceId).toBeUndefined();
  });

  it("declaring another id does not change who a device key is", async () => {
    const local = await signedIn(SHARED, false);
    await call(local.ws, "devices.trust.set", { deviceId: "phone-someone-else", trusted: true });
    const mine = await signedIn(PHONE);
    await call(mine.ws, "device.tools.register", { deviceId: "phone-someone-else", tools: [] });
    expect((await listFiles(mine)).asked?.deviceId).toBe("key:d1");
  });

  it("a shared-key phone keeps the trust it has today", async () => {
    const local = await signedIn(SHARED, false);
    await call(local.ws, "devices.trust.set", { deviceId: "phone-old", trusted: true });
    const old = await signedIn(SHARED);
    await call(old.ws, "device.tools.register", { deviceId: "phone-old", tools: [] });
    expect((await listFiles(old)).asked).toBeNull();
  });

  it("a revoked key's open socket gets nothing more and closes; it cannot sign in again", async () => {
    const c = await signedIn(PHONE);
    await writeRegistry([phone({ revokedAt: "2026-12-05" })]);
    c.ws.send(JSON.stringify({ id: "x", method: "fs.list", params: {} }));
    expect(await c.closed).toBe(4001);
    const again = await open(true);
    expect((await call(again.ws, "auth", { apiKey: PHONE })).error).toBeDefined();
  });

  it("pairs a phone: announced to the desktop, answered only there, collected only by who asked", async () => {
    const local = await signedIn(SHARED, false);
    const asking = await signedIn(SHARED);
    const other = await signedIn(SHARED);
    const { requestId, code } = (await call(asking.ws, "devices.pair.request", { name: "Samsung" })).result as { requestId: string; code: string };
    const shown = await waitFor(() => local.events.find((e) => e.event === "devices.pair.requested"));
    expect(shown.payload).toEqual({ requestId, code, name: "Samsung" });

    expect((await call(other.ws, "devices.pair.complete", { requestId, key: "x" })).error?.message).toMatch(/only callable/);
    expect((await call(other.ws, "devices.pair.wait", { requestId })).error?.message).toMatch(/no such request/);
    const waiting = call(asking.ws, "devices.pair.wait", { requestId });
    expect((await call(local.ws, "devices.pair.complete", { requestId, key: "issued" })).result).toEqual({ delivered: true });
    expect((await waiting).result).toEqual({ approved: true, key: "issued" });
  });

  it("pairing removes this project's trust of the old declared id; rejecting keeps it", async () => {
    const local = await signedIn(SHARED, false);
    const asking = await signedIn(SHARED);
    await call(asking.ws, "device.tools.register", { deviceId: "phone-before", tools: [] });
    await call(local.ws, "devices.trust.set", { deviceId: "phone-before", trusted: true });
    await call(local.ws, "devices.trust.set", { deviceId: "phone-other", trusted: true });
    const trusted = async () => ((await call(local.ws, "devices.trust.list")).result as { devices: Array<{ deviceId: string }> }).devices.map((d) => d.deviceId).sort();
    const ask = async () => ((await call(asking.ws, "devices.pair.request", { name: "p" })).result as { requestId: string }).requestId;

    await call(local.ws, "devices.pair.complete", { requestId: await ask() });
    expect(await trusted()).toEqual(["phone-before", "phone-other"]);
    await call(local.ws, "devices.pair.complete", { requestId: await ask(), key: "k" });
    expect(await trusted()).toEqual(["phone-other"]);
  });

  it("a phone that already has its key cannot ask for another, and other phones are not told", async () => {
    process.env.YGGDRASIL_DEVICE_REGISTRY = registry;
    const mine = await signedIn(PHONE);
    expect((await call(mine.ws, "devices.pair.request", { name: "x" })).error?.message).toMatch(/already has its own key/);
    const other = await signedIn(SHARED);
    const asking = await signedIn(SHARED);
    await call(asking.ws, "devices.pair.request", { name: "y" });
    await new Promise((r) => setTimeout(r, 50));
    expect(other.events.filter((e) => e.event === "devices.pair.requested")).toEqual([]);
  });

  it("the desktop can close an idle socket of a revoked device, and a phone cannot ask for that", async () => {
    const idle = await signedIn(PHONE);
    const remote = await signedIn(SHARED);
    expect((await call(remote.ws, "devices.keys.reload")).error?.message).toMatch(/only callable from the desktop/);
    await writeRegistry([phone({ revokedAt: "2026-12-05" })]);
    const local = await signedIn(SHARED, false);
    await call(local.ws, "devices.keys.reload");
    expect(await idle.closed).toBe(4001);
    expect(remote.ws.readyState).toBe(WebSocket.OPEN);
  });

  it("tells the desktop when a request dies, so its dialog does not cover the next one", async () => {
    const desktop = await signedIn(SHARED, false);
    const asking = await signedIn(SHARED);
    const first = (await call(asking.ws, "devices.pair.request", { name: "a" })).result?.requestId;
    await call(asking.ws, "devices.pair.request", { name: "a" });
    await vi.waitFor(() =>
      expect(desktop.events.filter((e) => e.event === "devices.pair.gone").map((e) => e.payload?.requestId)).toEqual([first]),
    );
    expect(asking.events.filter((e) => e.event === "devices.pair.gone")).toEqual([]);
  });

  describe("shared key limited to pairing", () => {
    const limit = (value: boolean) => writeFile(registry, JSON.stringify({ devices: [phone()], sharedKeyPairOnly: value }));
    const code = (m: Msg) => (m.error as { code?: string } | undefined)?.code;

    beforeEach(async () => {
      // As the desktop launches its gateways: the shared key comes in the environment.
      await gateway.close();
      process.env.YGGDRASIL_API_KEY = SHARED;
      process.env.YGGDRASIL_TRUST_LOOPBACK = "1";
      const config = mergeConfig(DEFAULT_CONFIG, { sessions: { dir }, gateway: { port: 0 } });
      gateway = await startGatewayServer({ config, workspaceRoot: dir, startChannels: false });
      url = `ws://127.0.0.1:${(gateway.httpServer.address() as AddressInfo).port}/`;
    });

    afterEach(() => {
      delete process.env.YGGDRASIL_API_KEY;
      delete process.env.YGGDRASIL_TRUST_LOOPBACK;
    });

    it("only lets the shared key ask for a key of its own", async () => {
      await limit(true);
      const { ws } = await signedIn(SHARED);
      for (const method of ["terminals.list", "terminals.write", "config.get", "device.tools.register", "devices.pair.complete"]) {
        expect(code(await call(ws, method)), method).toBe("PAIRING_REQUIRED");
      }
      expect((await call(ws, "health")).error).toBeUndefined();
      // The app's address probe: answers, and tells nothing.
      expect((await call(ws, "workspace.info")).result).toEqual({});
      expect((await call(ws, "devices.pair.request", { name: "New" })).result?.code).toMatch(/^\d{6}$/);
    });

    it("limits a shared key sent in the address too", async () => {
      await limit(true);
      url = `${url}?apiKey=${SHARED}`;
      const { ws } = await open(true);
      expect(code(await call(ws, "terminals.list"))).toBe("PAIRING_REQUIRED");
    });

    it("leaves a device's own key and the desktop's window as they were", async () => {
      await limit(true);
      const mine = await signedIn(PHONE);
      expect(code(await call(mine.ws, "terminals.list"))).not.toBe("PAIRING_REQUIRED");
      const desktop = await open(false);
      expect(code(await call(desktop.ws, "terminals.list"))).not.toBe("PAIRING_REQUIRED");
    });

    it("still refuses a connection with no key", async () => {
      await limit(true);
      const { ws } = await open(true);
      expect(code(await call(ws, "terminals.list"))).toBe("UNAUTHORIZED");
      expect(code(await call(ws, "devices.pair.request", { name: "x" }))).toBe("UNAUTHORIZED");
    });

    it("keeps full access while the switch is on", async () => {
      await limit(false);
      const { ws } = await signedIn(SHARED);
      expect(code(await call(ws, "terminals.list"))).not.toBe("PAIRING_REQUIRED");
    });

    it("drops open shared-key sockets when the switch is turned off", async () => {
      await limit(false);
      const old = await signedIn(SHARED);
      const mine = await signedIn(PHONE);
      const desktop = await open(false);
      await limit(true);
      expect((await call(desktop.ws, "devices.keys.reload")).error).toBeUndefined();
      expect(await old.closed).toBe(4003);
      expect(mine.ws.readyState).toBe(WebSocket.OPEN);
    });

    it("lists who still uses the shared key, until it comes back with its own", async () => {
      await limit(false);
      const desktop = await open(false);
      const list = async () => ((await call(desktop.ws, "devices.shared.list")).result as { devices: Array<{ deviceId: string }> }).devices.map((d) => d.deviceId);
      const old = await signedIn(SHARED);
      await call(old.ws, "device.tools.register", { deviceId: "phone-abc", tools: [] });
      expect(await list()).toContain("phone-abc");
      expect(code(await call(old.ws, "devices.shared.list"))).toBeDefined(); // only the desktop
      const mine = await signedIn(PHONE);
      await call(mine.ws, "device.tools.register", { deviceId: "phone-abc", tools: [] });
      expect(await list()).not.toContain("phone-abc");
    });

    it("does not accept an unknown key from a limited connection", async () => {
      await limit(true);
      const { ws } = await signedIn(SHARED);
      expect(code(await call(ws, "auth", { apiKey: "not-a-key" }))).toBe("UNAUTHORIZED");
      expect((await call(ws, "auth", { apiKey: SHARED })).error).toBeUndefined();
    });

    it("stays closed if the registry cannot be read", async () => {
      await writeFile(registry, "{ broken");
      const { ws } = await signedIn(SHARED);
      expect(code(await call(ws, "terminals.list"))).toBe("PAIRING_REQUIRED");
    });
  });
});
