// /desktop/*: what the gateway's desktop tools need from Electron's main process.

import { getDesktopAutomationAdapter, type PermissionKind, PermissionRequiredError } from "../automation/index.js";
import { readJsonBody, type RouteRequest, sendJson } from "./http.js";

/** True when the request was one of these routes and has been answered. */
export async function handleDesktopRoutes({ req, res, parts }: RouteRequest): Promise<boolean> {
  // /desktop/* — the tool-desktop package's tools (running in the
  // gateway subprocess, plain Node, no Electron access) call these to
  // reach systemPreferences/desktopCapturer/Notification, which only
  // exist here in Electron's main process. Same loopback+bearer-token
  // transport as everything else on this server — see
  // notes/automation/workflows-design.md §2/§7.3.
  if (req.method === "GET" && parts.length === 2 && parts[0] === "desktop" && parts[1] === "permissions") {
    sendJson(res, 200, await getDesktopAutomationAdapter().getPermissions());
    return true;
  }

  if (req.method === "POST" && parts.length === 3 && parts[0] === "desktop" && parts[1] === "permissions" && parts[2] === "request") {
    const body = await readJsonBody(req);
    const kind: PermissionKind = body.kind === "accessibility" ? "accessibility" : "screen";
    await getDesktopAutomationAdapter().requestPermission(kind);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === "GET" && parts.length === 2 && parts[0] === "desktop" && parts[1] === "frontmost") {
    const app = await getDesktopAutomationAdapter().getFrontmostApp();
    sendJson(res, 200, { app });
    return true;
  }

  if (req.method === "POST" && parts.length === 2 && parts[0] === "desktop" && parts[1] === "open-app") {
    const body = await readJsonBody(req);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) {
      sendJson(res, 400, { error: "name is required" });
      return true;
    }
    const waitFrontMs = typeof body.waitFrontMs === "number" ? body.waitFrontMs : undefined;
    const result = await getDesktopAutomationAdapter().openApp(name, waitFrontMs);
    sendJson(res, 200, result);
    return true;
  }

  if (req.method === "POST" && parts.length === 2 && parts[0] === "desktop" && parts[1] === "notify") {
    const body = await readJsonBody(req);
    const title = typeof body.title === "string" ? body.title : "";
    const notifyBody = typeof body.body === "string" ? body.body : "";
    if (!title) {
      sendJson(res, 400, { error: "title is required" });
      return true;
    }
    await getDesktopAutomationAdapter().notify({ title, body: notifyBody });
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === "POST" && parts.length === 2 && parts[0] === "desktop" && parts[1] === "screenshot") {
    const body = await readJsonBody(req);
    const mode = body.mode === "window" ? "window" : "screen";
    const app = typeof body.app === "string" ? body.app : undefined;
    try {
      const adapter = getDesktopAutomationAdapter();
      // Open+focus the target app *inside* this single approval-gated
      // call, rather than making the model call desktop_open_app (safe,
      // unprompted) first and desktop_screenshot (moderate, prompted)
      // second — that two-call shape is what let the approval dialog's
      // own click steal focus back to Yggdrasil in between and (before
      // the pickCaptureSource fix) silently capture the wrong window.
      // One approval now covers "open + capture" as a single action, as
      // the user asked.
      let openResult: Awaited<ReturnType<typeof adapter.openApp>> | undefined;
      if (mode === "window" && app) {
        openResult = await adapter.openApp(app);
        // becameFrontmost (lsappinfo) can go true a beat before the app
        // has actually finished laying out/painting its window — capturing
        // immediately risked grabbing it mid-render, and may also be why
        // desktopCapturer's window list hadn't picked up its window yet
        // (the Figma case found live). A short settle delay costs nothing
        // a human would notice but gives the window time to exist for real.
        await new Promise((resolve) => setTimeout(resolve, 500));
      }

      try {
        const result = await adapter.screenshot({ mode, app });
        sendJson(res, 200, result);
      } catch (err) {
        // window-name matching (pickCaptureSource) is a best-effort text
        // match against desktopCapturer's window titles — unreliable for
        // some apps (found live: Figma's window title didn't contain
        // "Figma" at all, even though it really was frontmost).
        // openResult.becameFrontmost above is a completely independent
        // signal (lsappinfo, not desktopCapturer's window list) — when
        // THAT confirms the requested app truly is frontmost, a
        // whole-screen capture still honestly shows its real content,
        // which is a better answer than failing outright.
        const isWindowNotFound = err instanceof Error && err.message.startsWith("window_not_found");
        if (isWindowNotFound && openResult?.becameFrontmost) {
          const fallback = await adapter.screenshot({ mode: "screen" });
          sendJson(res, 200, {
            ...fallback,
            windowMatchFailed: true,
            note: `No open window titled like "${app}" was found, but it is the frontmost app — this is a full-screen capture instead of just its window.`,
          });
          return true;
        }
        throw err;
      }
    } catch (err) {
      // Never falls through to a generic 500 that hides *why* — a
      // missing Screen Recording grant is the one failure this route
      // has to surface unambiguously (workflows-design.md §1's spike:
      // an unchecked capture returns the wallpaper as a silent
      // "success", which this permission gate exists specifically to
      // prevent turning into a tool_desktop_screenshot false positive).
      if (err instanceof PermissionRequiredError) {
        sendJson(res, 403, { error: "permission_required", message: `${err.kind} permission is required` });
        return true;
      }
      throw err;
    }
    return true;
  }

  return false;
}
