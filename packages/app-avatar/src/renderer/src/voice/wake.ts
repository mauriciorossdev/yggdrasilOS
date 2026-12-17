import { normalizeSpeech } from "./approval.js";

const CYRILLIC = "абвгдезиклмнопрстуфх";
const LATIN = "abvgdeziklmnoprstufh";

/** The recognizer now and then writes a lone word in Cyrillic ("Аватар"), which is the same sounds. */
export function normalizeName(text: string): string {
  return normalizeSpeech(text.toLowerCase().replace(/[а-я]/g, (letter) => LATIN[CYRILLIC.indexOf(letter)] ?? letter));
}

export function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j]!;
      row[j] = Math.min(current + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length]!;
}

/**
 * What was asked, when the utterance opens with the wake phrase (allowing a greeting before it and
 * a letter or so of mishearing) or with a variant learned in training (as written): "" for the name
 * alone, null when it wasn't addressed to us.
 */
export function afterWakePhrase(text: string, phrase: string, variants: string[] = []): string | null {
  const wanted = normalizeName(phrase);
  if (!wanted) return text.trim();
  const words = text.trim().split(/\s+/);
  const heard = words.map(normalizeName);
  const slack = wanted.length >= 8 ? 2 : wanted.length >= 4 ? 1 : 0;
  const first = ["hola", "oye", "ok", "hey", "oye,"].includes(heard[0] ?? "") ? 1 : 0;
  const names = [{ name: wanted, allowed: slack }, ...variants.map((name) => ({ name, allowed: 0 }))];
  for (const { name, allowed } of names) {
    const size = name.split(" ").length;
    for (const start of first ? [first, 0] : [0]) {
      if (editDistance(heard.slice(start, start + size).join(" "), name) <= allowed) {
        return words.slice(start + size).join(" ").replace(/^[,.:;!¡¿?\s]+/, "").trim();
      }
    }
  }
  return null;
}
