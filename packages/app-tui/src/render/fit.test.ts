import { describe, expect, it } from "vitest";
import { bothEnds, lastRows } from "./fit.js";

describe("lastRows", () => {
  it("keeps what fits, counting wrapped lines", () => {
    expect(lastRows("a\nb\nc", 5, 10)).toEqual({ text: "a\nb\nc", hidden: 0 });
    expect(lastRows(`a\n${"x".repeat(25)}\nc`, 3, 10)).toEqual({ text: "c", hidden: 2 });
  });

  it("keeps the end of one line taller than the space", () => {
    expect(lastRows(`first\n${"x".repeat(40)}END`, 2, 10).text).toBe(`${"x".repeat(17)}END`);
  });
});

describe("bothEnds", () => {
  it("leaves a short text alone and shows both ends of a long one", () => {
    expect(bothEnds("a\nb", 4, 80)).toBe("a\nb");
    const out = bothEnds(Array.from({ length: 30 }, (_, i) => `line${i}`).join("\n"), 5, 80);
    expect(out.split("\n")).toEqual(["line0", "line1", "… 26 lines not shown …", "line28", "line29"]);
  });
});
