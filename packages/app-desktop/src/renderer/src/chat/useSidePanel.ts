import { useCallback, useEffect, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { setBrowserTabCovered, setBrowserTabOcclusion } from "../browser/browserTabBridge.js";
import { sidePanelKey, type SidePanel } from "../plugins/pluginTypes.js";
import {
  clampPanelWidth,
  createSidePanelReducer,
  defaultPanelWidth,
  initialSidePanelState,
  readPanelPinned,
  SIDE_PANEL_MOTION_MS,
  writePanelPinned,
} from "./sidePanelMotion.js";
import type { DiffTarget } from "../files/RemoteFilesPanel.js";

const sidePanelReducer = createSidePanelReducer<SidePanel>(sidePanelKey);

/** Width of .file-content-resizer in styles.css. */
export const PANEL_RESIZER_WIDTH = 4;

/** The panel beside the chat: its tabs, width, pinning and motion. */
export function useSidePanel() {
  const [{ tabs: panelTabs, activeKey: activePanelKey, phase: panelPhase }, dispatchPanel] = useReducer(
    sidePanelReducer,
    undefined,
    initialSidePanelState<SidePanel>,
  );
  // The tab that is showing; everything below that asked "is a panel open / what is it" reads this.
  const sidePanel = panelTabs.find((p) => sidePanelKey(p) === activePanelKey) ?? panelTabs[0] ?? null;
  const [panelWidth, setPanelWidth] = useState(() => defaultPanelWidth(window.innerWidth));

  // Every time the panel becomes visible it should start at 60vw, not
  // whatever width a previous open session was resized/left at.
  const panelVisibleRef = useRef(false);
  panelVisibleRef.current = panelTabs.length > 0 && panelPhase !== "exit";
  const openInPanel = useCallback((panel: SidePanel) => {
    if (!panelVisibleRef.current) setPanelWidth(defaultPanelWidth(window.innerWidth));
    dispatchPanel({ type: "open", panel });
  }, []);
  const openDiff = useCallback((target: DiffTarget) => openInPanel({ kind: "diff", ...target }), [openInPanel]);
  const openPluginPanel = useCallback((key: string) => openInPanel({ kind: "plugin", key }), [openInPanel]);
  const openTerminalPanel = useCallback((id: string) => openInPanel({ kind: "terminal", id }), [openInPanel]);
  useEffect(() => {
    if (panelPhase === "open") return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(() => dispatchPanel({ type: "settled" }), reduced ? 0 : SIDE_PANEL_MOTION_MS);
    return () => clearTimeout(timer);
  }, [panelPhase]);
  const [panelPinned, setPanelPinned] = useState(readPanelPinned);
  const togglePanelPinned = useCallback(() => {
    setPanelPinned((pinned) => {
      writePanelPinned(!pinned);
      return !pinned;
    });
  }, []);
  // The Browser tab's page is a native layer that paints over any DOM, whatever its
  // z-index, so floating over it means cutting the page off where the panel starts.
  const panelFloating = !!sidePanel && !panelPinned;
  useEffect(() => {
    setBrowserTabOcclusion(panelFloating ? panelWidth + PANEL_RESIZER_WIDTH : 0);
  }, [panelFloating, panelWidth]);
  // Preventing the default stops the drag from selecting the text it crosses, and the
  // capture keeps it alive over the editor, terminals and plugin iframes under the pointer.
  const startPanelResize = (e: ReactPointerEvent<HTMLDivElement>, overBrowser: boolean) => {
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    // Pointer capture doesn't reach across the Browser tab's native page, so it's swapped for a still image meanwhile.
    if (overBrowser) setBrowserTabCovered(true);
    const startX = e.clientX;
    const startWidth = panelWidth;
    const move = (m: PointerEvent) => setPanelWidth(clampPanelWidth(startWidth - (m.clientX - startX), window.innerWidth));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      if (overBrowser) setBrowserTabCovered(false);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  return {
    panelTabs,
    activePanelKey,
    panelPhase,
    dispatchPanel,
    sidePanel,
    panelWidth,
    panelPinned,
    togglePanelPinned,
    openInPanel,
    openDiff,
    openPluginPanel,
    openTerminalPanel,
    startPanelResize,
  };
}

export type SidePanelState = ReturnType<typeof useSidePanel>;
