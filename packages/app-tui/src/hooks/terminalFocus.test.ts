import { describe, expect, it } from "vitest";
import { focusFromChunk, isFocusReportInput } from "./terminalFocus.js";

describe("focusFromChunk", () => {
  it("reads a focus gained / lost report", () => {
    expect(focusFromChunk("\u001b[I")).toBe(true);
    expect(focusFromChunk("\u001b[O")).toBe(false);
  });

  it("takes the last report when a chunk carries several", () => {
    expect(focusFromChunk("\u001b[I\u001b[O")).toBe(false);
    expect(focusFromChunk("\u001b[O\u001b[I")).toBe(true);
  });

  it("is null for ordinary input, including arrow keys", () => {
    expect(focusFromChunk("hello")).toBeNull();
    expect(focusFromChunk("\u001b[A")).toBeNull();
  });
});

describe("isFocusReportInput", () => {
  it("matches only what ink leaves of a focus report", () => {
    expect(isFocusReportInput("[I")).toBe(true);
    expect(isFocusReportInput("[O")).toBe(true);
    expect(isFocusReportInput("I")).toBe(false);
    expect(isFocusReportInput("[I]")).toBe(false);
  });
});
