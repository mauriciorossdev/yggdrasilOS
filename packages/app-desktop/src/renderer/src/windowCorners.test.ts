import { describe, expect, it } from "vitest";
import { windowRadius } from "./windowCorners.js";

describe("windowRadius", () => {
  it("follows the corner each OS draws", () => {
    expect(windowRadius("darwin", 27, false)).toBe(16);
    expect(windowRadius("darwin", 26, false)).toBe(16);
    expect(windowRadius("darwin", 15, false)).toBe(8);
    expect(windowRadius("win32", undefined, false)).toBe(8);
    expect(windowRadius("linux", undefined, false)).toBe(8);
  });

  it("is square in macOS full screen only", () => {
    expect(windowRadius("darwin", 27, true)).toBe(0);
    expect(windowRadius("win32", undefined, true)).toBe(8);
  });
});
