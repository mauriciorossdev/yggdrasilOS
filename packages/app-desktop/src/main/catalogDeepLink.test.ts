import { describe, expect, it } from "vitest";
import { catalogLinkFromUrl } from "./catalogDeepLink.js";

const link = (raw: string) => catalogLinkFromUrl(new URL(raw));

describe("catalogLinkFromUrl", () => {
  it("reads the id of a catalog link", () => {
    expect(link("yggdrasil://catalog/ejemplo-reloj")).toEqual({ kind: "complemento", id: "ejemplo-reloj" });
    expect(link("yggdrasil://catalog/clock/")).toEqual({ kind: "complemento", id: "clock" });
  });

  it("reads the id of a theme link", () => {
    expect(link("yggdrasil://catalog/theme/rosa-pastel")).toEqual({ kind: "theme", id: "rosa-pastel" });
    expect(link("yggdrasil://catalog/theme/a/b")).toBeNull();
    expect(link("yggdrasil://catalog/theme/..%2Fevil")).toBeNull();
  });

  it("ignores other links", () => {
    expect(link("yggdrasil://open-project?id=x")).toBeNull();
    expect(link("https://catalog/clock")).toBeNull();
    expect(link("yggdrasil://catalog")).toBeNull();
  });

  it("refuses anything that is not a plain id", () => {
    expect(link("yggdrasil://catalog/..%2Fevil")).toBeNull();
    expect(link("yggdrasil://catalog/a/b")).toBeNull();
    expect(link("yggdrasil://catalog/Clock")).toBeNull();
    expect(link("yggdrasil://catalog/a%20b")).toBeNull();
    expect(link(`yggdrasil://catalog/${"a".repeat(65)}`)).toBeNull();
  });
});
