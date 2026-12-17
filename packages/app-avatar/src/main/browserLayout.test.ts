import { describe, expect, it } from "vitest";
import { sideBySideLayout } from "./browserLayout.js";

describe("sideBySideLayout", () => {
  it("splits the usable screen without overlap", () => {
    const layout = sideBySideLayout({ x: 0, y: 38, width: 1512, height: 862 })!;
    expect(layout.app).toEqual({ x: 0, y: 38, width: 514, height: 862 });
    expect(layout.browser).toEqual({ x: 514, y: 38, width: 998, height: 862 });
  });

  it("keeps the chat readable and leaves the rest to the browser", () => {
    expect(sideBySideLayout({ x: 0, y: 0, width: 1100, height: 700 })!.app.width).toBe(400);
    expect(sideBySideLayout({ x: -2560, y: 0, width: 2560, height: 1400 })!.browser.x).toBe(-2000);
  });

  it("leaves a narrow screen alone", () => {
    expect(sideBySideLayout({ x: 0, y: 0, width: 1024, height: 700 })).toBeNull();
  });
});
