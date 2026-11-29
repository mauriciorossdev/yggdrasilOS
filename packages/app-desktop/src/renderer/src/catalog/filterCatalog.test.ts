import { expect, it } from "vitest";
import { filterCatalog, readableDescription } from "./filterCatalog.js";

const entry = (name: string, category: string, description: string) => ({ id: `${category}/${name}`, type: "agent" as const, name, category, description, downloads: 0 });

it("needs every word, and keeps to the category", () => {
  const all = [entry("react-expert", "frontend", "Builds React UIs"), entry("sql", "data", "Writes queries for React apps")];
  expect(filterCatalog(all, "react ui", "").map((e) => e.name)).toEqual(["react-expert"]);
  expect(filterCatalog(all, "react", "data").map((e) => e.name)).toEqual(["sql"]);
  expect(filterCatalog(all, "", "")).toHaveLength(2);
});

it("shows a description without escaped breaks or the examples for the model", () => {
  expect(readableDescription("Use it when testing.\\n\\nSpecifically:\\n<example>\\nuser: hi")).toBe("Use it when testing.\n\nSpecifically:");
});
