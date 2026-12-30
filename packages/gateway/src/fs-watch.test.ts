import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startFsWatcher } from "./fs-watch.js";
import type { GatewayContext } from "./methods.js";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// "linux" exercises the chokidar watcher; the other run uses this OS's own.
describe.each([process.platform, "linux"])("startFsWatcher (%s)", (platform) => {
  const real = process.platform;
  let root: string;
  let stop: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await stop?.();
    Object.defineProperty(process, "platform", { value: real });
    if (root) await rm(root, { recursive: true, force: true });
  });

  it("refreshes listings for a new ignored file without indexing it", async () => {
    root = await mkdtemp(join(tmpdir(), "fs-watch-"));
    await writeFile(join(root, ".gitignore"), ".env\nlogs/\n");
    await mkdir(join(root, "logs"));
    await mkdir(join(root, "node_modules"));
    await sleep(300);

    const emit = vi.fn(async () => {});
    Object.defineProperty(process, "platform", { value: platform });
    stop = await startFsWatcher(root, { emit } as unknown as GatewayContext["events"]);
    await sleep(500);
    emit.mockClear();

    await writeFile(join(root, ".env"), "KEY=fake");
    await writeFile(join(root, "logs", "today.txt"), "noise");
    await writeFile(join(root, "node_modules", "dep.js"), "noise");
    await writeFile(join(root, "app.ts"), "code");

    const paths = (event: string) =>
      emit.mock.calls
        .filter((call) => (call as unknown[])[0] === event)
        .flatMap((call) => ((call as unknown[])[1] as { paths: string[] }).paths);
    await vi.waitFor(() => expect(paths("fs.changed")).toEqual(expect.arrayContaining([".env", "app.ts"])), {
      timeout: 5000,
    });
    await sleep(500);

    expect(paths("fs.contentChanged")).toContain("app.ts");
    expect(paths("fs.contentChanged")).not.toContain(".env");
    const all = [...paths("fs.changed"), ...paths("fs.contentChanged")];
    expect(all.filter((p) => p.startsWith("logs/") || p.startsWith("node_modules/"))).toEqual([]);
  });
});
