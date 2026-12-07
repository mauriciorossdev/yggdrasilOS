import { describe, expect, it } from "vitest";
import { contrastRatio, rgbToHex } from "./color.js";
import { PRESETS } from "./presets.js";
import { inkOn, textOnColor } from "./projectColor.js";

// A grid over the whole picker: 9 steps per channel.
const steps = [0, 32, 64, 96, 128, 160, 192, 224, 255];
const colors = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => rgbToHex(r, g, b))));

describe("project color", () => {
  it("has readable text on it, whatever was picked", () => {
    for (const color of colors) expect(contrastRatio(color, textOnColor(color)), color).toBeGreaterThanOrEqual(4.5);
  });

  it("reads as text on every preset theme", () => {
    for (const { id, core } of PRESETS) {
      for (const color of colors) {
        const ink = inkOn(color, [core.bg, core.surface]);
        for (const bg of [core.bg, core.surface]) {
          expect(contrastRatio(ink, bg), `${id} ${color} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it("keeps the picked color when it already reads", () => {
    expect(inkOn("#f9d65c", ["#000000"])).toBe("#f9d65c");
    expect(textOnColor("#1f4a4d")).toBe("#ffffff");
  });
});
