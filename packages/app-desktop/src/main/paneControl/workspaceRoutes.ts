// /workspace/*: agent access to the panes of other linked projects.

import type { PaneSummary, WorkspaceBridge } from "../paneControlServer.js";
import { WorkspaceError } from "../workspace.js";
import { readJsonBody, type RouteRequest, sendJson } from "./http.js";

export type WorkspaceRoutesContext = {
  workspace: WorkspaceBridge | undefined;
  doListPanes: () => Promise<{ panes: PaneSummary[] }>;
};

/** True when the request was one of these routes and has been answered. */
export async function handleWorkspaceRoutes(ctx: WorkspaceRoutesContext, { req, res, url, parts }: RouteRequest): Promise<boolean> {
  const { workspace, doListPanes } = ctx;

  if (parts[0] === "workspace") {
    if (!workspace) {
      sendJson(res, 501, { error: "workspace not available" });
      return true;
    }
    try {
      if (req.method === "GET" && parts[1] === "projects") {
        sendJson(res, 200, { projects: await workspace.projects() });
        return true;
      }
      if (req.method === "GET" && parts[1] === "panes") {
        sendJson(res, 200, { panes: await workspace.panes(url.searchParams.get("project") ?? "") });
        return true;
      }
      if (req.method === "GET" && parts[1] === "read") {
        const maxChars = Number(url.searchParams.get("maxChars"));
        const text = await workspace.read(
          url.searchParams.get("project") ?? "",
          url.searchParams.get("pane") ?? "",
          Number.isFinite(maxChars) && maxChars > 0 ? maxChars : undefined,
        );
        sendJson(res, 200, { text });
        return true;
      }
      if (req.method === "POST" && parts[1] === "write") {
        const body = await readJsonBody(req);
        const sourcePaneId = typeof body.sourcePaneId === "string" ? body.sourcePaneId : undefined;
        const fromPaneTitle = sourcePaneId
          ? (await doListPanes()).panes.find((p) => p.id === sourcePaneId)?.title
          : undefined;
        await workspace.write(
          typeof body.project === "string" ? body.project : "",
          typeof body.pane === "string" ? body.pane : "",
          typeof body.text === "string" ? body.text : "",
          fromPaneTitle,
        );
        sendJson(res, 200, { ok: true });
        return true;
      }
    } catch (err) {
      if (err instanceof WorkspaceError) {
        sendJson(res, err.status, { error: err.message });
        return true;
      }
      throw err;
    }
  }

  return false;
}
