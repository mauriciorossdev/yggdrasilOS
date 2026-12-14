import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain script, no types
import { mergeMacFeeds } from "../scripts/merge-mac-feed.mjs";

const feed = (arch: string, version = "1.2.3") =>
  [
    `version: ${version}`,
    "files:",
    `  - url: Yggdrasil-${version}-${arch}-mac.zip`,
    `    sha512: zip-${arch}`,
    "    size: 1",
    `  - url: Yggdrasil-${version}-${arch}.dmg`,
    `    sha512: dmg-${arch}`,
    "    size: 2",
    `path: Yggdrasil-${version}-${arch}-mac.zip`,
    `sha512: zip-${arch}`,
    "releaseDate: '2026-01-01T00:00:00.000Z'",
    "",
  ].join("\n");

describe("mergeMacFeeds", () => {
  it("lists both architectures, arm64 first and as the default", () => {
    const lines: string[] = mergeMacFeeds(feed("arm64"), feed("x64")).split("\n");

    expect(lines.filter((l) => l.includes("url:")).map((l) => l.trim())).toEqual([
      "- url: Yggdrasil-1.2.3-arm64-mac.zip",
      "- url: Yggdrasil-1.2.3-arm64.dmg",
      "- url: Yggdrasil-1.2.3-x64-mac.zip",
      "- url: Yggdrasil-1.2.3-x64.dmg",
    ]);
    expect(lines).toContain("path: Yggdrasil-1.2.3-arm64-mac.zip");
    expect(lines).toContain("sha512: zip-arm64");
    expect(lines.filter((l) => l.startsWith("path:"))).toHaveLength(1);
  });

  it("refuses to join different versions", () => {
    expect(() => mergeMacFeeds(feed("arm64"), feed("x64", "1.2.4"))).toThrow(/versions differ/);
  });

  it("refuses feeds in the wrong order", () => {
    expect(() => mergeMacFeeds(feed("x64"), feed("arm64"))).toThrow(/no arm64 zip/);
  });
});
