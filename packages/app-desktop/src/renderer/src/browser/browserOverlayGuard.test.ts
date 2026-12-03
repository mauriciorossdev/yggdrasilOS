import { describe, expect, it } from "vitest";
import { isOverlaid, samplePoints } from "./browserOverlayGuard.js";

describe("browser overlay guard", () => {
  it("samples inside the area, never on its edge", () => {
    const points = samplePoints({ left: 100, top: 50, width: 400, height: 200 });
    expect(points.length).toBeGreaterThan(4);
    for (const [x, y] of points) {
      expect(x).toBeGreaterThan(100);
      expect(x).toBeLessThan(500);
      expect(y).toBeGreaterThan(50);
      expect(y).toBeLessThan(250);
    }
    expect(samplePoints({ left: 0, top: 0, width: 0, height: 100 })).toEqual([]);
  });

  it("is overlaid only when something outside the placeholder is on top somewhere", () => {
    const inside = { contains: (el: unknown) => el === inside || el === child } as unknown as Element;
    const child = {} as Element;
    const menu = {} as Element;
    const rect = { left: 0, top: 0, width: 400, height: 400 };
    expect(isOverlaid(inside, rect, () => child)).toBe(false);
    expect(isOverlaid(inside, rect, () => null)).toBe(false);
    expect(isOverlaid(inside, rect, (x, y) => (x > 300 && y > 300 ? menu : inside))).toBe(true);
  });
});
