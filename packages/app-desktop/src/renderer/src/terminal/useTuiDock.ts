import { useEffect, useState } from "react";
import type { LeafPane } from "./paneTree.js";
import type { TerminalRegistry } from "./terminalRegistry.js";

/**
 * Rows the dock shows: the Yggdrasil TUI's input box (3), its status bar (2) and the event bar (1), plus one to spare
 * for the slash suggestions' first line. A little history above the input is the cost of not measuring the frame.
 */
export const DOCK_ROWS = 7;

/** Whether the pane's viewport is above the bottom of its buffer (the user scrolled back through the history). */
export function isScrolledUp(buffer: { viewportY: number; baseY: number }): boolean {
  return buffer.viewportY < buffer.baseY;
}

/**
 * For a Yggdrasil TUI pane: whether it is scrolled back, and how tall (px) its dock is. The TUI draws its input at
 * the end of the same buffer as the history, so scrolling back takes the input out of view; the dock is a live copy
 * of the last rows, shown at the pane's bottom edge while that happens.
 *
 * Call it after useXtermPane, so the pane's terminal already exists in the registry when this runs.
 */
export function useTuiDock(registry: TerminalRegistry, leaf: LeafPane): { scrolledUp: boolean; height: number } {
  const [scrolledUp, setScrolledUp] = useState(false);
  const [height, setHeight] = useState(0);
  const isTui = !!leaf.yggdrasilAgentId;

  useEffect(() => {
    if (!isTui) return;
    const term = registry.get(leaf.id)?.term;
    if (!term) return;
    const update = () => {
      setScrolledUp(isScrolledUp(term.buffer.active));
      const row = term.element?.querySelector(".xterm-rows > div");
      setHeight(Math.round((row?.getBoundingClientRect().height ?? 0) * DOCK_ROWS));
    };
    update();
    const subs = [term.onScroll(update), term.onWriteParsed(update), term.onResize(update)];
    return () => subs.forEach((s) => s.dispose());
  }, [registry, leaf.id, isTui]);

  return { scrolledUp: isTui && scrolledUp, height };
}
