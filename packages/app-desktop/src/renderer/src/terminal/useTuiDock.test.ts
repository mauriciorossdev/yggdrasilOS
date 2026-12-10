import { describe, expect, it } from "vitest";
import { DOCK_ROWS, isScrolledUp } from "./useTuiDock.js";

describe("isScrolledUp", () => {
  it("is false at the bottom of the buffer", () => {
    expect(isScrolledUp({ viewportY: 40, baseY: 40 })).toBe(false);
    expect(isScrolledUp({ viewportY: 0, baseY: 0 })).toBe(false);
  });

  it("is true once the viewport is above it", () => {
    expect(isScrolledUp({ viewportY: 12, baseY: 40 })).toBe(true);
  });
});

describe("DOCK_ROWS", () => {
  it("fits the input box, status bar and event bar", () => {
    expect(DOCK_ROWS).toBeGreaterThanOrEqual(6);
  });
});
