import { expect, it } from "vitest";
import type { DashboardImportPreview } from "../../types.js";
import { changesSomething, widgetsToInstall } from "./dashboardImport.js";

const plugin = (id: string, status: "new" | "same" | "different", rejected?: string) => ({ id, status, rejected, name: id, permissions: [], tools: [], files: [] });
const card = (instanceId: string, status: "new" | "same" | "different", missingPlugin = false) => ({ instanceId, pluginId: "w", title: "", status, missingPlugin });
const preview: DashboardImportPreview = {
  planId: "p",
  plugins: [plugin("fresh", "new"), plugin("changed", "different"), plugin("equal", "same"), plugin("bad", "new", "no")],
  instances: [card("a", "same"), card("b", "different"), card("c", "new", true)],
};
const none = { accepted: false, plugins: {}, instances: {} };

it("installs new widgets, and changed ones only when asked", () => {
  expect(widgetsToInstall(preview, none)).toEqual(["fresh"]);
  expect(widgetsToInstall(preview, { ...none, plugins: { changed: "theirs" } })).toEqual(["fresh", "changed"]);
});

it("knows when there is nothing to do", () => {
  const nothing = { ...preview, plugins: [plugin("equal", "same")] };
  expect(changesSomething(nothing, none)).toBe(false);
  expect(changesSomething(nothing, { ...none, instances: { b: "theirs" } })).toBe(true);
});
