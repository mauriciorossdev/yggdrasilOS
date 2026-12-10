/** The line for the TUI event bar after a copy: how many characters (code points, so an emoji counts once). */
export function copiedNotice(text: string): string {
  const count = Array.from(text).length;
  return `Copied ${count} ${count === 1 ? "character" : "characters"}`;
}

/** The part of an xterm Terminal that copy-on-select needs. */
export type SelectableTerminal = {
  element?: HTMLElement | undefined;
  hasSelection(): boolean;
  getSelection(): string;
};

/**
 * Copies the pane's selection to the clipboard when the mouse button is released, like other TUIs do. On release,
 * not on every change of the selection, so dragging doesn't write the clipboard dozens of times.
 *
 * Returns what it did for tests: the copied text, or null when nothing was selected.
 */
export function copySelection(term: SelectableTerminal, write: (text: string) => Promise<void> | void): string | null {
  if (!term.hasSelection()) return null;
  const text = term.getSelection();
  if (!text) return null;
  void Promise.resolve(write(text)).catch(() => {
    // The clipboard can refuse (document not focused); the selection stays, so the user can still copy by hand.
  });
  return text;
}

/** Wires copySelection to the end of a mouse selection inside the terminal's element. */
export function attachCopyOnSelect(
  term: SelectableTerminal,
  write: (text: string) => Promise<void> | void = (text) => navigator.clipboard.writeText(text),
): void {
  term.element?.addEventListener("mouseup", () => {
    copySelection(term, write);
  });
}
