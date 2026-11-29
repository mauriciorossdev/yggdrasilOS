import { describe, expect, it, vi } from "vitest";
import { canSelfUpdate, createUpdateFlow, type Updater, type UpdateState } from "./updateFlow.js";

const v15 = { version: "0.1.15", url: "https://example.test/15" };
const v16 = { version: "0.1.16", url: "https://example.test/16" };

function fakeUpdater(download: () => Promise<unknown> = async () => []) {
  let progress: (p: { percent: number }) => void = () => {};
  const updater: Updater = {
    checkForUpdates: vi.fn(async () => ({})),
    downloadUpdate: vi.fn(download),
    quitAndInstall: vi.fn(),
    on: (_event, listener) => {
      progress = listener;
    },
  };
  return { updater, progress: (percent: number) => progress({ percent }) };
}

describe("canSelfUpdate", () => {
  it("is true only for a packaged Windows build or an AppImage", () => {
    expect(canSelfUpdate({ isPackaged: true, platform: "win32" })).toBe(true);
    expect(canSelfUpdate({ isPackaged: true, platform: "linux", appImage: "/a.AppImage" })).toBe(true);
    expect(canSelfUpdate({ isPackaged: true, platform: "linux" })).toBe(false);
    expect(canSelfUpdate({ isPackaged: true, platform: "darwin" })).toBe(false);
    expect(canSelfUpdate({ isPackaged: false, platform: "win32" })).toBe(false);
  });
});

describe("createUpdateFlow", () => {
  it("only offers the release page when the app can't update itself", async () => {
    const flow = createUpdateFlow({ updater: null, onChange: () => {}, quit: () => {} });
    flow.found(v15);
    await flow.download();
    flow.install();
    expect(flow.current()).toEqual({ ...v15, phase: "manual" });
  });

  it("downloads nothing until asked, then reports progress and installs", async () => {
    let finish = () => {};
    const fake = fakeUpdater(() => new Promise<void>((resolve) => (finish = resolve)));
    const seen: (UpdateState | null)[] = [];
    const quit = vi.fn();
    const flow = createUpdateFlow({ updater: fake.updater, onChange: (s) => seen.push(s), quit });

    flow.found(v15);
    expect(fake.updater.checkForUpdates).not.toHaveBeenCalled();
    flow.install();
    expect(fake.updater.quitAndInstall).not.toHaveBeenCalled();

    const running = flow.download();
    await Promise.resolve();
    fake.progress(40.7);
    expect(flow.current()).toEqual({ ...v15, phase: "downloading", percent: 40 });
    finish();
    await running;
    expect(flow.current()).toEqual({ ...v15, phase: "ready" });
    expect(flow.installOnQuit()).toBe(false);
    // A quit the user cancels must not leave the install pending for the next one.
    flow.install();
    flow.cancelRestart();
    expect(flow.installOnQuit()).toBe(false);
    quit.mockClear();
    flow.install();
    expect(quit).toHaveBeenCalledOnce();
    // Not before the app has finished shutting down.
    expect(fake.updater.quitAndInstall).not.toHaveBeenCalled();
    expect(flow.installOnQuit()).toBe(true);
    expect(fake.updater.quitAndInstall).toHaveBeenCalledWith(true, true);
    expect(seen.at(-1)?.phase).toBe("ready");
  });

  it("falls back to the release page when the download fails", async () => {
    const onError = vi.fn();
    const fake = fakeUpdater(async () => {
      throw new Error("offline");
    });
    const flow = createUpdateFlow({ updater: fake.updater, onChange: () => {}, onError, quit: () => {} });
    flow.found(v15);
    await flow.download();
    expect(flow.current()).toEqual({ ...v15, phase: "failed" });
    expect(onError).toHaveBeenCalledOnce();
  });

  it("keeps a dismissed notice hidden until a newer version or a finished download", async () => {
    let finish = () => {};
    const fake = fakeUpdater(() => new Promise<void>((resolve) => (finish = resolve)));
    const flow = createUpdateFlow({ updater: fake.updater, onChange: () => {}, quit: () => {} });
    flow.found(v15);
    flow.dismiss();
    flow.found(v15);
    expect(flow.current()).toBeNull();
    flow.found(v16);
    expect(flow.current()?.version).toBe("0.1.16");

    const running = flow.download();
    await Promise.resolve();
    flow.dismiss();
    fake.progress(50);
    expect(flow.current()).toBeNull();
    finish();
    await running;
    expect(flow.current()?.phase).toBe("ready");
  });
});
