import { describe, expect, it } from "vitest";
import { isBlockedPluginNavigation } from "./pluginNavigation.js";

const FRAME = "ygg-plugin://plugin/global/demo/index.html?ygg-frame=1";

describe("isBlockedPluginNavigation", () => {
  it("blocks a plugin frame going to an external or local URL", () => {
    expect(isBlockedPluginNavigation(FRAME, "https://example.com/?d=secret")).toBe(true);
    expect(isBlockedPluginNavigation(FRAME, "http://localhost:3000/")).toBe(true);
    expect(isBlockedPluginNavigation(FRAME, "file:///etc/passwd")).toBe(true);
    expect(isBlockedPluginNavigation(FRAME, "vscode://open")).toBe(true);
  });

  it("allows a plugin frame to load its own pages", () => {
    expect(isBlockedPluginNavigation(FRAME, "ygg-plugin://plugin/global/demo/other.html")).toBe(false);
  });

  it("does not touch frames that are not plugin frames", () => {
    expect(isBlockedPluginNavigation("http://localhost:5173/", "https://example.com/")).toBe(false);
    expect(isBlockedPluginNavigation("", "https://example.com/")).toBe(false);
  });
});
