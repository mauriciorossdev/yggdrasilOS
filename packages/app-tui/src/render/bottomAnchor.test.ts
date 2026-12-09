import { describe, expect, it } from "vitest";
import { bottomPadding, EMPTY_FRAME_ROWS } from "./bottomAnchor.js";

describe("bottomPadding", () => {
  it("leaves room for the first frame and pushes it to the bottom", () => {
    expect(bottomPadding(50)).toBe("\n".repeat(50 - EMPTY_FRAME_ROWS));
  });
  it("adds nothing when the pane is no taller than the frame", () => {
    expect(bottomPadding(EMPTY_FRAME_ROWS)).toBe("");
    expect(bottomPadding(3)).toBe("");
  });
});
