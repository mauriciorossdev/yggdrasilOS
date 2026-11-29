import { describe, expect, it, vi } from "vitest";
import { checkUnsaved, registerUnsaved, saveAllUnsaved } from "./registry.js";

describe("unsaved registry", () => {
  it("writes autosaved work without listing it and lists the rest", async () => {
    const auto = vi.fn(async () => true);
    const manual = vi.fn(async () => true);
    const off = registerUnsaved(() => [
      { name: "note.md", save: auto, auto: true },
      { name: "app.ts", save: manual },
      { name: "broken.md", save: async () => false, auto: true },
      { name: "conflict.ts", save: null },
    ]);
    expect(await checkUnsaved()).toEqual([
      { name: "app.ts", canSave: true },
      { name: "broken.md", canSave: true },
      { name: "conflict.ts", canSave: false },
    ]);
    expect(auto).toHaveBeenCalledOnce();
    expect(manual).not.toHaveBeenCalled();
    off();
    expect(await checkUnsaved()).toEqual([]);
  });

  it("reports what couldn't be saved, including a save that throws", async () => {
    const off = registerUnsaved(() => [
      { name: "ok", save: async () => true },
      { name: "throws", save: async () => Promise.reject(new Error("disk full")) },
      { name: "conflict", save: null },
    ]);
    expect(await saveAllUnsaved()).toEqual(["throws", "conflict"]);
    off();
  });
});
