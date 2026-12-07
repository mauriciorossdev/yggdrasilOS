import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GatewayMethodHandler } from "./methods.js";
import { registerTerminalMethods } from "./terminal-methods.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t.dev", "-c", "commit.gpgsign=false", ...args], { cwd });

async function setup() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "ygg-term-")));
  git(root, "init", "-q", "-b", "main");
  git(root, "commit", "-q", "--allow-empty", "-m", "first");
  const worktree = join(root, ".yggdrasil", "worktrees", "a");
  git(root, "worktree", "add", "-q", "-b", "ygg/a", worktree);
  const handlers = new Map<string, GatewayMethodHandler>();
  registerTerminalMethods({
    register: (name, handler) => void handlers.set(name, handler),
    isLoopbackConnection: (id) => id === "local",
    isTrustedDeviceConnection: async (_root, id) => id === "trusted-shared" || id === "trusted-keyed",
    hasVerifiedDevice: (id) => id === "trusted-keyed",
  });
  const create = (id: string, params: Record<string, unknown>) =>
    handlers.get("terminals.create")!(params, { workspaceRoot: root } as never, id) as Promise<Record<string, unknown>>;
  return { root, worktree, create };
}

describe("terminals.create", () => {
  const sent: unknown[] = [];
  beforeEach(() => {
    sent.length = 0;
    vi.stubEnv("YGGDRASIL_PANE_CONTROL_URL", "http://127.0.0.1:1");
    vi.stubEnv("YGGDRASIL_PANE_CONTROL_TOKEN", "t");
    vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
      sent.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ id: "pane-1" }), { status: 200 });
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("opens Claude or a shell in a worktree for a trusted device with its own key", async () => {
    const { worktree, create } = await setup();
    await expect(create("trusted-keyed", { repo: worktree, agent: "claude" })).resolves.toMatchObject({ id: "pane-1", command: "claude" });
    await create("trusted-keyed", { repo: ".", agent: "shell" });
    expect(sent[0]).toEqual({ cwd: worktree, title: "a", command: "claude" });
    expect(sent[1]).not.toHaveProperty("command");
  });

  it("refuses without trust, and with trust but no key of its own", async () => {
    const { worktree, create } = await setup();
    await expect(create("stranger", { repo: worktree, agent: "shell" })).rejects.toThrow(/trusted device/);
    await expect(create("trusted-shared", { repo: worktree, agent: "shell" })).rejects.toThrow(/own key/);
    expect(sent).toHaveLength(0);
  });

  it("takes no other command, argument or folder", async () => {
    const { root, worktree, create } = await setup();
    await expect(create("trusted-keyed", { repo: worktree, agent: "rm -rf /" })).rejects.toThrow(/claude' or 'shell/);
    await mkdir(join(root, "plain"));
    await expect(create("trusted-keyed", { repo: "plain", agent: "shell" })).rejects.toThrow(/not a worktree/);
    await expect(create("trusted-keyed", { repo: "..", agent: "shell" })).rejects.toThrow(/not a worktree|outside/);
    const other = await realpath(await mkdtemp(join(tmpdir(), "ygg-other-")));
    git(other, "init", "-q");
    await expect(create("trusted-keyed", { repo: other, agent: "shell" })).rejects.toThrow(/outside the project/);
    await create("trusted-keyed", { repo: worktree, agent: "shell", command: "sh", args: ["-c", "x"] });
    expect(sent).toEqual([{ cwd: worktree, title: "a" }]);
  });
});
