import { describe, expect, it } from "vitest";
import { en, type Key } from "./en.js";
import { es } from "./es.js";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("translations", () => {
  it("keeps the same placeholders in both languages", () => {
    for (const key of Object.keys(en) as Key[]) expect(placeholders(es[key]), key).toEqual(placeholders(en[key]));
  });
});
