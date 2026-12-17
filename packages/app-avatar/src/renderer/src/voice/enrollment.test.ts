import { describe, expect, it } from "vitest";
import { enroll } from "./enrollment.js";
import { afterWakePhrase } from "./wake.js";

describe("enroll", () => {
  it("learns the spellings the phrase alone misses", () => {
    const result = enroll("avatar", ["Avatar.", "A vatar", "Abatar", "Abaton.", "Abaton"], ["Abre el navegador."]);
    expect(result.variants).toEqual(["a vatar", "abaton"]);
    expect(result).toMatchObject({ before: 2, after: 5, rejected: [], phraseInSentences: false });
  });

  it("drops a spelling that ordinary speech contains", () => {
    const result = enroll("avatar", ["A ver"], ["A ver qué tenemos para hoy."]);
    expect(result).toMatchObject({ variants: [], rejected: ["a ver"], after: 0 });
  });

  it("doesn't learn what sounds nothing like the name, or a whole sentence", () => {
    expect(enroll("avatar", ["Gracias.", "no se que dijo"], []).variants).toEqual([]);
  });

  it("says when the name itself is ordinary speech", () => {
    expect(enroll("casa", [], ["Voy a casa."]).phraseInSentences).toBe(true);
  });
});

describe("learned variants", () => {
  it("isn't needed for the name written in Cyrillic", () => {
    expect(afterWakePhrase("Аватар, abre el navegador", "avatar")).toBe("abre el navegador");
  });

  it("wake like the phrase, with a greeting, but without slack for mishearing", () => {
    expect(afterWakePhrase("Abaton, abre el navegador", "avatar", ["abaton"])).toBe("abre el navegador");
    expect(afterWakePhrase("Oye a vatar qué hora es", "avatar", ["a vatar"])).toBe("qué hora es");
    expect(afterWakePhrase("Abatin abre", "avatar", ["abaton"])).toBeNull();
  });
});
