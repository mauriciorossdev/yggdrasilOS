import { describe, expect, it } from "vitest";
import { catalogIdFromUrl } from "./catalogDeepLink.js";

const id = (raw: string) => catalogIdFromUrl(new URL(raw));

describe("catalogIdFromUrl", () => {
  it("reads the id of a catalog link", () => {
    expect(id("yggdrasil://catalog/ejemplo-reloj")).toBe("ejemplo-reloj");
    expect(id("yggdrasil://catalog/clock/")).toBe("clock");
  });

  it("ignores other links", () => {
    expect(id("yggdrasil://open-project?id=x")).toBeNull();
    expect(id("https://catalog/clock")).toBeNull();
    expect(id("yggdrasil://catalog")).toBeNull();
  });

  it("refuses anything that is not a plain id", () => {
    expect(id("yggdrasil://catalog/..%2Fevil")).toBeNull();
    expect(id("yggdrasil://catalog/a/b")).toBeNull();
    expect(id("yggdrasil://catalog/Clock")).toBeNull();
    expect(id("yggdrasil://catalog/a%20b")).toBeNull();
    expect(id(`yggdrasil://catalog/${"a".repeat(65)}`)).toBeNull();
  });
});
