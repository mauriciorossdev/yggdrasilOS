import { describe, expect, it } from "vitest";
import { currentPluginPaths } from "./pluginPaths.js";

const installed = "/Applications/Yggdrasil Avatar.app/Contents/Resources/app/node_modules/@yggdrasil";

describe("currentPluginPaths", () => {
  it("replaces where the app used to be, and keeps folders added by hand", () => {
    const old = "/private/var/AppTranslocation/x/app/node_modules/@yggdrasil";
    expect(currentPluginPaths([old, "/Users/ada/my-plugins"], installed)).toEqual([installed, "/Users/ada/my-plugins"]);
    expect(currentPluginPaths(["C:\\dev\\app\\node_modules\\@yggdrasil"], installed)).toEqual([installed]);
  });

  it("changes nothing when it is already current", () => {
    expect(currentPluginPaths([installed], installed)).toEqual([installed]);
    expect(currentPluginPaths([], installed)).toEqual([installed]);
  });
});
