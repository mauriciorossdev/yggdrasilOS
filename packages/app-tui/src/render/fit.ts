// What is still changing has to fit on screen: Ink redraws it in place, and anything taller than the terminal makes it
// clear and repaint on every update. Finished messages are printed whole into the terminal's own history instead.

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;]*m/g;

const rowsOf = (line: string, width: number): number => Math.max(1, Math.ceil(line.replace(ANSI, "").length / width));

/** The last lines that fit in `rows` once wrapped, and how many were left out above. */
export function lastRows(text: string, rows: number, width: number): { text: string; hidden: number } {
  const lines = text.split("\n");
  let used = 0;
  let start = lines.length;
  while (start > 0) {
    used += rowsOf(lines[start - 1]!, width);
    if (used > rows) break;
    start--;
  }
  // A single line longer than the whole space: keep its end.
  if (start === lines.length) return { text: lines.at(-1)!.slice(-rows * width), hidden: lines.length - 1 };
  return { text: lines.slice(start).join("\n"), hidden: start };
}

/** Both ends of a text that doesn't fit: what a command does is often at the end of it. */
export function bothEnds(text: string, rows: number, width: number): string {
  const lines = text.split("\n").flatMap((line) => line.match(new RegExp(`.{1,${width}}`, "g")) ?? [""]);
  if (lines.length <= rows) return text;
  const head = Math.ceil((rows - 1) / 2);
  const tail = rows - 1 - head;
  return [...lines.slice(0, head), `… ${lines.length - head - tail} lines not shown …`, ...lines.slice(lines.length - tail)].join("\n");
}
