import { useEffect, useState } from "react";
import { useStdin, useStdout } from "ink";
import { FOCUS_REPORTING_OFF, FOCUS_REPORTING_ON, focusFromChunk } from "./terminalFocus.js";

/**
 * Whether the terminal (the desktop app's pane) has focus. Turns on focus reporting and follows it.
 *
 * Terminals report only changes, never the starting state, so this starts as false and becomes true on the first
 * "gained" report or when a key arrives (a pane that gets keys has focus). Where the terminal doesn't support the mode
 * nothing ever arrives, and keys still flip it on.
 */
export function useTerminalFocus(): { focused: boolean; markFocused: () => void } {
  const { stdin } = useStdin();
  const { stdout } = useStdout();
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!(stdout as unknown as NodeJS.WriteStream | undefined)?.isTTY) return;
    stdout.write(FOCUS_REPORTING_ON);
    const onData = (data: Buffer | string) => {
      const next = focusFromChunk(typeof data === "string" ? data : data.toString("utf8"));
      if (next !== null) setFocused(next);
    };
    stdin.on("data", onData);
    return () => {
      stdin.off("data", onData);
      stdout.write(FOCUS_REPORTING_OFF);
    };
  }, [stdin, stdout]);

  return { focused, markFocused: () => setFocused(true) };
}
