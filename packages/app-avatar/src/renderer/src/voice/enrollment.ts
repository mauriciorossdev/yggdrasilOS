import { afterWakePhrase, editDistance, normalizeName } from "./wake.js";

/** How many times the name is asked for. */
export const NAME_SAMPLES = 8;

/** Read aloud to find variants that ordinary speech would set off. */
export const SENTENCES = {
  es: [
    "A ver qué tenemos para hoy.",
    "Abre el navegador y busca música.",
    "Hay que revisar el correo antes de salir.",
    "Ahora va a llover toda la tarde.",
  ],
  en: [
    "Have a look at what we have today.",
    "Open the browser and find some music.",
    "Check the mail before you leave.",
    "Ever since then it has been raining.",
  ],
};

export type Enrollment = {
  /** Spellings to accept besides the phrase itself. */
  variants: string[];
  /** Name samples recognized by the phrase alone, and with the variants. */
  before: number;
  after: number;
  /** Variants left out because an ordinary sentence contained them. */
  rejected: string[];
  /** The phrase itself was in an ordinary sentence: better to pick another name. */
  phraseInSentences: boolean;
};

const contains = (sentence: string, words: string) => ` ${normalizeName(sentence)} `.includes(` ${words} `);

/**
 * What the recognizer wrote when the name was said (`samples`) and when other things were said
 * (`sentences`). A variant must look something like the name, so a cough written as a word isn't learned.
 */
export function enroll(phrase: string, samples: string[], sentences: string[]): Enrollment {
  const wanted = normalizeName(phrase);
  const size = wanted.split(" ").length;
  const candidates = new Set<string>();
  for (const sample of samples) {
    const heard = normalizeName(sample);
    if (!heard || afterWakePhrase(sample, phrase) !== null) continue;
    if (heard.split(" ").length > size + 1) continue;
    if (editDistance(heard.replace(/ /g, ""), wanted.replace(/ /g, "")) > Math.ceil(wanted.length / 2)) continue;
    candidates.add(heard);
  }
  const rejected = [...candidates].filter((variant) => sentences.some((s) => contains(s, variant)));
  const variants = [...candidates].filter((variant) => !rejected.includes(variant));
  const recognized = (extra: string[]) => samples.filter((s) => afterWakePhrase(s, phrase, extra) !== null).length;
  return {
    variants,
    rejected,
    before: recognized([]),
    after: recognized(variants),
    phraseInSentences: sentences.some((s) => contains(s, wanted)),
  };
}
