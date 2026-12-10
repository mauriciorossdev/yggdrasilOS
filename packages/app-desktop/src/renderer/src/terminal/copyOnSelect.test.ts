import { describe, expect, it, vi } from "vitest";
import { attachCopyOnSelect, copiedNotice, copySelection } from "./copyOnSelect.js";

const term = (selection: string) => ({
  hasSelection: () => selection !== "",
  getSelection: () => selection,
});

describe("copySelection", () => {
  it("writes the selected text to the clipboard", () => {
    const write = vi.fn();
    expect(copySelection(term("hola mundo"), write)).toBe("hola mundo");
    expect(write).toHaveBeenCalledWith("hola mundo");
  });

  it("does nothing without a selection, so a plain click leaves the clipboard alone", () => {
    const write = vi.fn();
    expect(copySelection(term(""), write)).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });

  it("survives a clipboard that refuses", async () => {
    const write = vi.fn().mockRejectedValue(new Error("not focused"));
    expect(copySelection(term("x"), write)).toBe("x");
    await Promise.resolve();
  });
});

describe("attachCopyOnSelect", () => {
  it("copies when the mouse is released over the terminal", () => {
    const listeners: Record<string, () => void> = {};
    const element = { addEventListener: (name: string, fn: () => void) => (listeners[name] = fn) } as unknown as HTMLElement;
    const write = vi.fn();
    attachCopyOnSelect({ ...term("selected"), element }, write);
    expect(write).not.toHaveBeenCalled();
    listeners.mouseup!();
    expect(write).toHaveBeenCalledWith("selected");
  });
});

describe("copiedNotice", () => {
  it("counts characters, singular for one", () => {
    expect(copiedNotice("hola mundo")).toBe("Copied 10 characters");
    expect(copiedNotice("x")).toBe("Copied 1 character");
  });

  it("counts an emoji once", () => {
    expect(copiedNotice("a😀")).toBe("Copied 2 characters");
  });
});
