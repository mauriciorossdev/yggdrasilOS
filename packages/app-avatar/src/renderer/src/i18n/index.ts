import { getLanguage, resolveLanguage, setLanguage, translate, useI18n } from "@yggdrasil/ui-kit";
import { en, type Key } from "./en.js";
import { es } from "./es.js";

export type { Key } from "./en.js";
export { useI18n };

/** The language is the kit's, so the shared chat components change with the rest of the app. */
export function t(key: Key, vars?: Record<string, string | number>): string {
  return translate(getLanguage() === "es" ? es : en, en, key, vars);
}

/** `saved` is the choice in Settings; empty follows the computer. */
export function applyLanguage(saved: string): void {
  setLanguage(resolveLanguage(saved, navigator.language));
}
