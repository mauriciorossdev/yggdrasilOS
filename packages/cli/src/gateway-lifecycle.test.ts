import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXIT_ON_STDIN_CLOSE, exitOnShutdown } from "./gateway-lifecycle.js";

function fakeProcess(env: Record<string, string> = {}) {
  const proc = Object.assign(new EventEmitter(), {
    env,
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exit: vi.fn(),
  });
  return { proc, asProcess: proc as unknown as NodeJS.Process };
}

const tick = () => vi.advanceTimersByTimeAsync(0);

describe("exitOnShutdown", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stops once and exits on a signal", async () => {
    const { proc, asProcess } = fakeProcess();
    const stop = vi.fn(async () => {});
    exitOnShutdown(stop, asProcess);

    proc.emit("SIGTERM");
    proc.emit("SIGINT");
    await tick();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(proc.exit).toHaveBeenCalledWith(0);
  });

  it("stops when the parent closes stdin, and does not pass the flag on", async () => {
    const { proc, asProcess } = fakeProcess({ [EXIT_ON_STDIN_CLOSE]: "1" });
    const stop = vi.fn(async () => {});
    exitOnShutdown(stop, asProcess);

    expect(proc.env[EXIT_ON_STDIN_CLOSE]).toBeUndefined();
    proc.stdin.end();
    await tick();

    expect(stop).toHaveBeenCalledTimes(1);
    expect(proc.exit).toHaveBeenCalledWith(0);
  });

  it("ignores stdin when not asked to watch it", async () => {
    const { proc, asProcess } = fakeProcess();
    const stop = vi.fn(async () => {});
    exitOnShutdown(stop, asProcess);

    proc.stdin.end();
    proc.stdin.resume();
    await tick();

    expect(stop).not.toHaveBeenCalled();
  });

  it("exits anyway when stopping hangs", async () => {
    const { proc, asProcess } = fakeProcess();
    exitOnShutdown(() => new Promise<void>(() => {}), asProcess, 100);

    proc.emit("SIGTERM");
    await vi.advanceTimersByTimeAsync(100);

    expect(proc.exit).toHaveBeenCalledWith(1);
  });
});
