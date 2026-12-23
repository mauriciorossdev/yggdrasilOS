import { useEffect, useRef, type RefObject } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { openTerminalUrl, terminalLinkHandler } from "./terminalLinks.js";
import { getThemeColors, onThemeApplied, terminalColors, terminalContrast } from "@yggdrasil/ui-kit";
import { t as tStandalone } from "../i18n/index.js";
import type { LeafPane } from "./paneTree.js";
import { attachCopyOnSelect, copiedNotice } from "./copyOnSelect.js";
import { PathLinkProvider } from "./pathLinkProvider.js";
import { openTerminalPath, resolveTerminalPathCached } from "./terminalPaths.js";
import type { TerminalRegistry } from "./terminalRegistry.js";

type Params = {
  leaf: LeafPane;
  registry: TerminalRegistry;
  projectPath: string | null;
  /** Toggling it moves the pane between the grid and a document.body portal, so the terminal is re-attached. */
  isExpanded: boolean;
  containerRef: RefObject<HTMLDivElement | null>;
  checkCwdFallback: () => void;
  setExited: (exited: boolean) => void;
  setTaskSent: (sent: boolean) => void;
};

/** Creates the pane's xterm and pty on first mount and attaches that same terminal to whatever container is current. */
export function useXtermPane(params: Params): void {
  const { leaf, registry, projectPath, isExpanded, containerRef, checkCwdFallback, setExited, setTaskSent } = params;
  const { call } = useGateway();
  // The copy handler is wired once, when the terminal opens; it reads the current call from here.
  const callRef = useRef(call);
  callRef.current = call;
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;

    let entry = registry.get(leaf.id);
    if (!entry) {
      const term = new Terminal({
        linkHandler: terminalLinkHandler,
        fontFamily: 'ui-monospace, "SF Mono", Consolas, monospace',
        fontSize: 13,
        theme: terminalColors(getThemeColors()),
        minimumContrastRatio: terminalContrast(getThemeColors()),
        // Without this, ConPTY's line-wrap padding makes xterm.js misplace or
        // drop characters (spaces included) when a redrawing TUI like the
        // `claude` CLI repaints a line — see preload's windowsBuildNumber.
        windowsPty:
          window.yggdrasil.platform === "win32"
            ? { backend: "conpty", buildNumber: window.yggdrasil.windowsBuildNumber ?? 0 }
            : undefined,
      });
      const fitAddon = new FitAddon();
      term.loadAddon(fitAddon);

      // URLs open in the OS browser; file/folder paths go through
      // openTerminalPath (terminalPaths.ts). Default WebLinksAddon behavior (`window.open()`
      // with no args, then set `.location.href`) opens "about:blank" in the OS
      // browser under Electron's own setWindowOpenHandler instead of the real
      // URL — passing the uri to `window.open` directly up front sidesteps that.
      term.loadAddon(new WebLinksAddon((_event, uri) => openTerminalUrl(uri)));
      // Relative paths resolve against the folder the pane started in (a
      // worktree pane's own checkout), then the project root; a later `cd`
      // inside the pane isn't tracked.
      const paneCwd = leaf.cwd ?? projectPath;
      term.registerLinkProvider(
        new PathLinkProvider(term, (path) => resolveTerminalPathCached(path, paneCwd), openTerminalPath),
      );

      entry = { term, fitAddon, opened: false, exited: false, exitCode: null, taskSent: false };
      // Re-tone live when the user changes the theme (the terminal cannot read CSS variables).
      entry.unsubTheme = onThemeApplied((core) => {
        term.options.theme = terminalColors(core);
        term.options.minimumContrastRatio = terminalContrast(core);
      });
      registry.set(leaf.id, entry);

      const spawn = () =>
        void window.yggdrasil.terminals
          .create({
          id: leaf.id,
          cwd: leaf.cwd,
          cols: 80,
          rows: 24,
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

      if (leaf.attach) {
        // A create_pane MCP call already spawned this pty in the main
        // process — attach to it instead of respawning (which would kill
        // whatever the agent has running). The only exception is a restored
        // leaf whose pty didn't survive an app restart: terminals.read
        // resolves undefined for an unknown id, same fallback as a plain pane.
        void window.yggdrasil.terminals.read(leaf.id).then((backlog) => {
          if (cancelled) return;
          if (backlog === undefined) spawn();
          else {
            if (backlog) term.write(backlog);
            checkCwdFallback();
          }
        });
      } else {
        spawn();
      }

      term.onData((data) => void window.yggdrasil.terminals.write(leaf.id, data));

      entry.unsubData = window.yggdrasil.terminals.onData((id, chunk) => {
        if (id === leaf.id) term.write(chunk);
      });
      entry.unsubExit = window.yggdrasil.terminals.onExit((id, exitCode) => {
        if (id !== leaf.id) return;
        const e = registry.get(leaf.id);
        if (!e) return;
        e.exited = true;
        e.exitCode = exitCode;
        const exitedText =
          exitCode != null ? tStandalone("term.pane.processExitedCode", { code: exitCode }) : tStandalone("term.pane.processExited");
        term.write(`\r\n\x1b[90m${exitedText}\x1b[0m\r\n`);
        e.onExitedChange?.();
      });
    }

    // Re-parent the persistent xterm DOM into *this* mount's container — a
    // split/close elsewhere in the pane tree changes this leaf's own
    // position in the JSX tree (see TerminalContainer's module comment),
    // which forces React to unmount+remount whatever renders here even
    // though the leaf itself never went away. `term`/the live pty survive
    // in `registry`, keyed by leaf.id, untouched by that churn — only the
    // DOM attachment point moves.
    if (!entry.opened) {
      entry.term.open(container);
      entry.opened = true;
      // The Yggdrasil TUI doesn't copy by itself: selecting text in its pane puts it on the clipboard, as other TUIs do.
      // Plain shells and claude panes keep the usual select-then-copy.
      // The TUI, which cannot see the mouse, is told through the gateway so its event bar can say how much was copied.
      if (leaf.yggdrasilAgentId) {
        attachCopyOnSelect(entry.term, async (text) => {
          await navigator.clipboard.writeText(text);
          if (leaf.sessionKey) {
            void callRef.current("tui.notice", { sessionKey: leaf.sessionKey, text: copiedNotice(text) }).catch(() => {});
          }
        });
      }
    } else {
      container.appendChild(entry.term.element!);
    }
    entry.fitAddon.fit();
    setExited(entry.exited);
    setTaskSent(entry.taskSent);
    entry.onExitedChange = () => setExited(entry!.exited);

    const resizeObserver = new ResizeObserver(() => {
      entry!.fitAddon.fit();
      void window.yggdrasil.terminals.resize(leaf.id, entry!.term.cols, entry!.term.rows);
    });
    resizeObserver.observe(container);

    return () => {
      cancelled = true;
      resizeObserver.disconnect();
      entry!.onExitedChange = undefined;
      // Deliberately no term.dispose()/terminals.dispose() here — this
      // cleanup fires on every remount the tree causes, not just a real
      // close. Actual teardown happens in TerminalContainer's prune effect,
      // once the leaf is genuinely gone from the pane tree.
    };
    // isExpanded is a dep too: toggling it swaps this whole pane between
    // rendering inline and rendering through a document.body portal (see
    // TerminalPane's return statement) — a different container DOM node either
    // way, same "leaf moved position in the tree" case this effect already
    // exists to handle, so re-running it re-parents entry.term.element into
    // whichever container is current instead of leaving it attached to a
    // now-detached one.
  }, [leaf.id, registry, isExpanded]);
}
