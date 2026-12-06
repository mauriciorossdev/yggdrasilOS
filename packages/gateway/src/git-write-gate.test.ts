import { describe, expect, it } from "vitest";
import { mkdtemp, realpath } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GIT_WRITE_METHODS, registerGitMethods } from "./git-methods.js";
import type { GatewayMethodHandler } from "./methods.js";

/** The git.* handlers, wired to a fake connection table: trusted ones differ in whether they have a device key. */
async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ygg-gate-")));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  const handlers = new Map<string, GatewayMethodHandler>();
  registerGitMethods({
    register: (name, handler) => void handlers.set(name, handler),
    isLoopbackConnection: (id) => id === "local",
    isTrustedDeviceConnection: async (_root, id) => id === "trusted-shared" || id === "trusted-keyed",
    hasVerifiedDevice: (id) => id === "trusted-keyed",
  });
  const call = (method: string, id: string, params: Record<string, unknown> = {}) =>
    handlers.get(method)!(params, { workspaceRoot: root } as never, id);
  return { call, handlers };
}

describe("git write gate", () => {
  it("lists only methods that exist", async () => {
    const { handlers } = await setup();
    for (const name of GIT_WRITE_METHODS) expect(handlers.has(name), name).toBe(true);
  });

  it("a trusted device without its own key can read but not write", async () => {
    const { call } = await setup();
    await expect(call("git.repos", "trusted-shared")).resolves.toBeDefined();
    await expect(call("git.stage", "trusted-shared", { all: true })).rejects.toThrow(/own key/);
    await expect(call("git.commit", "trusted-shared", { message: "x" })).rejects.toThrow(/own key/);
    await expect(call("git.push", "trusted-shared")).rejects.toThrow(/own key/);
    await expect(call("git.worktreeRemove", "trusted-shared", { path: "/x" })).rejects.toThrow(/own key/);
  });

  it("a trusted device with its own key, and the local app, are not stopped by the gate", async () => {
    const { call } = await setup();
    await expect(call("git.stage", "trusted-keyed", { all: true })).resolves.toBeDefined();
    await expect(call("git.stage", "local", { all: true })).resolves.toBeDefined();
  });

  it("an untrusted connection is refused before anything else", async () => {
    const { call } = await setup();
    await expect(call("git.stage", "stranger", { all: true })).rejects.toThrow(/trusted device/);
  });
});
