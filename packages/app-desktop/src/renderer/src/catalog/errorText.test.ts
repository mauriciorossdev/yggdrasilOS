import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { enCatalog } from "../i18n/en.catalog.js";
import { errorText } from "./errorText.js";

const main = join(__dirname, "../../../main");

it("has a text for every code main can send", () => {
  const sources = [...readdirSync(join(main, "catalog")).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => join(main, "catalog", f)), join(main, "ipc/catalogIpc.ts")];
  const codes = new Set(sources.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/(?:CatalogError\(|code: )"([A-Za-z]+)"/g)].map((m) => m[1]!)));
  expect(codes.size).toBeGreaterThan(25);
  expect([...codes].filter((c) => !(`catalog.err.${c}` in enCatalog))).toEqual([]);
});

it("falls back to the message it was given for anything else", () => {
  const t = (key: string) => key;
  expect(errorText({ ok: false, error: "boom" }, t)).toBe("boom");
  expect(errorText({ ok: false, error: "x", code: "expired" }, t)).toBe("catalog.err.expired");
});
