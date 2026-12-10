/** DEC private mode 1004: the terminal reports focus changes as `ESC [ I` (gained) and `ESC [ O` (lost). */
export const FOCUS_REPORTING_ON = "\u001b[?1004h";
export const FOCUS_REPORTING_OFF = "\u001b[?1004l";

/** What a chunk of stdin says about focus: the last report in it, or null when it has none. */
export function focusFromChunk(chunk: string): boolean | null {
  const gained = chunk.lastIndexOf("\u001b[I");
  const lost = chunk.lastIndexOf("\u001b[O");
  if (gained < 0 && lost < 0) return null;
  return gained > lost;
}

/**
 * Ink hands an unnamed escape sequence to useInput with its ESC stripped, so a focus report would be typed into the
 * input as "[I" / "[O". True for exactly that.
 */
export function isFocusReportInput(input: string): boolean {
  return input === "[I" || input === "[O";
}
