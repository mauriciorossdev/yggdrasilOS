import type { ILinkHandler } from "@xterm/xterm";

/** Schemes a terminal may open in the OS browser. OSC 8 links can carry anything, so file:, javascript: and the like are not opened. */
const OPENABLE = new Set(["http:", "https:", "mailto:"]);

export function isOpenableTerminalUrl(uri: string): boolean {
  try {
    return OPENABLE.has(new URL(uri).protocol);
  } catch {
    return false;
  }
}

/**
 * Opens a link the terminal printed. Passing the uri to `window.open` up front lets the
 * main process hand it to the OS browser; the default flow (`window.open()` then setting
 * `.location.href`) lands on "about:blank" there.
 */
export function openTerminalUrl(uri: string): void {
  if (isOpenableTerminalUrl(uri)) window.open(uri, "_blank", "noopener");
}

/**
 * For xterm's `linkHandler` option, which handles OSC 8 hyperlinks (the clickable links
 * the `claude` CLI and other tools print). Without it xterm asks "Do you want to navigate
 * to…? WARNING: This link could potentially be dangerous" through `confirm()` and then
 * fails to open the page.
 */
export const terminalLinkHandler: ILinkHandler = {
  activate: (_event, uri) => openTerminalUrl(uri),
  allowNonHttpProtocols: false,
};
