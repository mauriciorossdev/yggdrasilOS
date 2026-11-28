// /plugins/* (the plugins MCP shim's transport) and POST /editors/call.

import type { PluginRecord, PluginScope, PluginView, ScaffoldPluginSpec } from "../plugins.js";
import { readJsonBody, type RouteRequest, sendJson } from "./http.js";

/** Backs the /plugins/* routes (the plugins MCP shim's transport) — injected the same way as BrowserTabBridge, since the real plugin registry (plugins.ts) and project-window map live in main/index.ts, not this module. */
export type PluginsBridge = {
  list: () => Promise<PluginRecord[]>;
  scaffold: (spec: ScaffoldPluginSpec) => Promise<PluginRecord>;
  /** Pushes plugins:changed to notify the UI immediately, ahead of the fs.watch debounce (which will also fire on its own). scope+id omitted means "rescan everything". */
  reload: (scope?: PluginScope, id?: string) => void;
  /** Pushes plugins:openRequest so this project's window opens/focuses the given plugin — see usePluginTabs.tsx's onOpenRequest subscription. */
  open: (scope: PluginScope, id: string, view?: PluginView) => void;
  apiDocs: () => string;
  /** Dispatches to a published plugin's own ygg.tools.register handler — headless if it isn't currently open. Rejects on timeout/error; the caller (POST /plugins/:scope/:id/call-tool below) turns that into a 500. */
  callTool: (scope: PluginScope, id: string, tool: string, params: unknown) => Promise<unknown>;
};

/** Backs POST /editors/call (the office tools' transport): runs an operation on an editor open in this project's window — see ChatView.tsx's editors.onRequest subscription. Rejects with a message the model can read. */
export type EditorsBridge = { call: (kind: string, op: string, params: Record<string, unknown>) => Promise<unknown> };

export type PluginRoutesContext = {
  plugins: PluginsBridge;
  editors: EditorsBridge | undefined;
};

/** True when the request was one of these routes and has been answered. */
export async function handlePluginRoutes(ctx: PluginRoutesContext, { req, res, parts }: RouteRequest): Promise<boolean> {
  const { plugins, editors } = ctx;

  if (req.method === "GET" && parts.length === 1 && parts[0] === "plugins") {
    sendJson(res, 200, { plugins: await plugins.list() });
    return true;
  }

  if (req.method === "POST" && parts.length === 2 && parts[0] === "plugins" && parts[1] === "scaffold") {
    const body = await readJsonBody(req);
    const rawViews = Array.isArray(body.views) ? body.views : undefined;
    const views = rawViews?.filter((v): v is PluginView => v === "tab" || v === "panel" || v === "widget");
    try {
      const record = await plugins.scaffold({
        id: typeof body.id === "string" ? body.id : "",
        name: typeof body.name === "string" ? body.name : "",
        icon: typeof body.icon === "string" ? body.icon : undefined,
        scope: body.scope === "global" ? "global" : "project",
        views: views && views.length > 0 ? views : undefined,
        defaultView: body.defaultView === "panel" ? "panel" : body.defaultView === "tab" ? "tab" : undefined,
        permissions: Array.isArray(body.permissions) ? body.permissions.map(String) : undefined,
        description: typeof body.description === "string" ? body.description : undefined,
      });
      plugins.reload(record.scope, record.manifest.id);
      sendJson(res, 200, record);
    } catch (err) {
      sendJson(res, 400, { error: err instanceof Error ? err.message : "scaffold failed" });
    }
    return true;
  }

  if (req.method === "POST" && parts.length === 4 && parts[0] === "plugins" && parts[3] === "reload") {
    const scope: PluginScope = parts[1] === "global" ? "global" : "project";
    plugins.reload(scope, parts[2]!);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === "POST" && parts.length === 4 && parts[0] === "plugins" && parts[3] === "open") {
    const scope: PluginScope = parts[1] === "global" ? "global" : "project";
    const body = await readJsonBody(req);
    const view = body.view === "panel" ? "panel" : body.view === "tab" ? "tab" : undefined;
    plugins.open(scope, parts[2]!, view);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (req.method === "GET" && parts.length === 2 && parts[0] === "plugins" && parts[1] === "api-docs") {
    sendJson(res, 200, { markdown: plugins.apiDocs() });
    return true;
  }

  if (req.method === "GET" && parts.length === 2 && parts[0] === "plugins" && parts[1] === "tools") {
    const records = await plugins.list();
    const tools = records
      .filter((r) => !r.error && r.manifest.status !== "draft")
      .flatMap((r) =>
        (r.manifest.tools ?? []).map((tool) => ({ scope: r.scope, id: r.manifest.id, pluginName: r.manifest.name, tool })),
      );
    sendJson(res, 200, { tools });
    return true;
  }

  if (req.method === "POST" && parts.length === 2 && parts[0] === "editors" && parts[1] === "call") {
    if (!editors) {
      sendJson(res, 501, { error: "editors_unavailable", message: "This window has no in-app editors." });
      return true;
    }
    const body = await readJsonBody(req);
    const kind = typeof body.kind === "string" ? body.kind : "";
    const op = typeof body.op === "string" ? body.op : "";
    if (!kind || !op) {
      sendJson(res, 400, { error: "kind and op are required" });
      return true;
    }
    try {
      const params = body.params && typeof body.params === "object" ? (body.params as Record<string, unknown>) : {};
      sendJson(res, 200, { result: await editors.call(kind, op, params) });
    } catch (err) {
      // A failure of the operation itself (bad range, file missing...) is the model's to read and fix, not a server fault.
      sendJson(res, 422, { error: "editor_error", message: err instanceof Error ? err.message : String(err) });
    }
    return true;
  }

  if (req.method === "POST" && parts.length === 4 && parts[0] === "plugins" && parts[3] === "call-tool") {
    const scope: PluginScope = parts[1] === "global" ? "global" : "project";
    const id = parts[2]!;
    const body = await readJsonBody(req);
    const tool = typeof body.tool === "string" ? body.tool : "";
    if (!tool) {
      sendJson(res, 400, { error: "tool is required" });
      return true;
    }
    // Validate against the published manifest BEFORE bothering the
    // renderer round trip at all — a draft, an unknown plugin, or an
    // undeclared tool name all fail fast, right here.
    const records = await plugins.list();
    const record = records.find((r) => r.scope === scope && r.manifest.id === id);
    if (!record || record.error || record.manifest.status === "draft") {
      sendJson(res, 404, { error: "unknown or unpublished plugin" });
      return true;
    }
    if (!(record.manifest.tools ?? []).some((t) => t.name === tool)) {
      sendJson(res, 404, { error: `unknown tool "${tool}" on plugin "${id}"` });
      return true;
    }
    try {
      const result = await plugins.callTool(scope, id, tool, body.params);
      sendJson(res, 200, { result });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "tool call failed" });
    }
    return true;
  }

  return false;
}
