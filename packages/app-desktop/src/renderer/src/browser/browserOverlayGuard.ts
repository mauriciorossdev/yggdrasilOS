/**
 * The Browser tab's page is a native view Electron paints above every DOM
 * node, so any menu, dialog or popup drawn over it would end up behind it.
 * Instead of each popup asking to cover the page, this watches the DOM: when
 * something that isn't the page's own placeholder is the topmost element over
 * the page area, the page is swapped for a still image (browserTabBridge.ts's
 * cover) and swapped back once the area is clear.
 */

export type SampleRect = { left: number; top: number; width: number; height: number };

/** Points to hit-test across [rect], on a grid roughly [step] px apart (always at least the four corners' insides and the centre). */
export function samplePoints(rect: SampleRect, step = 40): Array<[number, number]> {
  if (rect.width <= 2 || rect.height <= 2) return [];
  const cols = Math.max(2, Math.ceil(rect.width / step));
  const rows = Math.max(2, Math.ceil(rect.height / step));
  const points: Array<[number, number]> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      // Cell centres: a point on the very edge would hit the neighbour instead.
      points.push([rect.left + ((c + 0.5) * rect.width) / cols, rect.top + ((r + 0.5) * rect.height) / rows]);
    }
  }
  return points;
}

/** True when the topmost element at some sample point is not part of the page's own placeholder. */
export function isOverlaid(
  placeholder: Element,
  rect: SampleRect,
  topAt: (x: number, y: number) => Element | null = (x, y) => document.elementFromPoint(x, y),
): boolean {
  for (const [x, y] of samplePoints(rect)) {
    const top = topAt(x, y);
    if (top && !placeholder.contains(top)) return true;
  }
  return false;
}

/**
 * Re-checks after DOM changes (coalesced to one check per frame, and ignoring
 * what happens inside terminals, which mutate constantly and never overlay).
 * [getRect] returns the part of the page area the user can actually see, or
 * null while the tab is hidden.
 */
export function watchOverlays(
  placeholder: Element,
  getRect: () => SampleRect | null,
  onChange: (overlaid: boolean) => void,
): () => void {
  let frame = 0;
  let last = false;
  const check = () => {
    frame = 0;
    const rect = getRect();
    const next = rect ? isOverlaid(placeholder, rect) : false;
    if (next !== last) {
      last = next;
      onChange(next);
    }
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(check);
  };
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      const target = m.target instanceof Element ? m.target : m.target.parentElement;
      if (target?.closest(".xterm")) continue;
      schedule();
      return;
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  // A menu can also open by toggling a class or style, or finish its entrance animation later.
  const events = ["pointerdown", "pointerup", "contextmenu", "keydown", "keyup", "transitionend", "animationend"] as const;
  for (const name of events) document.addEventListener(name, schedule, true);
  schedule();
  return () => {
    observer.disconnect();
    for (const name of events) document.removeEventListener(name, schedule, true);
    if (frame) cancelAnimationFrame(frame);
    if (last) onChange(false);
  };
}
