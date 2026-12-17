import { describe, expect, it } from "vitest";
import { SUGGESTED_NAMES } from "./names.js";
import { afterWakePhrase } from "./wake.js";

// Common ways to start a sentence, including those close to the names that were rejected.
const OPENERS = {
  es: "abre cierra limpia manda busca lee dime dale pon sube baja para sigue envía escribe revisa muestra llama espera escucha oye hola ahora antes casi casa vale marca marzo atenta victoria",
  en: "open close clean send search read tell give put turn lower stop play write check show call wait listen hey hi now never over now victory very",
};

describe.each(["es", "en"] as const)("suggested names (%s)", (language) => {
  it("answer to themselves and not to how people start a sentence", () => {
    for (const name of SUGGESTED_NAMES[language]) {
      expect(afterWakePhrase(`${name}, abre el navegador`, name), name).toBe("abre el navegador");
      const words = OPENERS[language].split(" ").filter((word) => word.toLowerCase() !== name.toLowerCase());
      expect(words.filter((word) => afterWakePhrase(`${word} algo`, name) !== null), name).toEqual([]);
    }
  });
});
