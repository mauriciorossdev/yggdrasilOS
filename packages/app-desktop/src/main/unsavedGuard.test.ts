import { describe, expect, it, vi } from "vitest";
import { createUnsavedGuard, type UnsavedGuardDeps } from "./unsavedGuard.js";

const items = [{ name: "app.ts", canSave: true }];

function guard(over: Partial<UnsavedGuardDeps<string>> = {}) {
  const deps: UnsavedGuardDeps<string> = {
    check: vi.fn(async () => items),
    saveAll: vi.fn(async () => []),
    ask: vi.fn(async () => "cancel" as const),
    reportFailed: vi.fn(async () => {}),
    ...over,
  };
  return { deps, guard: createUnsavedGuard(deps) };
}

describe("createUnsavedGuard", () => {
  it("closes without asking when nothing is unsaved", async () => {
    const { deps, guard: g } = guard({ check: async () => [] });
    expect(await g.mayClose("w")).toBe(true);
    expect(deps.ask).not.toHaveBeenCalled();
  });

  it("follows the choice", async () => {
    expect(await guard().guard.mayClose("w")).toBe(false);
    const discard = guard({ ask: async () => "discard" });
    expect(await discard.guard.mayClose("w")).toBe(true);
    expect(discard.deps.saveAll).not.toHaveBeenCalled();
    const save = guard({ ask: async () => "save" });
    expect(await save.guard.mayClose("w")).toBe(true);
    expect(save.deps.saveAll).toHaveBeenCalledWith("w");
  });

  it("stays open and says what failed to save", async () => {
    const { deps, guard: g } = guard({ ask: async () => "save", saveAll: async () => ["app.ts"] });
    expect(await g.mayClose("w")).toBe(false);
    expect(deps.reportFailed).toHaveBeenCalledWith("w", ["app.ts"]);
  });

  it("doesn't trap the user when a window can't answer", async () => {
    expect(await guard({ check: () => new Promise(() => {}), checkTimeoutMs: 5 }).guard.mayClose("w")).toBe(true);
    expect(await guard({ check: async () => Promise.reject(new Error("crashed")) }).guard.mayClose("w")).toBe(true);
  });

  it("treats a save that never finishes as failed", async () => {
    const { guard: g } = guard({ ask: async () => "save", saveAll: () => new Promise(() => {}), saveTimeoutMs: 5 });
    expect(await g.mayClose("w")).toBe(false);
  });

  it("stops at the first window that cancels", async () => {
    const ask = vi.fn(async (w: string) => (w === "a" ? ("discard" as const) : ("cancel" as const)));
    const { guard: g } = guard({ ask });
    expect(await g.mayCloseAll(["a", "b", "c"])).toBe(false);
    expect(ask.mock.calls.map(([w]) => w)).toEqual(["a", "b"]);
  });
});
