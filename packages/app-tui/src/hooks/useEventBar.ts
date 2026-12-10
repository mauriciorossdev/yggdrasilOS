import { useCallback, useEffect, useRef, useState } from "react";

/** How long a line stays in the event bar. */
export const EVENT_BAR_MS = 4000;

/** The text in the event bar: `show` replaces it and restarts the clock, and it goes away on its own. */
export function useEventBar(): { text: string | null; show: (text: string) => void } {
  const [text, setText] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const show = useCallback((next: string) => {
    setText(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setText(null), EVENT_BAR_MS);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);
  return { text, show };
}
