import { afterEach, describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { chmod, mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { registerGitMethods } from "./git-methods.js";
import type { GatewayMethodHandler } from "./methods.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t.dev", "-c", "commit.gpgsign=false", ...args], { cwd });

// The stand-in for git is a shell script, which Windows can't run as `git`.
describe.skipIf(process.platform === "win32")("git.worktrees with a checkout git cannot read", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("answers with that one as missing instead of waiting for it", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "ygg-stuck-")));
    git(root, "init", "-q", "-b", "main");
    git(root, "commit", "-q", "--allow-empty", "-m", "first");
    git(root, "worktree", "add", "-q", "-b", "ok", join(root, ".yggdrasil", "worktrees", "ok"));
    git(root, "worktree", "add", "-q", "-b", "stuck", join(root, ".yggdrasil", "worktrees", "stuck"));

    // `git status` never returns in "stuck"; everything else is the real git.
    const real = execFileSync("sh", ["-c", "command -v git"]).toString().trim();
    const bin = await mkdtemp(join(tmpdir(), "ygg-fake-git-"));
    await writeFile(
      join(bin, "git"),
      `#!/bin/sh\ncase "$1:$PWD" in status:*/stuck) exec sleep 60;; esac\nexec "${real}" "$@"\n`,
    );
    await chmod(join(bin, "git"), 0o755);
    vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);

    const handlers = new Map<string, GatewayMethodHandler>();
    registerGitMethods({
      register: (name, handler) => void handlers.set(name, handler),
      isLoopbackConnection: () => true,
      isTrustedDeviceConnection: async () => true,
      hasVerifiedDevice: () => true,
      listStatusTimeoutMs: 1500,
    });
    const res = (await handlers.get("git.worktrees")!({ repo: "." }, { workspaceRoot: root } as never, "local")) as {
      worktrees: { branch?: string; missing: boolean }[];
    };

    const missing = Object.fromEntries(res.worktrees.map((w) => [w.branch, w.missing]));
    expect(missing).toEqual({ main: false, ok: false, stuck: true });
  }, 20_000);
});
