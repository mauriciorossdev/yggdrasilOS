// /panes/* and POST /attention: this project's terminal panes.

import type { CreatedWorktree } from "@yggdrasil/git-worktrees";
import type { BrowserWindow } from "electron";
import { type AttentionEvent, parseAttentionEvent } from "../attention.js";
import { transcriptPathFromHook } from "../claudeTranscript.js";
import type { CreatePaneSpec, PaneSummary } from "../paneControlServer.js";
import type { QueueSource } from "../paneQueue.js";
import type { SubmitResult, SubmitWhen } from "../paneQueueHost.js";
import { composeSpecMessage, resolveSpecFile, SpecPathError } from "../paneSpec.js";
import {
  expandTerminalForMobile,
  listTerminals,
  readTerminalOutput,
  readTerminalOutputAtWidth,
  readTranscript,
  restoreTerminalNativeSize,
  setTranscriptPath,
  terminalExists,
} from "../terminals.js";
import { parseWorktreeOption } from "../worktreeOption.js";
import { readJsonBody, type RouteRequest, sendJson, WorktreeError } from "./http.js";

// Comfortable-but-not-huge default width when a mobile client expands a
// pane without specifying its own cols/rows.
const MOBILE_EXPAND_COLS = 90;
const MOBILE_EXPAND_ROWS = 40;

/** Backs POST /attention (attentionBridge.ts, run by a claude pane's hooks): this project's AttentionTracker, see main/index.ts. */
export type AttentionSink = (paneId: string, event: AttentionEvent) => void;

export type PaneRoutesContext = {
  projectId: string;
  projectPath: string;
  getWindow: () => BrowserWindow | undefined;
  attention: AttentionSink | undefined;
  doListPanes: () => Promise<{ panes: PaneSummary[] }>;
  doCreatePane: (spec: CreatePaneSpec) => Promise<{ id: string; worktree?: CreatedWorktree }>;
  doWritePane: (
    id: string,
    text: string,
    pressEnter: boolean,
    sourcePaneId?: string,
    meta?: { source?: QueueSource; when?: SubmitWhen },
  ) => Promise<SubmitResult>;
};

/** Views a gateway client may switch the window to (renderer/src/ui/mainTabsStore.ts). */
const SHOWABLE_VIEWS = new Set([
  "chat",
  "terminal",
  "documents",
  "browser",
  "dashboard",
  "agentFlow",
  "worktrees",
  "workflows",
  "studio",
  "repository",
  "files",
]);

function bringToFront(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** True when the request was one of these routes and has been answered. */
export async function handlePaneRoutes(ctx: PaneRoutesContext, { req, res, url, parts }: RouteRequest): Promise<boolean> {
  const { projectId, projectPath, getWindow, attention, doListPanes, doCreatePane, doWritePane } = ctx;

  if (req.method === "GET" && parts.length === 1 && parts[0] === "panes") {
    sendJson(res, 200, await doListPanes());
    return true;
  }

  if (req.method === "POST" && parts.length === 1 && parts[0] === "panes") {
    const body = await readJsonBody(req);
    let result: { id: string; worktree?: CreatedWorktree };
    try {
      result = await doCreatePane({
        cwd: typeof body.cwd === "string" ? body.cwd : undefined,
        title: typeof body.title === "string" ? body.title : undefined,
        command: typeof body.command === "string" ? body.command : undefined,
        args: Array.isArray(body.args) ? body.args.map(String) : undefined,
        purpose: typeof body.purpose === "string" ? body.purpose : undefined,
        specPath: typeof body.specPath === "string" ? body.specPath : undefined,
        sourcePaneId: typeof body.sourcePaneId === "string" ? body.sourcePaneId : undefined,
        worktree: parseWorktreeOption(body.worktree),
      });
    } catch (err) {
      if (!(err instanceof SpecPathError) && !(err instanceof WorktreeError)) throw err;
      sendJson(res, 400, { error: err.message });
      return true;
    }
    sendJson(res, 200, result);
    return true;
  }

  if (req.method === "POST" && parts.length === 3 && parts[0] === "panes" && parts[2] === "show") {
    // Asks the renderer to draw (or un-minimize and focus) a pane that is
    // alive here but may not be on screen, e.g. after a window reload.
    const id = parts[1]!;
    if (!terminalExists(id)) {
      sendJson(res, 404, { error: "unknown pane id" });
      return true;
    }
    const listed = (await doListPanes()).panes.find((p) => p.id === id);
    // Only a person's request raises the window; an agent's show_pane sends no body.
    const body = await readJsonBody(req);
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      if (body.focusWindow === true) bringToFront(win);
      win.webContents.send("pane:show", {
        id,
        title: listed?.title ?? id,
        cwd: listed?.cwd ?? projectPath,
        command: listed?.command,
      });
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === "POST" && parts.length === 1 && parts[0] === "view") {
    const { view } = await readJsonBody(req);
    if (typeof view !== "string" || !SHOWABLE_VIEWS.has(view)) {
      sendJson(res, 400, { error: "unknown view" });
      return true;
    }
    const win = getWindow();
    if (!win || win.isDestroyed()) {
      sendJson(res, 404, { error: "no window for this project" });
      return true;
    }
    bringToFront(win);
    win.webContents.send("view:show", view);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === "POST" && parts.length === 3 && parts[0] === "panes" && parts[2] === "write") {
    const id = parts[1]!;
    const body = await readJsonBody(req);
    let text = typeof body.text === "string" ? body.text : "";
    let specRelativePath: string | null = null;
    const pressEnter = body.pressEnter !== false;
    const sourcePaneId = typeof body.sourcePaneId === "string" ? body.sourcePaneId : undefined;
    const when = body.when === "now" ? "now" : "auto";
    // The gateway's terminals.write (phone, web console) says so; anything else without a source pane is the app.
    const source: QueueSource | undefined = body.source === "remote" ? { kind: "remote" } : undefined;
    // specPath: hand the worker a feature doc by reference. Validated
    // before anything is written so a bad path never reaches the pty (and
    // isn't mistaken for the 404 below).
    if (typeof body.specPath === "string" && body.specPath.trim()) {
      try {
        const { absolutePath, projectRelativePath } = await resolveSpecFile(projectPath, body.specPath);
        text = composeSpecMessage(absolutePath, text);
        specRelativePath = projectRelativePath;
      } catch (err) {
        if (!(err instanceof SpecPathError)) throw err;
        sendJson(res, 400, { error: err.message });
        return true;
      }
    } else if (typeof body.text !== "string") {
      sendJson(res, 400, { error: "write_pane needs `text` or `specPath`" });
      return true;
    }
    let result: SubmitResult;
    try {
      result = await doWritePane(id, text, pressEnter, sourcePaneId, { source, when });
    } catch (err) {
      sendJson(res, 404, { error: err instanceof Error ? err.message : "unknown pane id" });
      return true;
    }
    // Tell the renderer which feature doc this pane now works from, so its
    // header can show the doc's status (see terminal/usePaneSpec.ts).
    if (specRelativePath) {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send("pane:spec", { paneId: id, specPath: specRelativePath });
    }
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  if (req.method === "POST" && parts.length === 1 && parts[0] === "attention") {
    // Posted by attentionBridge.ts from a claude pane's hooks. The pane id
    // comes from the pane's own env (YGG_PANE_ID); only this project's
    // live panes are accepted.
    const body = await readJsonBody(req);
    const paneId = typeof body.paneId === "string" ? body.paneId : "";
    // "session" only says where the transcript is; it isn't an attention state.
    const event = body.event === "session" ? null : parseAttentionEvent(body);
    if (!event && body.event !== "session") {
      sendJson(res, 400, { error: "unknown attention event" });
      return true;
    }
    if (!listTerminals().some((t) => t.id === paneId && t.projectId === projectId)) {
      sendJson(res, 404, { error: "no such pane in this project" });
      return true;
    }
    const transcript = transcriptPathFromHook(body.transcriptPath);
    if (transcript) setTranscriptPath(paneId, transcript);
    if (event) attention?.(paneId, event);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === "GET" && parts.length === 3 && parts[0] === "panes" && parts[2] === "read") {
    const id = parts[1]!;
    if (!terminalExists(id)) {
      sendJson(res, 404, { error: "unknown pane id" });
      return true;
    }
    const maxChars = Number(url.searchParams.get("maxChars") ?? "4000") || 4000;
    // Optional — a mobile client asks for its own narrower width so long
    // lines reflow to its screen instead of whatever the desktop pane's
    // actual pty columns happen to be right now (see terminals.ts's
    // mobileTerm/readTerminalOutputAtWidth — never touches the real pty).
    const colsParam = url.searchParams.get("cols");
    const cols = colsParam ? Number(colsParam) : undefined;
    const text =
      cols && Number.isFinite(cols) && cols > 0
        ? readTerminalOutputAtWidth(id, cols, maxChars)
        : readTerminalOutput(id, maxChars);
    sendJson(res, 200, { text: text ?? "" });
    return true;
  }

  if (req.method === "GET" && parts.length === 3 && parts[0] === "panes" && parts[2] === "transcript") {
    const id = parts[1]!;
    if (!terminalExists(id)) {
      sendJson(res, 404, { error: "unknown pane id" });
      return true;
    }
    const { available, messages } = await readTranscript(id);
    sendJson(res, 200, { available, messages });
    return true;
  }

  if (req.method === "POST" && parts.length === 3 && parts[0] === "panes" && parts[2] === "expand") {
    const id = parts[1]!;
    if (!terminalExists(id)) {
      sendJson(res, 404, { error: "unknown pane id" });
      return true;
    }
    const body = await readJsonBody(req);
    const cols = Number(body.cols ?? MOBILE_EXPAND_COLS) || MOBILE_EXPAND_COLS;
    const rows = Number(body.rows ?? MOBILE_EXPAND_ROWS) || MOBILE_EXPAND_ROWS;
    const becameFocused = expandTerminalForMobile(id, cols, rows);
    if (becameFocused) {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send("pane:mobileFocus", { id, active: true });
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === "POST" && parts.length === 3 && parts[0] === "panes" && parts[2] === "restore") {
    const id = parts[1]!;
    if (!terminalExists(id)) {
      sendJson(res, 404, { error: "unknown pane id" });
      return true;
    }
    const becameIdle = restoreTerminalNativeSize(id);
    if (becameIdle) {
      const win = getWindow();
      if (win && !win.isDestroyed()) win.webContents.send("pane:mobileFocus", { id, active: false });
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  return false;
}
