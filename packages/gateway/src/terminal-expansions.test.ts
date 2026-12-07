import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GatewayContext, GatewayMethodHandler } from "./methods.js";
import { registerTerminalMethods, releaseTerminalExpansions } from "./terminal-methods.js";

// A phone that vanishes without terminals.restore (app swiped away, killed, network lost) must not leave
// a desktop pane "focused on mobile" and widened: its expansions are restored when its socket closes.
describe("terminal expansions held by a connection", () => {
  const handlers = new Map<string, GatewayMethodHandler>();
  const ctx = {} as GatewayContext;
  let calls: string[];

  const call = (name: string, params: Record<string, unknown>, connectionId?: string) => handlers.get(name)!(params, ctx, connectionId);
  const restores = (id: string) => calls.filter((c) => c === `restore:${id}`).length;
  const settle = () => new Promise((r) => setTimeout(r, 0));

  beforeEach(() => {
    calls = [];
    handlers.clear();
    process.env.YGGDRASIL_PANE_CONTROL_URL = "http://pane.test";
    process.env.YGGDRASIL_PANE_CONTROL_TOKEN = "t";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const m = /\/panes\/([^/]+)\/(expand|restore)$/.exec(String(url));
        calls.push(`${m![2]}:${decodeURIComponent(m![1]!)}`);
        return { ok: true } as Response;
      }),
    );
    registerTerminalMethods({
      register: (name, handler) => void handlers.set(name, handler),
      isLoopbackConnection: () => false,
      isTrustedDeviceConnection: async () => false,
      hasVerifiedDevice: () => false,
    });
  });

  afterEach(() => {
    releaseTerminalExpansions("a");
    releaseTerminalExpansions("b");
    vi.unstubAllGlobals();
    delete process.env.YGGDRASIL_PANE_CONTROL_URL;
    delete process.env.YGGDRASIL_PANE_CONTROL_TOKEN;
  });

  it("restores the pane when the connection closes without having restored it", async () => {
    await call("terminals.expand", { id: "p1" }, "a");
    releaseTerminalExpansions("a");
    await settle();
    expect(restores("p1")).toBe(1);
  });

  it("restores once per expansion it still holds, not more", async () => {
    await call("terminals.expand", { id: "p1" }, "a");
    await call("terminals.expand", { id: "p1" }, "a"); // e.g. a reconnect that expanded again
    await call("terminals.restore", { id: "p1" }, "a"); // the screen closed once
    calls.length = 0;
    releaseTerminalExpansions("a");
    await settle();
    expect(restores("p1")).toBe(1);
  });

  it("does nothing when the phone restored properly before leaving", async () => {
    await call("terminals.expand", { id: "p1" }, "a");
    await call("terminals.restore", { id: "p1" }, "a");
    calls.length = 0;
    releaseTerminalExpansions("a");
    await settle();
    expect(calls).toEqual([]);
  });

  it("leaves another phone's expansion alone", async () => {
    await call("terminals.expand", { id: "p1" }, "a");
    await call("terminals.expand", { id: "p2" }, "b");
    releaseTerminalExpansions("a");
    await settle();
    expect(restores("p1")).toBe(1);
    expect(restores("p2")).toBe(0);
  });

  it("restores every pane the connection had open", async () => {
    await call("terminals.expand", { id: "p1" }, "a");
    await call("terminals.expand", { id: "p2" }, "a");
    releaseTerminalExpansions("a");
    await settle();
    expect(restores("p1")).toBe(1);
    expect(restores("p2")).toBe(1);
  });

  it("a connection that never expanded has nothing to release", async () => {
    releaseTerminalExpansions("never");
    await settle();
    expect(calls).toEqual([]);
  });
});
