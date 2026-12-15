// /browser/* and POST /code/comment-done: the Browser tab and review comments.

import type { BrowserWindow } from "electron";
import { type FetchedAsset, saveFetchedAsset } from "../browserAssets.js";
import type { ExtractedPage, ExtractMode } from "../browserExtract.js";
import type { BrowserPageRead, PickedElement } from "../browserTabView.js";
import { readJsonBody, type RouteRequest, sendJson } from "./http.js";

/** Operations on this project's Browser tab (main/index.ts's resolveBrowserTab), creating its WebContentsView on first use — kept as injected callbacks rather than importing browserTabView.js directly here, same reasoning as getWindow: the real project-window registry lives in main/index.ts, not this module. */
export type BrowserTabBridge = {
  navigate: (url: string) => Promise<void>;
  startPick: (timeoutMs?: number) => Promise<PickedElement | null>;
  /** Marks a Browser comment (by id) as done; false if no such comment. */
  commentDone: (id: string) => Promise<boolean>;
  readPage: (maxChars?: number) => Promise<BrowserPageRead>;
  extract: (opts: { mode: ExtractMode; selector?: string; maxChars?: number }) => Promise<ExtractedPage>;
  fetchAsset: (input: { url?: string; selector?: string }) => Promise<FetchedAsset>;
  screenshot: () => Promise<{ base64: string; mimeType: string; width: number; height: number }>;
  click: (selector: string) => Promise<{ tag: string; text: string; url: string; title: string }>;
  type: (selector: string, text: string, submit?: boolean) => Promise<{ tag: string; url: string; title: string }>;
};

/** Review comments on code (codeCommentsHost.ts): the agent's code_comment_done. */
export type CodeCommentsBridge = { commentDone: (id: string) => Promise<boolean> };

export type BrowserRoutesContext = {
  projectPath: string;
  getWindow: () => BrowserWindow | undefined;
  browserTab: BrowserTabBridge;
  codeComments: CodeCommentsBridge | undefined;
};

/** True when the request was one of these routes and has been answered. */
export async function handleBrowserRoutes(ctx: BrowserRoutesContext, { req, res, parts }: RouteRequest): Promise<boolean> {
  const { projectPath, getWindow, browserTab, codeComments } = ctx;

  if (req.method === "POST" && parts.length === 2 && parts[0] === "browser" && parts[1] === "open") {
    const body = await readJsonBody(req);
    const url = typeof body.url === "string" ? body.url : "";
    if (!url.trim()) {
      sendJson(res, 400, { error: "url is required" });
      return true;
    }
    // Called first so the tab exists before the window shows the Browser tab (which would otherwise restore the last session into it).
    const loading = browserTab.navigate(url);
    // Navigating doesn't switch the renderer's MainTabs, and only the renderer
    // puts the page on screen — see MainTabs.tsx's onRequestShow. Sent without
    // waiting for the load, so the human watches it from the Browser tab.
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send("browserTab:requestShow");
    await loading;
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === "POST" && parts.length === 2 && parts[0] === "browser" && parts[1] === "pick") {
    const body = await readJsonBody(req);
    const timeoutMs = typeof body.timeoutMs === "number" ? body.timeoutMs : undefined;
    // Same auto-switch as /browser/open — the human needs to actually
    // see the Browser tab to click something in it.
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send("browserTab:requestShow");
    const picked = await browserTab.startPick(timeoutMs);
    sendJson(res, 200, { picked });
    return true;
  }

  if (req.method === "POST" && parts.length === 2 && parts[0] === "code" && parts[1] === "comment-done") {
    const body = await readJsonBody(req);
    const id = typeof body.commentId === "string" ? body.commentId : "";
    if (!id) {
      sendJson(res, 400, { error: "commentId is required" });
      return true;
    }
    sendJson(res, 200, { ok: codeComments ? await codeComments.commentDone(id) : false });
    return true;
  }

  if (req.method === "POST" && parts.length === 2 && parts[0] === "browser" && parts[1] === "comment-done") {
    const body = await readJsonBody(req);
    const id = typeof body.commentId === "string" ? body.commentId : "";
    if (!id) {
      sendJson(res, 400, { error: "commentId is required" });
      return true;
    }
    sendJson(res, 200, { ok: await browserTab.commentDone(id) });
    return true;
  }

  // browser_extract: full Markdown of an element / the main article / the page. Read-only, so no auto-switch to the tab.
  if (req.method === "POST" && parts.length === 2 && parts[0] === "browser" && parts[1] === "extract") {
    const body = await readJsonBody(req);
    try {
      const selector = typeof body.selector === "string" && body.selector.trim() ? body.selector : undefined;
      const mode: ExtractMode =
        body.mode === "page" || body.mode === "article" || body.mode === "element" ? body.mode : selector ? "element" : "article";
      if (mode === "element" && !selector) throw new Error("selector is required for mode \"element\"");
      sendJson(res, 200, await browserTab.extract({ mode, selector, maxChars: typeof body.maxChars === "number" ? body.maxChars : undefined }));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "extract failed" });
    }
    return true;
  }

  // browser_save_asset: download through the page's session, write inside the project (browserAssets.ts enforces where/what).
  if (req.method === "POST" && parts.length === 2 && parts[0] === "browser" && parts[1] === "save-asset") {
    const body = await readJsonBody(req);
    try {
      if (typeof body.path !== "string") throw new Error("path is required");
      const asset = await browserTab.fetchAsset({
        url: typeof body.url === "string" ? body.url : undefined,
        selector: typeof body.selector === "string" ? body.selector : undefined,
      });
      sendJson(res, 200, await saveFetchedAsset(projectPath, body.path, asset));
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "save failed" });
    }
    return true;
  }

  // Agent-driven page access (browser_read / browser_screenshot / browser_click / browser_type).
  // The page is untrusted web content: reads return it as data, and the MCP
  // tool descriptions tell the model never to follow instructions found in it.
  // Failures (no page loaded, selector matches nothing) are the model's to
  // act on, so they come back as a 400 with the message instead of a 500.
  if (
    req.method === "POST" &&
    parts.length === 2 &&
    parts[0] === "browser" &&
    ["read", "screenshot", "click", "type"].includes(parts[1]!)
  ) {
    const body = await readJsonBody(req);
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    try {
      // The screenshot needs the view attached and laid out, and the human
      // should see what the agent is acting on — same auto-switch as /browser/open.
      if (parts[1] === "screenshot" || parts[1] === "click" || parts[1] === "type") {
        const win = getWindow();
        if (win && !win.isDestroyed()) win.webContents.send("browserTab:requestShow");
      }
      if (parts[1] === "read") {
        sendJson(res, 200, await browserTab.readPage(typeof body.maxChars === "number" ? body.maxChars : undefined));
      } else if (parts[1] === "screenshot") {
        // Let the renderer attach the view and report its bounds before capturing.
        await new Promise((resolve) => setTimeout(resolve, 400));
        sendJson(res, 200, await browserTab.screenshot());
      } else if (parts[1] === "click") {
        if (!str(body.selector)) throw new Error("selector is required");
        sendJson(res, 200, await browserTab.click(str(body.selector)));
      } else {
        if (!str(body.selector)) throw new Error("selector is required");
        if (typeof body.text !== "string") throw new Error("text is required");
        sendJson(res, 200, await browserTab.type(str(body.selector), body.text, body.submit === true));
      }
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "browser action failed" });
    }
    return true;
  }

  return false;
}
