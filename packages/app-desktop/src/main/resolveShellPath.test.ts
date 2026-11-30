import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fallbackPath, killShellPathProbes, resolveShellPathAsync } from "./resolveShellPath.js";

const MARK = "___YGGDRASIL_PATH___";
const print = (path: string) => `echo "${MARK}${path}${MARK}"`;

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("fallbackPath", () => {
  it.skipIf(process.platform === "win32")("adds the usual folders once, keeping the current ones", () => {
    expect(fallbackPath("/usr/bin:/usr/local/bin", "/home/u")).toBe(
      "/home/u/.local/bin:/opt/homebrew/bin:/usr/bin:/usr/local/bin",
    );
  });
});

// Fake shells are /bin/sh scripts, and process groups are POSIX.
describe.skipIf(process.platform === "win32")("resolveShellPathAsync", () => {
  let dir: string;
  const pidFile = () => join(dir, "pids");
  const pids = () => readFileSync(pidFile(), "utf8").trim().split("\n").map(Number);

  function shell(body: string): string {
    const file = join(dir, "shell");
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  }

  /** Ignores SIGTERM and never exits, with a subshell that holds stdout open too. */
  const hang = () => `trap '' TERM\necho $$ >> "${pidFile()}"\nsleep 30 &\necho $! >> "${pidFile()}"\nwait`;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "shell-path-"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    killShellPathProbes();
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("returns the PATH, ignoring what the profile prints around it", async () => {
    const path = await resolveShellPathAsync({ shell: shell(`echo banner\n${print("/a:/b")}\necho bye`) });
    expect(path).toBe("/a:/b");
  });

  it("answers as soon as the PATH is printed, and kills a shell that never exits", async () => {
    const started = Date.now();
    const path = await resolveShellPathAsync({ shell: shell(`${print("/a")}\n${hang()}`), timeoutMs: 20_000 });
    expect(path).toBe("/a");
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it("gives up on a silent shell that ignores SIGTERM and leaves no processes", async () => {
    const path = await resolveShellPathAsync({ shell: shell(hang()), timeoutMs: 1000 });
    expect(path).toBe(fallbackPath());
    await vi.waitFor(() => expect(pids().filter(alive)).toEqual([]));
  });

  it("kills a probe that is still running when asked to (app quit)", async () => {
    const pending = resolveShellPathAsync({ shell: shell(hang()), timeoutMs: 20_000 });
    await vi.waitFor(() => expect(existsSync(pidFile()) && pids().length).toBe(2));
    killShellPathProbes();
    await expect(pending).resolves.toBe(fallbackPath());
    await vi.waitFor(() => expect(pids().filter(alive)).toEqual([]));
  });

  it("falls back when the shell exits without printing or can't start", async () => {
    await expect(resolveShellPathAsync({ shell: shell("exit 1") })).resolves.toBe(fallbackPath());
    await expect(resolveShellPathAsync({ shell: join(dir, "missing") })).resolves.toBe(fallbackPath());
  });
});
