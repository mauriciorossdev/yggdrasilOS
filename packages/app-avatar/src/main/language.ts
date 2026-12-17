/** The interface language, for what the main process says to the user (dialogs and errors). */
let current: "en" | "es" = "en";

/** `saved` is the choice in Settings; empty follows the computer's locale. */
export function setMainLanguage(saved: string, locale: string): "en" | "es" {
  const code = saved || locale;
  current = code.toLowerCase().startsWith("es") ? "es" : "en";
  return current;
}

export function mainLanguage(): "en" | "es" {
  return current;
}

export function tr(english: string, spanish: string): string {
  return current === "es" ? spanish : english;
}
