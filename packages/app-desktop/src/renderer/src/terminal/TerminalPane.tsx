import { useCallback, useEffect, useRef, useState } from "react";
import { usePaneBranch } from "./paneBranchContext.js";
import { PaneBranchChip } from "./PaneBranchChip.js";
import { AttentionBadge } from "./AttentionBadge.js";
import { PaneDocChip } from "./PaneDocChip.js";
import { QueueChip } from "./QueueChip.js";
import { usePaneAttention } from "./attentionStore.js";
import { createPortal } from "react-dom";
import {
  EllipsisHorizontalIcon,
  PlayIcon,
} from "@heroicons/react/20/solid";
import "@xterm/xterm/css/xterm.css";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "../i18n/index.js";
import type { LeafPane, PaneAction } from "./paneTree.js";
import type { TerminalRegistry } from "./terminalRegistry.js";
import { getFlowLink } from "./flowLinks.js";
import { captureVisibleText } from "./captureBuffer.js";
import { useDictation } from "./useDictation.js";
import { useSpeakLastResponse } from "./useSpeakLastResponse.js";
import { SpeakModeMenu } from "./SpeakModeMenu.js";
import { SplitMenu } from "./SplitMenu.js";
import { markRestarted } from "../scripts/scriptRuns.js";
import type { SessionRecord } from "../types.js";
import { FILE_DRAG_MIME, type FileDragPayload } from "../files/dragMimeType.js";
import { requestOpenDocument } from "../chat/documentsBridge.js";
import { requestTab } from "../chat/mainTabsBridge.js";
import { usePaneSpec } from "./usePaneSpec.js";
import { TerminalMirror } from "./TerminalMirror.js";
import { useTuiDock } from "./useTuiDock.js";
import { IconButton } from "../ui/index.js";
import { useElementWidth } from "@yggdrasil/ui-kit";
import { DelegateModal } from "./DelegateModal.js";
import { PaneActionsMenu } from "./PaneActionsMenu.js";
import { PaneHeaderActions } from "./PaneHeaderActions.js";
import { PaneMemoryTooltip } from "./PaneMemory.js";
import { PaneStatusBars } from "./PaneStatusBars.js";
import { shellQuote } from "./terminalPaths.js";
import { useXtermPane } from "./useXtermPane.js";
import { useActiveTab } from "../ui/mainTabsStore.js";

type Props = {
  leaf: LeafPane;
  registry: TerminalRegistry;
  projectPath: string | null;
  active: boolean;
  onFocus: () => void;
  onRename: (title: string) => void;
  onSplit: (direction: "row" | "column") => void;
  onClose: () => void;
  onMinimize: () => void;
  onDelegated?: (targetLeafId: string) => void;
  dispatch: React.Dispatch<PaneAction>;
  /** A phone is currently viewing/controlling this pane (main/terminals.ts's expandTerminalForMobile) — see the "Focus on mobile" overlay in PaneStatusBars.tsx. */
  mobileFocused?: boolean;
  /**
   * Rendered inside a TerminalCanvasView node (react-flow) rather than the
   * grid's flex tree — react-flow applies an inline pan/zoom `transform` to
   * its viewport element every frame, which makes `position: fixed`
   * (used by the expand overlay below and DelegateModal.tsx) contained by
   * that transformed ancestor instead of the real window (CSS containment
   * rule), so both overlays are portaled to document.body when this is
   * true. Also disables the header's native-HTML5 pane-swap drag: in
   * Canvas mode "moving a pane" already means dragging its node, and a
   * second, competing pointer-vs-native-DnD protocol on the same header
   * isn't meaningful there.
   */
  canvasMode?: boolean;
  /** Rendered in the Browser tab's agent dock: no split/minimize (it isn't part of the grid) and not draggable for pane swaps. */
  docked?: boolean;
};

export function TerminalPane({
  leaf,
  registry,
  projectPath,
  active,
  onFocus,
  onRename,
  onSplit,
  onClose,
  onMinimize,
  onDelegated,
  dispatch,
  mobileFocused,
  canvasMode,
  docked,
}: Props) {
  const { t } = useI18n();
  const { call } = useGateway();
  const { specPath, badge: specBadge, title: specTitle } = usePaneSpec(leaf.id, leaf.specPath);
  const containerRef = useRef<HTMLDivElement>(null);
  const [exited, setExited] = useState(false);
  // The saved folder was gone, so the pane started in the project root (spawnCwd.ts).
  const [cwdFallback, setCwdFallback] = useState<{ missing: string; cwd: string }>();
  const checkCwdFallback = useCallback(
    () => void window.yggdrasil.terminals.cwdFallback(leaf.id).then(setCwdFallback),
    [leaf.id],
  );
  const [taskSent, setTaskSent] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(leaf.title);
  const branch = usePaneBranch(leaf.cwd);
  const [delegateTargetId, setDelegateTargetId] = useState("");
  const [delegateOpen, setDelegateOpen] = useState(false);
  const [delegateDraft, setDelegateDraft] = useState("");
  const [delegateError, setDelegateError] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isClosingExpanded, setIsClosingExpanded] = useState(false);
  // The expanded pane is portaled to <body>, so it would stay on top of whatever tab comes next.
  const activeTab = useActiveTab();
  const activeTabRef = useRef(activeTab);
  useEffect(() => {
    if (activeTabRef.current === activeTab) return;
    activeTabRef.current = activeTab;
    setIsExpanded(false);
    setIsClosingExpanded(false);
  }, [activeTab]);
  const [splitMenu, setSplitMenu] = useState<{ x: number; y: number } | null>(null);
  const [speakMenu, setSpeakMenu] = useState<{ x: number; y: number } | null>(null);
  const [actionsMenu, setActionsMenu] = useState<{ x: number; y: number } | null>(null);
  const [menuMemTip, setMenuMemTip] = useState<{ x: number; y: number } | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const headerWidth = useElementWidth(headerRef);
  // Set once the user edits the draft, so the async sessions.get upgrade
  // (openDelegate below) never clobbers an in-progress hand edit.
  const delegateDraftTouchedRef = useRef(false);

  useXtermPane({ leaf, registry, projectPath, isExpanded, containerRef, checkCwdFallback, setExited, setTaskSent });
  // After useXtermPane: it creates the terminal this reads.
  const dock = useTuiDock(registry, leaf);
  // The mirror inside only follows its bottom while it renders, and it did not while hidden: line it up when shown.
  const dockRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = dockRef.current;
    if (dock.scrolledUp && el) el.scrollTop = el.scrollHeight;
  }, [dock.scrolledUp, dock.height]);

  const restart = () => {
    const entry = registry.get(leaf.id);
    if (!entry) return;
    entry.term.clear();
    entry.exited = false;
    setExited(false);
    markRestarted(leaf.id);
    void window.yggdrasil.terminals
      .create({
      id: leaf.id,
      cwd: leaf.cwd,
      cols: entry.term.cols,
      rows: entry.term.rows,
      command: leaf.command,
      args: leaf.args,
      env: leaf.env,
      yggdrasilAgentId: leaf.yggdrasilAgentId,
      sessionKey: leaf.sessionKey,
      readOnly: leaf.readOnly,
      flowNodeId: leaf.flowNodeId,
      initialPrompt: leaf.initialPrompt,
      initialPromptFlag: leaf.initialPromptFlag,
      claudeUserMcp: leaf.claudeUserMcp,
    })
      .then(checkCwdFallback);
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== leaf.title) onRename(trimmed);
    else setTitleDraft(leaf.title);
  };

  const flowLink = getFlowLink(leaf.id);

  const dictation = useDictation((text) => {
    const entry = registry.get(leaf.id);
    if (!entry) return;
    entry.term.paste(text);
    entry.term.focus();
  });

  const speakLastResponse = useSpeakLastResponse(leaf.id);

  const openDelegate = () => {
    const own = registry.get(leaf.id);
    // Instant fallback so the modal is never empty/stuck — for a yggdrasil
    // pane with a known session, this gets replaced below by the real,
    // untruncated, un-markdown'd last reply as soon as sessions.get answers
    // (screen-scraping app-tui's own rendering can never fully recover
    // that: long replies get viewport-truncated, and assistant text is
    // markdown-rendered — backticks/bold/headings stripped — before it's
    // ever painted to the terminal).
    setDelegateDraft(own ? captureVisibleText(own.term) : "");
    setDelegateTargetId(flowLink?.targets[0]?.leafId ?? "");
    setDelegateError(null);
    delegateDraftTouchedRef.current = false;
    setDelegateOpen(true);

    if (leaf.yggdrasilAgentId && leaf.sessionKey) {
      const sessionKey = leaf.sessionKey;
      void call<{ session: SessionRecord | null }>("sessions.get", { sessionKey })
        .then((res) => {
          if (delegateDraftTouchedRef.current) return;
          const lastAssistant = [...(res.session?.messages ?? [])].reverse().find((m) => m.role === "assistant");
          if (lastAssistant?.content) setDelegateDraft(lastAssistant.content);
        })
        .catch(() => {
          // Keep the screen-scrape draft already showing — never worse than
          // today's behavior.
        });
    }
  };

  // The stored task (leaf.initialPrompt) is never auto-submitted on spawn —
  // instantiating a pane must never trigger work by itself (see
  // main/terminals.ts). This is the explicit human action that actually
  // delivers it: same submit path as write_pane (main/terminalSubmit.ts —
  // waits for the app to be ready, one bracketed paste, Enter once the app
  // has taken it in) so a long prompt never lands cut or half-submitted.
  const sendInitialTask = () => {
    const entry = registry.get(leaf.id);
    if (!leaf.initialPrompt || !entry) return;
    void window.yggdrasil.terminals.submit(leaf.id, leaf.initialPrompt);
    entry.taskSent = true;
    setTaskSent(true);
  };

  const sendDelegate = () => {
    const target = registry.get(delegateTargetId);
    if (!target) {
      setDelegateError(t("term.pane.targetClosed"));
      return;
    }
    void window.yggdrasil.terminals.submit(delegateTargetId, delegateDraft);
    onDelegated?.(delegateTargetId);
    setDelegateOpen(false);
  };

  // Plays the shrink-back-down animation before actually leaving fixed/expanded
  // positioning — the pane stays mounted with the `expanded` class throughout so
  // it keeps its fixed-viewport box while `.closing` runs the reverse keyframe.
  const collapseExpanded = () => setIsClosingExpanded(true);

  // Both this pane's expand overlay below and its DelegateModal use
  // `position: fixed` to cover the real window — but react-flow applies an
  // inline pan/zoom `transform` to its viewport ancestor every frame when
  // this pane is rendered inside a TerminalCanvasView node (canvasMode),
  // and per CSS containment rules a `transform` on an ancestor makes
  // `position: fixed` relative to THAT ancestor instead of the viewport.
  // Portaling to document.body sidesteps that entirely — harmless in grid
  // mode too, since there's no transformed ancestor there to begin with.
  // A narrow pane can't fit six icon buttons next to its title: below this width
  // (wider when text buttons like "Start task" are also showing) they fold into one "…" menu.
  const hasTextActions = Boolean(flowLink && flowLink.targets.length > 0);
  const compactHeader = headerWidth > 0 && headerWidth < (hasTextActions ? 560 : 400);
  const toggleExpanded = () => {
    if (isExpanded) collapseExpanded();
    else setIsExpanded(true);
    onFocus();
  };

  const attention = usePaneAttention(leaf.id);
  const onPaneMouseDown = () => {
    onFocus();
    // Clicking a finished pane counts as having looked at it (also when it was already the active one).
    if (attention?.status === "done") void window.yggdrasil.attention.seen(leaf.id);
  };

  const paneContent = (
    <>
      {isExpanded && (
        <div
          className={`terminal-pane-expand-backdrop${isClosingExpanded ? " closing" : ""}`}
          onClick={collapseExpanded}
        />
      )}
      <div
        className={`terminal-pane${active ? " active" : ""}${isExpanded ? " expanded" : ""}${
          isClosingExpanded ? " closing" : ""
        }${attention?.status === "waiting" ? " attention-waiting" : ""}`}
        onAnimationEnd={(e) => {
          if (e.animationName === "terminal-pane-collapse") {
            setIsExpanded(false);
            setIsClosingExpanded(false);
          }
        }}
        onMouseDown={onPaneMouseDown}
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();

          if (e.dataTransfer.types.includes(FILE_DRAG_MIME)) {
            const raw = e.dataTransfer.getData(FILE_DRAG_MIME);
            if (!raw || !projectPath) return;
            const payload = JSON.parse(raw) as FileDragPayload;
            const absolutePath = `${projectPath}/${payload.relativePath}`;
            registry.get(leaf.id)?.term.paste(shellQuote(absolutePath));
            return;
          }

          // Grid-mode-only: in Canvas mode "moving a pane" already means
          // dragging its node (react-flow's own pointer-based drag, scoped
          // to this same header via dragHandle) — a second, competing
          // native-HTML5-drag protocol on the same element isn't meaningful
          // there, and the header's `draggable` attribute below is already
          // off in that mode so this data never arrives anyway.
          const sourceId = canvasMode ? "" : e.dataTransfer.getData("application/x-yggdrasil-pane");
          if (sourceId && sourceId !== leaf.id) {
            // Don't mutate the pane tree from inside the drop handler itself —
            // SWAP_PANES changes this leaf's position in the JSX tree, which
            // forces React to unmount+remount the very <div draggable> that's
            // still mid native-HTML5-drag at this point (a setTimeout(0) here
            // isn't enough of a delay). Chromium then fails to deliver its
            // drag-teardown IPC (blink.mojom.LocalFrameHost) to the
            // now-destroyed node and kills the renderer — see the white-screen
            // bug this fixed. `dragend` is the one event guaranteed to fire
            // only after the browser has fully finished the drag session, so
            // deferring the dispatch until then is safe.
            const target1 = sourceId;
            const target2 = leaf.id;
            const onDragEnd = () => {
              window.removeEventListener("dragend", onDragEnd);
              dispatch({ type: "SWAP_PANES", id1: target1, id2: target2 });
            };
            window.addEventListener("dragend", onDragEnd);
          }
        }}
      >
        <div
          className="terminal-pane-header"
          ref={headerRef}
          draggable={!canvasMode && !docked}
          onDragStart={(e) => {
            // Drag handle lives on the header, not the whole pane — the pane
            // body wraps xterm.js's live, focused hidden <textarea>,
            // and starting a native HTML5 drag on a container with a
            // focused text input inside it is a known Chromium/Electron
            // crash: it corrupts the renderer's StartDragging IPC
            // (blink.mojom.LocalFrameHost) and kills the render process
            // (white screen). Keeping the draggable subtree free of any
            // interactive/focused control avoids that.
            e.dataTransfer.setData("application/x-yggdrasil-pane", leaf.id);
          }}
        >
          {editingTitle ? (
            <input
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => e.key === "Enter" && commitTitle()}
            />
          ) : (
            (() => {
              const title = (
                <span className="terminal-pane-title" title={leaf.title} onDoubleClick={() => setEditingTitle(true)}>
                  {leaf.title}
                </span>
              );
              // The node's task is the pane's main action: right by the name, whatever the header's width (not in the "…" menu).
              if (!leaf.initialPrompt || taskSent) return title;
              return (
                <div className="terminal-pane-title-group">
                  {title}
                  <button type="button" className="send-task-btn" title={leaf.initialPrompt} onClick={sendInitialTask}>
                    {t("term.pane.startTask")} <PlayIcon className="hero-icon" />
                  </button>
                </div>
              );
            })()
          )}
          <AttentionBadge paneId={leaf.id} />
          <QueueChip paneId={leaf.id} />
          {branch && <PaneBranchChip branch={branch} />}
          {specPath && specBadge && (
            <PaneDocChip
              specPath={specPath}
              badge={specBadge}
              title={specTitle}
              onOpen={() => {
                requestOpenDocument(specPath);
                requestTab("documents");
              }}
            />
          )}
          {compactHeader ? (
            <div className="terminal-pane-actions">
              <IconButton
                label={t("term.pane.actions")}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setActionsMenu({ x: rect.right - 200, y: rect.bottom + 4 });
                }}
              >
                <EllipsisHorizontalIcon className="hero-icon" />
              </IconButton>
            </div>
          ) : (
          <PaneHeaderActions
            leaf={leaf}
            flowLink={flowLink}
            dictation={dictation}
            speakLastResponse={speakLastResponse}
            exited={exited}
            isExpanded={isExpanded}
            docked={docked}
            openDelegate={openDelegate}
            setSplitMenu={setSplitMenu}
            setIsExpanded={setIsExpanded}
            onMinimize={onMinimize}
            onClose={onClose}
            toggleExpanded={toggleExpanded}
            setSpeakMenu={setSpeakMenu}
          />
          )}
        </div>
        <div className="terminal-pane-body-wrapper">
          <div className={`terminal-pane-body${exited ? " terminal-pane-exited" : ""}`} ref={containerRef}>
            {leaf.yggdrasilAgentId && (
              // Mounted only while scrolled back: a mirror created inside a hidden box paints blank.
              dock.scrolledUp && (
                <div className="terminal-tui-dock" ref={dockRef} style={{ height: dock.height }}>
                  <TerminalMirror id={leaf.id} pinBottom />
                </div>
              )
            )}
          </div>
          <PaneStatusBars
            cwdFallback={cwdFallback}
            onDismissCwdFallback={() => setCwdFallback(undefined)}
            dictation={dictation}
            speakLastResponse={speakLastResponse}
            mobileFocused={mobileFocused}
          />
        </div>
        {exited && (
          <button type="button" className="terminal-pane-restart" onClick={restart}>
            {t("term.pane.restart")}
          </button>
        )}
      </div>
    </>
  );

  return (
    <>
      {isExpanded ? createPortal(paneContent, document.body) : paneContent}
      {actionsMenu && menuMemTip && <PaneMemoryTooltip paneId={leaf.id} pos={menuMemTip} />}
      {actionsMenu && (
        <PaneActionsMenu
          leaf={leaf}
          flowLink={flowLink}
          dictation={dictation}
          speakLastResponse={speakLastResponse}
          exited={exited}
          isExpanded={isExpanded}
          docked={docked}
          openDelegate={openDelegate}
          setSplitMenu={setSplitMenu}
          setIsExpanded={setIsExpanded}
          onMinimize={onMinimize}
          onClose={onClose}
          toggleExpanded={toggleExpanded}
          setSpeakMenu={setSpeakMenu}
          at={actionsMenu}
          closeMenu={() => setActionsMenu(null)}
          onDismiss={() => {
            setMenuMemTip(null);
            setActionsMenu(null);
          }}
          setMemTip={setMenuMemTip}
        />
      )}
      {splitMenu &&
        createPortal(
          <SplitMenu
            x={splitMenu.x}
            y={splitMenu.y}
            onClose={() => setSplitMenu(null)}
            onPick={(direction) => {
              setIsExpanded(false);
              onSplit(direction);
            }}
          />,
          document.body,
        )}
      {speakMenu &&
        createPortal(
          <SpeakModeMenu
            x={speakMenu.x}
            y={speakMenu.y}
            onClose={() => setSpeakMenu(null)}
            onPick={(mode) => void speakLastResponse.speak(mode)}
          />,
          document.body,
        )}
      {delegateOpen && flowLink && (
        <DelegateModal
          title={leaf.title}
          targets={flowLink.targets}
          targetId={delegateTargetId}
          onTarget={setDelegateTargetId}
          draft={delegateDraft}
          onDraft={(text) => {
            delegateDraftTouchedRef.current = true;
            setDelegateDraft(text);
          }}
          error={delegateError}
          onSend={sendDelegate}
          onClose={() => setDelegateOpen(false)}
        />
      )}
    </>
  );
}
