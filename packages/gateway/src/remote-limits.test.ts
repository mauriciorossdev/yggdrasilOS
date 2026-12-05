import { afterEach, describe, expect, it } from "vitest";
import {
  createDefaultGatewayContext,
  handleGatewayConnectionClosed,
  handleGatewayRequest,
  registerConnectionRemoteAddress,
  type GatewayContext,
} from "./methods.js";

// A connection from another machine may not loosen approvals (it can also answer them) nor run
// mcp.test (it starts the command it is given). The computer running the gateway can.
describe("limits on remote connections", () => {
  const ids = ["local", "lan", "tunnel", "foreign"];
  let ctx: GatewayContext;
  let session = 0;

  const connect = () => {
    registerConnectionRemoteAddress("local", "127.0.0.1");
    registerConnectionRemoteAddress("lan", "192.168.1.20");
    registerConnectionRemoteAddress("tunnel", "tunnel");
    registerConnectionRemoteAddress("foreign", "foreign-origin");
  };
  const call = async (method: string, params: Record<string, unknown>, connectionId?: string) => {
    ctx ??= await createDefaultGatewayContext({} as never, null);
    return handleGatewayRequest({ id: 1, method, params }, ctx, connectionId);
  };
  const setMode = (mode: string, sessionKey: string, connectionId?: string) =>
    call("tools.setApprovalMode", { sessionKey, mode }, connectionId);
  const modeOf = async (sessionKey: string) => ((await call("tools.approvalMode", { sessionKey })).result as { mode: string }).mode;
  const fresh = () => `limits-${++session}`;

  afterEach(() => {
    for (const id of ids) handleGatewayConnectionClosed(id);
    delete process.env.YGGDRASIL_REMOTE_ADMIN;
  });

  it("refuses every way of loosening approvals from a remote connection", async () => {
    connect();
    for (const from of ["lan", "tunnel", "foreign"]) {
      for (const mode of ["auto-safe", "yolo"]) {
        const key = fresh();
        const res = await setMode(mode, key, from);
        expect(res.error?.message, `${from} -> ${mode}`).toMatch(/more permissive/);
        expect(await modeOf(key)).toBe("auto");
      }
    }
  });

  it("lets a remote connection tighten, and never climb back up", async () => {
    connect();
    const key = fresh();
    expect((await setMode("restrict", key, "lan")).error).toBeUndefined();
    expect((await setMode("plan", key, "lan")).error).toBeUndefined();
    for (const mode of ["restrict", "auto", "yolo"]) expect((await setMode(mode, key, "lan")).error).toBeDefined();
    expect(await modeOf(key)).toBe("plan");
    expect((await setMode("plan", key, "lan")).error).toBeUndefined(); // the same mode is no change
  });

  it("leaves this computer and in-process callers as before", async () => {
    connect();
    for (const from of ["local", undefined]) {
      const key = fresh();
      expect((await setMode("yolo", key, from)).error).toBeUndefined();
      expect(await modeOf(key)).toBe("yolo");
    }
  });

  it("refuses mcp.test from a remote connection only", async () => {
    connect();
    for (const from of ["lan", "tunnel", "foreign"]) {
      expect((await call("mcp.test", { server: {} }, from)).error?.message, from).toMatch(/only available on the computer/);
    }
    // Without the plugin loaded here, a local call gets past the guard and finds no such method.
    expect((await call("mcp.test", { server: {} }, "local")).error?.code).toBe("METHOD_NOT_FOUND");
  });

  it("a connection with no recorded address counts as remote", async () => {
    expect((await setMode("yolo", fresh(), "never-registered")).error).toBeDefined();
  });

  it("a server nobody sits at can opt out", async () => {
    connect();
    process.env.YGGDRASIL_REMOTE_ADMIN = "1";
    expect((await setMode("yolo", fresh(), "lan")).error).toBeUndefined();
  });
});
