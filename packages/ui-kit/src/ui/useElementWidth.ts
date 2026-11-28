import { useLayoutEffect, useState, type RefObject } from "react";

/** The element's current content width in px (0 until measured), kept live with a ResizeObserver. */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  const [el, setElement] = useState<HTMLElement | null>(null);

  // The ref can come to point at a new node (a portal, a remount) while the ref object stays the same,
  // so the node is re-read after every render; React skips the update when it didn't change.
  useLayoutEffect(() => setElement(ref.current));

  useLayoutEffect(() => {
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);

  return width;
}
