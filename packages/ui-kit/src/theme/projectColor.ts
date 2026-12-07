import { contrastRatio, mixHex, readableOn } from "./color.js";

// A project's color is whatever the user picked, so it is never used bare: text drawn on it, and
// text or lines drawn with it, each get a shade computed to stay readable.

/** Smallest contrast for normal text (WCAG AA). */
const READABLE = 4.5;

/** Text color for a surface painted with `color`. */
export function textOnColor(color: string): string {
  const best = readableOn(color);
  // Near-black falls just short on a few mid tones, where pure black reaches it.
  return contrastRatio(color, best) >= READABLE ? best : "#000000";
}

/** `color`, lightened or darkened only as far as needed to be read on every one of `backgrounds`. */
export function inkOn(color: string, backgrounds: string[]): string {
  const worst = (c: string) => Math.min(...backgrounds.map((bg) => contrastRatio(c, bg)));
  const towards = worst("#ffffff") >= worst("#000000") ? "#ffffff" : "#000000";
  for (let step = 0; step <= 20; step++) {
    const candidate = mixHex(color, towards, step / 20);
    if (worst(candidate) >= READABLE) return candidate;
  }
  return towards;
}

/** The custom properties of a project's color on a theme with these backgrounds. */
export function projectColorVars(color: string, backgrounds: string[]): Record<string, string> {
  return {
    "--project-accent-color": color,
    "--project-accent-fg": textOnColor(color),
    "--project-accent-ink": inkOn(color, backgrounds),
  };
}
