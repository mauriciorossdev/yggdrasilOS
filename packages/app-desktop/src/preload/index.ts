import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from "electron";
import type { UpdateState } from "../main/updateFlow.js";
import type { TelemetryView } from "../main/telemetry.js";
import type { InstallChoices as PackageInstallChoices, InstallEntry as PackageInstallEntry } from "../main/complementoPackage.js";
import type { SavedTheme } from "../main/themeLibrary.js";
import type { CatalogLink } from "../main/catalogDeepLink.js";
import type { CommunityThemeEntry, CommunityEntry } from "../main/catalog/community.js";
import type { CommunityReview, PackageExportResult, PackageOpenResult } from "../main/ipc/packageIpc.js";
import { release } from "node:os";
import type {
  AgentFlow,
  AgentFlowAutoCapturePayload,
  AgentFlowCommunicationPayload,
  AgentTeam,
  AutomationSettings,
  BootSnapshot,
  BrowserTabBounds,
  BrowserDownload,
  BrowserTabState,
  CustomFlowTemplate,
  CustomRole,
  DesktopPermissions,
  DetectedCli,
  DetectedIde,
  DocumentTabsLayout,
  IdeCatalogEntry,
  IdeSettings,
  OllamaStatus,
  OnboardingSettings,
  OnboardingState,
  MyShareSummary,
  PickedElement,
  PullResult,
  PushResult,
  ResourceRef,
  ResourceStatus,
  ShareMember,
  SkillInfo,
  CatalogEntry,
  CatalogInstalled,
  CatalogPreview,
  CatalogProbeResult,
  CatalogResult,
  CatalogType,
  DashboardImportChoices,
  DashboardImportPreview,
  DashboardImportResult,
  CatalogVariables,
  SharedResourceRole,
  CreatePaneSpec,
  ImportFilesResult,
  OpenIdeResult,
  PaneSummary,
  PermissionKind,
  PermissionLint,
  DashboardLayout,
  WidgetDraft,
  WidgetFetchResult,
  WidgetInstance,
  WidgetSecretStatus,
  PluginFileEntry,
  PluginManifestPatch,
  PluginRecord,
  PluginScope,
  PluginStatus,
  ScaffoldPluginSpec,
  PluginTabsLayout,
  ProjectRecord,
  RateLimitsPayload,
  PaneAttention,
  PaneQueueView,
  SubmitResult,
  CodeComment,
  CodeCommentStatus,
  CodeCommentTarget,
  CodeCommentTargets,
  NewCodeComment,
  RepoLocation,
  SttCloudSettings,
  SttSettings,
  SyncSettings,
  TerminalLayout,
  TtsSettings,
  WhisperBackend,
  WhisperModelName,
  WhisperSettings,
  HubTestResult,
  HubUrlCheck,
  PhoneLinkInfo,
} from "../renderer/src/types.js";

function readArg(flag: string): string | null {
  const prefix = `${flag}=`;
  const arg = process.argv.find((a) => a.startsWith(prefix));
  return arg ? arg.slice(prefix.length) : null;
}

/**
 * Windows build number (e.g. 19045), used to tell xterm.js which ConPTY
 * quirks to work around (see useXtermPane.ts's windowsPty option) — without
 * it, ConPTY's line-wrap padding makes redrawing TUIs (Ink-based CLIs like
 * `claude`) drop/misplace characters, spaces included. Undefined off Windows.
 */
function windowsBuildNumber(): number | undefined {
  if (process.platform !== "win32") return undefined;
  const parts = release().split(".");
  const build = parts.length === 3 ? parseInt(parts[2]!, 10) : NaN;
  return Number.isNaN(build) ? undefined : build;
}

type ThemeSettings = {
  presetId: string;
  overrides: Partial<Record<"bg" | "surface" | "text" | "accent", string>>;
};

function readThemeArg(): ThemeSettings {
  try {
    const raw = readArg("--ygg-theme");
    if (raw) return JSON.parse(raw) as ThemeSettings;
  } catch {
    // fall through to the default
  }
  return { presetId: "warm-dark", overrides: {} };
}

const api = {
  /** Set only for project windows (via additionalArguments at window creation). Null in the launcher window. */
  projectId: readArg("--ygg-project-id"),
  platform: process.platform,
  windowsBuildNumber: windowsBuildNumber(),
  /** 26, 27…; undefined off macOS. */
  macOSMajor: process.platform === "darwin" ? parseInt(process.getSystemVersion(), 10) : undefined,
  /**
   * Window-first boot: the window opens before its gateway exists, so the gateway URL (and the LAN one
   * shown to the human) arrive here instead of as launch arguments. Subscribe first, then get: the
   * snapshot can change before the renderer has loaded.
   */
  boot: {
    get: (): Promise<BootSnapshot | null> => ipcRenderer.invoke("boot:get"),
    retry: (): Promise<boolean> => ipcRenderer.invoke("boot:retry"),
    onUpdate: (handler: (snapshot: BootSnapshot) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, snapshot: BootSnapshot) => handler(snapshot);
      ipcRenderer.on("boot:update", listener);
      return () => ipcRenderer.removeListener("boot:update", listener);
    },
  },
  /** Set only for project windows — TitleBar.tsx's display label. */
  projectName: readArg("--ygg-project-name"),
  /** Set only for project windows — absolute folder, for the file URIs language servers need. */
  projectPath: readArg("--ygg-project-path"),
  /** Set only for project windows — TitleBar.tsx's border color, empty string means unset. */
  projectColor: readArg("--ygg-project-color") || null,
  /** True only for the "Default Workspace" window — the hub with a Projects section. Other project windows are scoped to just that project. */
  isDefaultProject: readArg("--ygg-is-default") === "1",
  /** The "Default Workspace" project's id (empty string = unknown) — lets any window's project list know which entry can't be removed/purged. */
  defaultProjectId: readArg("--ygg-default-project-id") || null,
  theme: {
    /** The user's theme as of this window's creation (main passes it as an argument so the first paint is already themed). */
    initial: readThemeArg(),
    get: (): Promise<ThemeSettings> => ipcRenderer.invoke("theme:get"),
    set: (settings: ThemeSettings): Promise<ThemeSettings> => ipcRenderer.invoke("theme:set", settings),
    reset: (): Promise<ThemeSettings> => ipcRenderer.invoke("theme:reset"),
    /** Fires in every window when any window changes the theme. */
    onChange: (handler: (settings: ThemeSettings) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: ThemeSettings) => handler(payload);
      ipcRenderer.on("theme:changed", listener);
      return () => ipcRenderer.removeListener("theme:changed", listener);
    },
  },
  /** Saved themes (main/themeLibrary.ts). Applying one is just theme.set. */
  themes: {
    list: (): Promise<SavedTheme[]> => ipcRenderer.invoke("themes:list"),
    save: (name: string, theme: SavedTheme["theme"]): Promise<SavedTheme> => ipcRenderer.invoke("themes:save", name, theme),
    delete: (id: string): Promise<void> => ipcRenderer.invoke("themes:delete", id),
    export: (id: string): Promise<boolean> => ipcRenderer.invoke("themes:export", id),
    import: (): Promise<SavedTheme | "invalid" | null> => ipcRenderer.invoke("themes:import"),
  },
  lsp: {
    start: (language: string): Promise<unknown> => ipcRenderer.invoke("lsp:start", language),
    send: (sessionId: string, message: unknown): void => ipcRenderer.send("lsp:send", sessionId, message),
    status: (): Promise<unknown> => ipcRenderer.invoke("lsp:status"),
    setTrusted: (trusted: boolean): Promise<void> => ipcRenderer.invoke("lsp:setTrusted", trusted),
    readExternal: (uri: string): Promise<string | null> => ipcRenderer.invoke("lsp:readExternal", uri),
    onMessage: (handler: (payload: unknown) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: unknown) => handler(payload);
      ipcRenderer.on("lsp:message", listener);
      return () => ipcRenderer.removeListener("lsp:message", listener);
    },
    onClosed: (handler: (payload: unknown) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: unknown) => handler(payload);
      ipcRenderer.on("lsp:closed", listener);
      return () => ipcRenderer.removeListener("lsp:closed", listener);
    },
    onTrustChanged: (handler: (payload: unknown) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: unknown) => handler(payload);
      ipcRenderer.on("lsp:trustChanged", listener);
      return () => ipcRenderer.removeListener("lsp:trustChanged", listener);
    },
  },
  /** Anonymous usage ping (main/telemetry.ts). */
  telemetry: {
    get: (): Promise<TelemetryView> => ipcRenderer.invoke("telemetry:get"),
    setEnabled: (enabled: boolean): Promise<TelemetryView> => ipcRenderer.invoke("telemetry:setEnabled", enabled),
    closeNotice: (): Promise<void> => ipcRenderer.invoke("telemetry:closeNotice"),
    /** Fires in every window when the choice changes. */
    onChange: (handler: (view: TelemetryView) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: TelemetryView) => handler(payload);
      ipcRenderer.on("telemetry:changed", listener);
      return () => ipcRenderer.removeListener("telemetry:changed", listener);
    },
  },
  /** "New version available" notice (main/updateCheck.ts). */
  update: {
    get: (): Promise<UpdateState | null> => ipcRenderer.invoke("update:get"),
    download: (): Promise<void> => ipcRenderer.invoke("update:download"),
    install: (): Promise<void> => ipcRenderer.invoke("update:install"),
    openRelease: (): Promise<void> => ipcRenderer.invoke("update:openRelease"),
    dismiss: (): Promise<void> => ipcRenderer.invoke("update:dismiss"),
    /** Fires in every window when the notice changes or is dismissed (null). */
    onChange: (handler: (update: UpdateState | null) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: UpdateState | null) => handler(payload);
      ipcRenderer.on("update:available", listener);
      return () => ipcRenderer.removeListener("update:available", listener);
    },
  },
  /** Settings -> Agent CLIs -> Claude Code (main/claudePaneSettings.ts). */
  claudePaneSettings: {
    get: (): Promise<unknown> => ipcRenderer.invoke("claudePaneSettings:get"),
    set: (settings: unknown): Promise<unknown> => ipcRenderer.invoke("claudePaneSettings:set", settings),
  },
  editorSettings: {
    get: (): Promise<unknown> => ipcRenderer.invoke("editorSettings:get"),
    set: (settings: unknown): Promise<unknown> => ipcRenderer.invoke("editorSettings:set", settings),
    /** Fires in every window when any window changes them. */
    onChange: (handler: (settings: unknown) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: unknown) => handler(payload);
      ipcRenderer.on("editorSettings:changed", listener);
      return () => ipcRenderer.removeListener("editorSettings:changed", listener);
    },
  },
  workspace: {
    view: (): Promise<unknown> => ipcRenderer.invoke("workspace:view", readArg("--ygg-project-id")),
    setLink: (targetId: string, linked: boolean): Promise<void> =>
      ipcRenderer.invoke("workspace:setLink", readArg("--ygg-project-id"), targetId, linked),
    revokeTrust: (key: string): Promise<void> => ipcRenderer.invoke("workspace:revokeTrust", key),
    /** Workspaces canvas (home window) — see main/workspace.ts graph/connect/setTrust. */
    graph: (): Promise<unknown> => ipcRenderer.invoke("workspace:graph"),
    connect: (a: string, b: string): Promise<void> => ipcRenderer.invoke("workspace:connect", a, b),
    disconnect: (a: string, b: string): Promise<void> => ipcRenderer.invoke("workspace:disconnect", a, b),
    setTrust: (from: string, to: string, action: string, trusted: boolean): Promise<void> =>
      ipcRenderer.invoke("workspace:setTrust", from, to, action, trusted),
    setPosition: (projectId: string, position: { x: number; y: number }): Promise<void> =>
      ipcRenderer.invoke("workspace:setPosition", projectId, position),
    saveZone: (zone: unknown, positions?: Record<string, { x: number; y: number }>): Promise<void> =>
      ipcRenderer.invoke("workspace:saveZone", zone, positions),
    deleteZone: (id: string): Promise<void> => ipcRenderer.invoke("workspace:deleteZone", id),
    /** Links, trust, layout, audit or the set of open projects changed (any window). */
    onChanged: (handler: () => void): (() => void) => {
      const listener = () => handler();
      ipcRenderer.on("workspace:changed", listener);
      return () => ipcRenderer.removeListener("workspace:changed", listener);
    },
    answer: (id: string, answer: { allow: boolean; trust: boolean }): Promise<void> =>
      ipcRenderer.invoke("workspace:answer", id, answer),
    /** An agent in this project wants to read/write another project's pane and needs the human's OK. */
    onAsk: (handler: (ask: unknown) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: unknown) => handler(payload);
      ipcRenderer.on("workspace:ask", listener);
      return () => ipcRenderer.removeListener("workspace:ask", listener);
    },
    /** The prompt timed out in main — drop it from the screen. */
    onAskClosed: (handler: (payload: { id: string }) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { id: string }) => handler(payload);
      ipcRenderer.on("workspace:askClosed", listener);
      return () => ipcRenderer.removeListener("workspace:askClosed", listener);
    },
    /** Something from another project reached a pane here without a prompt (a remembered trust). */
    onNotice: (handler: (notice: unknown) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: unknown) => handler(payload);
      ipcRenderer.on("workspace:notice", listener);
      return () => ipcRenderer.removeListener("workspace:notice", listener);
    },
  },
  projects: {
    list: (): Promise<ProjectRecord[]> => ipcRenderer.invoke("projects:list"),
    openExisting: (): Promise<ProjectRecord | null> => ipcRenderer.invoke("projects:openExisting"),
    createNew: (): Promise<ProjectRecord | null> => ipcRenderer.invoke("projects:createNew"),
    open: (id: string): Promise<boolean> => ipcRenderer.invoke("projects:open", id),
    openHome: (): Promise<boolean> => ipcRenderer.invoke("projects:openHome"),
    rename: (id: string, name: string): Promise<ProjectRecord | undefined> =>
      ipcRenderer.invoke("projects:rename", id, name),
    setColor: (id: string, color: string | null): Promise<ProjectRecord | undefined> =>
      ipcRenderer.invoke("projects:setColor", id, color),
    /** Opens the project's folder in the OS file explorer (Explorer/Finder). */
    reveal: (id: string): Promise<OpenIdeResult> => ipcRenderer.invoke("projects:reveal", id),
    /** Same `opened: false` fallback semantics as ide.openProject, but for any listed project. */
    openInIde: (id: string): Promise<OpenIdeResult> => ipcRenderer.invoke("projects:openInIde", id),
    /** Duplicates the project folder to a user-picked location and opens the copy. null = dialog cancelled. */
    clone: (id: string): Promise<ProjectRecord | null> => ipcRenderer.invoke("projects:clone", id),
    /** Where Home's "Clone repository" puts clones unless the user picks another folder (~/Yggdrasil). */
    cloneDefaultParent: (): Promise<string> => ipcRenderer.invoke("projects:cloneDefaultParent"),
    /** git clone <url> into <parentDir>/<folderName>, register it and open it. Rejects with a localized message. */
    cloneRepo: (params: { url: string; parentDir?: string; folderName?: string }): Promise<ProjectRecord> =>
      ipcRenderer.invoke("projects:cloneRepo", params),
    /** Removes from the list only; the folder stays on disk. */
    remove: (id: string): Promise<boolean> => ipcRenderer.invoke("projects:remove", id),
    /** Removes from the list AND deletes the folder from disk. */
    purge: (id: string): Promise<boolean> => ipcRenderer.invoke("projects:purge", id),
    /** Fires for every project in every window (main/index.ts broadcasts to all
     * BrowserWindows) — the Default Workspace sidebar list and each project's
     * own TitleBar both need this live, not just the window that made the change. */
    onColorChange: (handler: (id: string, color: string | null) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { id: string; color: string | null }) =>
        handler(payload.id, payload.color);
      ipcRenderer.on("project:colorChange", listener);
      return () => ipcRenderer.removeListener("project:colorChange", listener);
    },
  },
  terminals: {
    create: (params: {
      id: string;
      cwd: string;
      cols: number;
      rows: number;
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      yggdrasilAgentId?: string;
      sessionKey?: string;
      readOnly?: boolean;
      flowNodeId?: string;
      initialPrompt?: string;
      initialPromptFlag?: string;
    }): Promise<void> => ipcRenderer.invoke("terminal:create", { ...params, projectId: readArg("--ygg-project-id") }),
    write: (id: string, data: string): Promise<void> => ipcRenderer.invoke("terminal:write", id, data),
    /** Types a whole message and presses Enter once the app has taken it in — see main/terminalSubmit.ts. */
    /** Types a message in and submits it; a busy claude pane queues it instead (paneQueueHost.ts). */
    submit: (id: string, text: string, when?: "auto" | "now"): Promise<SubmitResult> =>
      ipcRenderer.invoke("terminal:submit", id, text, when),
    resize: (id: string, cols: number, rows: number): Promise<void> =>
      ipcRenderer.invoke("terminal:resize", id, cols, rows),
    dispose: (id: string): Promise<void> => ipcRenderer.invoke("terminal:dispose", id),
    read: (id: string, maxChars?: number): Promise<string | undefined> =>
      ipcRenderer.invoke("terminal:read", id, maxChars),
    forPid: (pid: number): Promise<string | undefined> => ipcRenderer.invoke("terminal:forPid", pid),
    memory: (
      id: string,
    ): Promise<
      { rssBytes: number; processes: Array<{ pid: number; name: string; rssBytes: number }>; processCount: number } | undefined
    > => ipcRenderer.invoke("terminal:memory", id),
    memoryAll: (): Promise<{ totalBytes: number; usedBytes: number; appBytes: number; panes: Array<{ id: string; rssBytes: number }> }> =>
      ipcRenderer.invoke("terminal:memoryAll"),
    snapshot: (id: string): Promise<{ data: string; cols: number; rows: number; seq: number } | undefined> =>
      ipcRenderer.invoke("terminal:snapshot", id),
    /** Set when the pane's saved folder was gone and it started elsewhere (spawnCwd.ts). */
    cwdFallback: (id: string): Promise<{ missing: string; cwd: string } | undefined> =>
      ipcRenderer.invoke("terminal:cwdFallback", id),
    getLayout: (): Promise<TerminalLayout> => ipcRenderer.invoke("terminal:getLayout", readArg("--ygg-project-id")),
    saveLayout: (layout: TerminalLayout): Promise<void> =>
      ipcRenderer.invoke("terminal:saveLayout", readArg("--ygg-project-id"), layout),
    onData: (handler: (id: string, chunk: string, seq?: number) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { id: string; chunk: string; seq?: number }) =>
        handler(payload.id, payload.chunk, payload.seq);
      ipcRenderer.on("terminal:data", listener);
      return () => ipcRenderer.removeListener("terminal:data", listener);
    },
    /** The pane's own view resized its pty (a second view follows; it must not resize it). */
    onResized: (handler: (id: string, cols: number, rows: number) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { id: string; cols: number; rows: number }) =>
        handler(payload.id, payload.cols, payload.rows);
      ipcRenderer.on("terminal:resized", listener);
      return () => ipcRenderer.removeListener("terminal:resized", listener);
    },
    onExit: (handler: (id: string, exitCode: number | null) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { id: string; exitCode: number | null }) =>
        handler(payload.id, payload.exitCode);
      ipcRenderer.on("terminal:exit", listener);
      return () => ipcRenderer.removeListener("terminal:exit", listener);
    },
    /** write_pane handed a pane a feature doc (specPath) — project-relative path, e.g. notes/features/x.md. */
    onSpec: (handler: (paneId: string, specPath: string) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { paneId: string; specPath: string }) =>
        handler(payload.paneId, payload.specPath);
      ipcRenderer.on("pane:spec", listener);
      return () => ipcRenderer.removeListener("pane:spec", listener);
    },
    /** An agent pane (paneControlServer.ts's create_pane MCP tool) spawned a pty and wants it drawn in this window's grid. */
    onPaneCreated: (
      handler: (pane: {
        id: string;
        title: string;
        cwd: string;
        command?: string;
        args?: string[];
        sourcePaneId?: string;
        initialPrompt?: string;
      }) => void,
    ): (() => void) => {
      const listener = (
        _event: IpcRendererEvent,
        payload: {
          id: string;
          title: string;
          cwd: string;
          command?: string;
          args?: string[];
          sourcePaneId?: string;
          initialPrompt?: string;
        },
      ) => handler(payload);
      ipcRenderer.on("pane:created", listener);
      return () => ipcRenderer.removeListener("pane:created", listener);
    },
    /** An agent asked (show_pane) for a live pane to be drawn or brought to front. */
    onPaneShow: (handler: (pane: { id: string; title: string; cwd: string; command?: string }) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { id: string; title: string; cwd: string; command?: string }) =>
        handler(payload);
      ipcRenderer.on("pane:show", listener);
      return () => ipcRenderer.removeListener("pane:show", listener);
    },
    /** A gateway client (the avatar) asked this window to switch view — see paneRoutes.ts's POST /view. */
    onViewShow: (handler: (view: string) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, view: string) => handler(view);
      ipcRenderer.on("view:show", listener);
      return () => ipcRenderer.removeListener("view:show", listener);
    },
    /** A mobile client just expanded (active: true) or gave up (active: false) this pane's real pty width — see main/paneControlServer.ts's POST /panes/:id/expand|restore. */
    onMobileFocus: (handler: (id: string, active: boolean) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { id: string; active: boolean }) =>
        handler(payload.id, payload.active);
      ipcRenderer.on("pane:mobileFocus", listener);
      return () => ipcRenderer.removeListener("pane:mobileFocus", listener);
    },
  },
  window: {
    minimize: (): Promise<void> => ipcRenderer.invoke("window:minimize"),
    toggleMaximize: (): Promise<void> => ipcRenderer.invoke("window:toggleMaximize"),
    close: (): Promise<void> => ipcRenderer.invoke("window:close"),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke("window:isMaximized"),
    /** true: take the whole screen (remembering the prior state); false: restore it. Used by the setup wizard. */
    setFullScreen: (on: boolean): Promise<void> => ipcRenderer.invoke("window:setFullScreen", on),
    onMaximizedChange: (handler: (maximized: boolean) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, maximized: boolean) => handler(maximized);
      ipcRenderer.on("window:maximizedChange", listener);
      return () => ipcRenderer.removeListener("window:maximizedChange", listener);
    },
  },
  connectors: {
    /** The loopback address Google must send the user back to (main/googleLoopback.ts). */
    googleRedirectUri: (): Promise<string> => ipcRenderer.invoke("connectors:googleRedirectUri"),
    /** Starts listening for the callback carrying `state`; it arrives through onGoogleCallback. */
    googleListen: (state: string): Promise<void> => ipcRenderer.invoke("connectors:googleListen", state),
    googleCancel: (): Promise<void> => ipcRenderer.invoke("connectors:googleCancel"),
    onGoogleCallback: (handler: (callback: { state: string; code?: string; error?: string }) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, callback: { state: string; code?: string; error?: string }) => handler(callback);
      ipcRenderer.on("connectors:googleCallback", listener);
      return () => ipcRenderer.removeListener("connectors:googleCallback", listener);
    },
  },
  /** Attention states of claude panes — main/attentionHost.ts, notes/features/attention-inbox.md. */
  codeComments: {
    locate: (target: string): Promise<RepoLocation | undefined> => ipcRenderer.invoke("codeComments:locate", readArg("--ygg-project-id"), target),
    list: (root: string): Promise<CodeComment[]> => ipcRenderer.invoke("codeComments:list", readArg("--ygg-project-id"), root),
    add: (root: string, input: NewCodeComment): Promise<CodeComment> =>
      ipcRenderer.invoke("codeComments:add", readArg("--ygg-project-id"), root, input),
    update: (root: string, id: string, text: string): Promise<void> =>
      ipcRenderer.invoke("codeComments:update", readArg("--ygg-project-id"), root, id, text),
    remove: (root: string, id: string): Promise<void> => ipcRenderer.invoke("codeComments:remove", readArg("--ygg-project-id"), root, id),
    clearDone: (root: string): Promise<void> => ipcRenderer.invoke("codeComments:clearDone", readArg("--ygg-project-id"), root),
    setStatus: (ids: string[], status: CodeCommentStatus): Promise<boolean> =>
      ipcRenderer.invoke("codeComments:setStatus", readArg("--ygg-project-id"), ids, status),
    /** A worktree was removed (absolute path): its comments go. */
    dropRoot: (path: string): Promise<void> => ipcRenderer.invoke("codeComments:dropRoot", readArg("--ygg-project-id"), path),
    targets: (): Promise<CodeCommentTargets> => ipcRenderer.invoke("codeComments:targets", readArg("--ygg-project-id")),
    send: (req: {
      root: string;
      ids?: string[];
      target: CodeCommentTarget;
    }): Promise<{ ok: boolean; error?: string; queued?: boolean; position?: number }> =>
      ipcRenderer.invoke("codeComments:send", readArg("--ygg-project-id"), req),
    /** A repo root's comments changed (added, sent, resolved by an agent). */
    onChanged: (handler: (root: string) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, root: string) => handler(root);
      ipcRenderer.on("codeComments:changed", listener);
      return () => ipcRenderer.removeListener("codeComments:changed", listener);
    },
  },
  queue: {
    get: (): Promise<Record<string, PaneQueueView>> => ipcRenderer.invoke("queue:get", readArg("--ygg-project-id")),
    onUpdate: (handler: (queues: Record<string, PaneQueueView>) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, queues: Record<string, PaneQueueView>) => handler(queues);
      ipcRenderer.on("queue:update", listener);
      return () => ipcRenderer.removeListener("queue:update", listener);
    },
    /** A pane closed (or its session ended) with messages still queued. */
    onDropped: (handler: (info: { paneId: string; title: string; count: number }) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, info: { paneId: string; title: string; count: number }) => handler(info);
      ipcRenderer.on("queue:dropped", listener);
      return () => ipcRenderer.removeListener("queue:dropped", listener);
    },
    edit: (paneId: string, id: string, text: string): Promise<void> =>
      ipcRenderer.invoke("queue:edit", readArg("--ygg-project-id"), paneId, id, text),
    move: (paneId: string, id: string, delta: -1 | 1): Promise<void> =>
      ipcRenderer.invoke("queue:move", readArg("--ygg-project-id"), paneId, id, delta),
    remove: (paneId: string, id: string): Promise<void> => ipcRenderer.invoke("queue:remove", readArg("--ygg-project-id"), paneId, id),
    clear: (paneId: string): Promise<void> => ipcRenderer.invoke("queue:clear", readArg("--ygg-project-id"), paneId),
    pause: (paneId: string, paused: boolean): Promise<void> =>
      ipcRenderer.invoke("queue:pause", readArg("--ygg-project-id"), paneId, paused),
    sendNow: (paneId: string, id: string): Promise<void> => ipcRenderer.invoke("queue:sendNow", readArg("--ygg-project-id"), paneId, id),
  },
  attention: {
    get: (): Promise<Record<string, PaneAttention>> => ipcRenderer.invoke("attention:get", readArg("--ygg-project-id")),
    onUpdate: (handler: (panes: Record<string, PaneAttention>) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, panes: Record<string, PaneAttention>) => handler(panes);
      ipcRenderer.on("attention:update", listener);
      return () => ipcRenderer.removeListener("attention:update", listener);
    },
    /** The pane on screen (active, Terminal tab, not minimized), or null. */
    setViewing: (paneId: string | null): Promise<void> =>
      ipcRenderer.invoke("attention:viewing", readArg("--ygg-project-id"), paneId),
    seen: (paneId: string): Promise<void> => ipcRenderer.invoke("attention:seen", readArg("--ygg-project-id"), paneId),
    clearDone: (): Promise<void> => ipcRenderer.invoke("attention:clearDone", readArg("--ygg-project-id")),
    /** A click on a system notification asks to bring this pane to front. */
    onReveal: (handler: (paneId: string) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, paneId: string) => handler(paneId);
      ipcRenderer.on("attention:reveal", listener);
      return () => ipcRenderer.removeListener("attention:reveal", listener);
    },
  },
  statusline: {
    /** Last rate-limit sample this project's paneControlServer has seen so far, if any — see main/index.ts's "statusline:get" handler. */
    get: (): Promise<RateLimitsPayload | undefined> =>
      ipcRenderer.invoke("statusline:get", readArg("--ygg-project-id")),
    onUpdate: (handler: (payload: RateLimitsPayload) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: RateLimitsPayload) => handler(payload);
      ipcRenderer.on("statusline:update", listener);
      return () => ipcRenderer.removeListener("statusline:update", listener);
    },
  },
  scripts: {
    /** Opens a new native OS terminal window running `<packageManager> run <scriptName>` in `cwd` — see main/scriptRunner.ts. */
    runInTerminal: (params: { cwd: string; packageManager: string; scriptName: string }): Promise<void> =>
      ipcRenderer.invoke("scripts:runInTerminal", params),
  },
  agentFlow: {
    get: (): Promise<AgentFlow | null> => ipcRenderer.invoke("agentFlow:get", readArg("--ygg-project-id")),
    save: (flow: AgentFlow): Promise<void> =>
      ipcRenderer.invoke("agentFlow:save", readArg("--ygg-project-id"), flow),
    /** create_pane spawned a new agent with a stated role/purpose — see paneControlServer.ts. */
    onAutoCapture: (handler: (payload: AgentFlowAutoCapturePayload) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: AgentFlowAutoCapturePayload) => handler(payload);
      ipcRenderer.on("agentFlow:autoCapture", listener);
      return () => ipcRenderer.removeListener("agentFlow:autoCapture", listener);
    },
    /** write_pane fired between two panes with resolved node ids — see paneControlServer.ts. */
    onCommunication: (handler: (payload: AgentFlowCommunicationPayload) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: AgentFlowCommunicationPayload) => handler(payload);
      ipcRenderer.on("agentFlow:communication", listener);
      return () => ipcRenderer.removeListener("agentFlow:communication", listener);
    },
  },
  browserTab: {
    navigate: (url: string): Promise<void> => ipcRenderer.invoke("browserTab:navigate", readArg("--ygg-project-id"), url),
    /** Address-bar navigation: a URL/host navigates, anything else becomes a web search. */
    go: (input: string): Promise<void> => ipcRenderer.invoke("browserTab:go", readArg("--ygg-project-id"), input),
    /** Opens a new browser tab (and navigates it when `input` is given). Resolves with its id. */
    newTab: (input?: string): Promise<string | null> =>
      ipcRenderer.invoke("browserTab:newTab", readArg("--ygg-project-id"), input),
    closeTab: (id: string): Promise<void> => ipcRenderer.invoke("browserTab:closeTab", readArg("--ygg-project-id"), id),
    activateTab: (id: string): Promise<void> =>
      ipcRenderer.invoke("browserTab:activateTab", readArg("--ygg-project-id"), id),
    toggleDevTools: (): Promise<void> => ipcRenderer.invoke("browserTab:toggleDevTools", readArg("--ygg-project-id")),
    zoom: (direction: "in" | "out" | "reset"): Promise<void> =>
      ipcRenderer.invoke("browserTab:zoom", readArg("--ygg-project-id"), direction),
    showDownload: (path: string): Promise<void> =>
      ipcRenderer.invoke("browserTab:showDownload", readArg("--ygg-project-id"), path),
    /** Common dev-server ports currently listening on this machine. */
    scanPorts: (): Promise<number[]> => ipcRenderer.invoke("browserTab:scanPorts"),
    /** Ctrl+L / Ctrl+T: main wants the address bar focused. */
    onFocusAddress: (handler: () => void): (() => void) => {
      const listener = () => handler();
      ipcRenderer.on("browserTab:focusAddress", listener);
      return () => ipcRenderer.removeListener("browserTab:focusAddress", listener);
    },
    onDownload: (handler: (download: BrowserDownload) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, download: BrowserDownload) => handler(download);
      ipcRenderer.on("browserTab:download", listener);
      return () => ipcRenderer.removeListener("browserTab:download", listener);
    },
    back: (): Promise<void> => ipcRenderer.invoke("browserTab:back", readArg("--ygg-project-id")),
    forward: (): Promise<void> => ipcRenderer.invoke("browserTab:forward", readArg("--ygg-project-id")),
    reload: (): Promise<void> => ipcRenderer.invoke("browserTab:reload", readArg("--ygg-project-id")),
    stop: (): Promise<void> => ipcRenderer.invoke("browserTab:stop", readArg("--ygg-project-id")),
    getState: (): Promise<BrowserTabState | null> =>
      ipcRenderer.invoke("browserTab:getState", readArg("--ygg-project-id")),
    onState: (handler: (state: BrowserTabState) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, state: BrowserTabState) => handler(state);
      ipcRenderer.on("browserTab:state", listener);
      return () => ipcRenderer.removeListener("browserTab:state", listener);
    },
    setBounds: (bounds: BrowserTabBounds): Promise<void> =>
      ipcRenderer.invoke("browserTab:setBounds", readArg("--ygg-project-id"), bounds),
    show: (): Promise<void> => ipcRenderer.invoke("browserTab:show", readArg("--ygg-project-id")),
    hide: (): Promise<void> => ipcRenderer.invoke("browserTab:hide", readArg("--ygg-project-id")),
    /** App UI is over the page: keep the native view detached until called with false. */
    setCovered: (covered: boolean): Promise<void> =>
      ipcRenderer.invoke("browserTab:setCovered", readArg("--ygg-project-id"), covered),
    snapshot: (): Promise<{ base64: string; mimeType: string } | null> =>
      ipcRenderer.invoke("browserTab:snapshot", readArg("--ygg-project-id")),
    getUrl: (): Promise<string> => ipcRenderer.invoke("browserTab:getUrl", readArg("--ygg-project-id")),
    startPick: (timeoutMs?: number): Promise<PickedElement | null> =>
      ipcRenderer.invoke("browserTab:startPick", readArg("--ygg-project-id"), timeoutMs),
    comments: {
      /** Toolbar 💬 toggle: arm/disarm "click an element to comment" on the active page. */
      setMode: (on: boolean): Promise<void> => ipcRenderer.invoke("browserTab:comments:setMode", readArg("--ygg-project-id"), on),
      /** The page left comment mode itself (Escape). */
      onMode: (handler: (on: boolean) => void): (() => void) => {
        const listener = (_event: IpcRendererEvent, on: boolean) => handler(on);
        ipcRenderer.on("browserTab:commentMode", listener);
        return () => ipcRenderer.removeListener("browserTab:commentMode", listener);
      },
      /** Pane titles as the Terminal tab knows them: main only sees ids for panes the UI (not an agent) created. */
      setPaneTitles: (titles: Record<string, string>): Promise<void> =>
        ipcRenderer.invoke("browserTab:comments:setPaneTitles", readArg("--ygg-project-id"), titles),
      /** CLIs launchable as a new agent from the in-page send popover. */
      setProviders: (providers: Array<{ id: string; label: string; command: string }>): Promise<void> =>
        ipcRenderer.invoke("browserTab:comments:setProviders", readArg("--ygg-project-id"), providers),
    },
    /** browser_open (an agent) navigated and wants the user looking at it too — see paneControlServer.ts. */
    onRequestShow: (handler: () => void): (() => void) => {
      const listener = () => handler();
      ipcRenderer.on("browserTab:requestShow", listener);
      return () => ipcRenderer.removeListener("browserTab:requestShow", listener);
    },
  },
  agentTeams: {
    list: (): Promise<AgentTeam[]> => ipcRenderer.invoke("agentTeams:list", readArg("--ygg-project-id")),
    save: (team: AgentTeam): Promise<AgentTeam[]> =>
      ipcRenderer.invoke("agentTeams:save", readArg("--ygg-project-id"), team),
    delete: (id: string): Promise<AgentTeam[]> =>
      ipcRenderer.invoke("agentTeams:delete", readArg("--ygg-project-id"), id),
    rename: (id: string, name: string): Promise<AgentTeam[]> =>
      ipcRenderer.invoke("agentTeams:rename", readArg("--ygg-project-id"), id, name),
  },
  documents: {
    getLayout: (): Promise<DocumentTabsLayout> =>
      ipcRenderer.invoke("documents:getLayout", readArg("--ygg-project-id")),
    saveLayout: (layout: DocumentTabsLayout): Promise<void> =>
      ipcRenderer.invoke("documents:saveLayout", readArg("--ygg-project-id"), layout),
  },
  dashboard: {
    get: (): Promise<DashboardLayout> => ipcRenderer.invoke("dashboard:get"),
    save: (layout: DashboardLayout): Promise<DashboardLayout> => ipcRenderer.invoke("dashboard:save", layout),
    commit: (instance: WidgetInstance, secrets: Record<string, string>, draftId?: string): Promise<DashboardLayout> =>
      ipcRenderer.invoke("dashboard:commit", instance, secrets, draftId),
    setDraft: (id: string, draft: WidgetDraft): Promise<void> => ipcRenderer.invoke("dashboard:setDraft", id, draft),
    dropDraft: (id: string): Promise<void> => ipcRenderer.invoke("dashboard:dropDraft", id),
    secretStatus: (instanceId: string): Promise<WidgetSecretStatus> => ipcRenderer.invoke("dashboard:secretStatus", instanceId),
    fetch: (instanceId: string, url: string, auth?: string): Promise<WidgetFetchResult> =>
      ipcRenderer.invoke("dashboard:fetch", instanceId, url, auth),
    invalidate: (instanceId: string): Promise<void> => ipcRenderer.invoke("dashboard:invalidate", instanceId),
    openLink: (url: string): Promise<void> => ipcRenderer.invoke("dashboard:openLink", url),
    onChanged: (handler: (layout: DashboardLayout) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, layout: DashboardLayout) => handler(layout);
      ipcRenderer.on("dashboard:changed", listener);
      return () => ipcRenderer.removeListener("dashboard:changed", listener);
    },
  },
  plugins: {
    list: (): Promise<PluginRecord[]> => ipcRenderer.invoke("plugins:list", readArg("--ygg-project-id")),
    reload: (): Promise<PluginRecord[]> => ipcRenderer.invoke("plugins:reload", readArg("--ygg-project-id")),
    storageGet: (scope: PluginScope, id: string, key: string): Promise<unknown> =>
      ipcRenderer.invoke("plugins:storageGet", readArg("--ygg-project-id"), scope, id, key),
    storageSet: (scope: PluginScope, id: string, key: string, value: unknown): Promise<void> =>
      ipcRenderer.invoke("plugins:storageSet", readArg("--ygg-project-id"), scope, id, key, value),
    storageDelete: (scope: PluginScope, id: string, key: string): Promise<void> =>
      ipcRenderer.invoke("plugins:storageDelete", readArg("--ygg-project-id"), scope, id, key),
    storageKeys: (scope: PluginScope, id: string): Promise<string[]> =>
      ipcRenderer.invoke("plugins:storageKeys", readArg("--ygg-project-id"), scope, id),
    /** ygg.fs.write/mkdir (a "fs:write"-permission plugin) — see main/index.ts's plugins:fsWrite handler for why this bypasses the gateway's own fs.write RPC (its approval-gate) rather than routing through it. */
    fsWrite: (relativePath: string, content: string): Promise<void> =>
      ipcRenderer.invoke("plugins:fsWrite", readArg("--ygg-project-id"), relativePath, content),
    fsMkdir: (relativePath: string): Promise<void> =>
      ipcRenderer.invoke("plugins:fsMkdir", readArg("--ygg-project-id"), relativePath),
    /** A plugin was added/edited/removed (this window's own project dir, the shared global dir, or a manual "Recargar") — see plugins.ts's watchPluginsDir. */
    onChanged: (handler: (payload: { scope: PluginScope | "all"; pluginId?: string }) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { scope: PluginScope | "all"; pluginId?: string }) =>
        handler(payload);
      ipcRenderer.on("plugins:changed", listener);
      return () => ipcRenderer.removeListener("plugins:changed", listener);
    },
    /** The plugins MCP tool's open_plugin call (paneControlServer.ts's POST /plugins/:scope/:id/open) — this window should open (and switch the user to) that complemento. */
    onOpenRequest: (handler: (payload: { key: string; view?: "tab" | "panel" }) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { key: string; view?: "tab" | "panel" }) => handler(payload);
      ipcRenderer.on("plugins:openRequest", listener);
      return () => ipcRenderer.removeListener("plugins:openRequest", listener);
    },
    /** An uncaught error/rejection inside a plugin frame, with the real text Chromium hides from the frame itself — see main/pluginProtocol.ts's forwardPluginFrameErrors. */
    onFrameError: (
      handler: (payload: { frameUrl: string; message: string; sourceId: string; lineNumber: number }) => void,
    ): (() => void) => {
      const listener = (
        _event: IpcRendererEvent,
        payload: { frameUrl: string; message: string; sourceId: string; lineNumber: number },
      ) => handler(payload);
      ipcRenderer.on("plugins:frameError", listener);
      return () => ipcRenderer.removeListener("plugins:frameError", listener);
    },
    /** Which complemento pestañas were open last session — see main/pluginTabs.ts. */
    getLayout: (): Promise<PluginTabsLayout> => ipcRenderer.invoke("plugins:getLayout", readArg("--ygg-project-id")),
    saveLayout: (layout: PluginTabsLayout): Promise<void> =>
      ipcRenderer.invoke("plugins:saveLayout", readArg("--ygg-project-id"), layout),
    /** PluginsSection's "Mostrar carpeta" context menu action. */
    reveal: (dir: string): Promise<void> => ipcRenderer.invoke("plugins:reveal", dir),
    /** Studio's "+ Nuevo" — direct scaffold, no HTTP/MCP hop. Defaults to status:"draft" on the main side. */
    scaffold: (spec: ScaffoldPluginSpec): Promise<PluginRecord> =>
      ipcRenderer.invoke("plugins:scaffold", readArg("--ygg-project-id"), spec),
    setStatus: (scope: PluginScope, id: string, status: PluginStatus): Promise<PluginRecord> =>
      ipcRenderer.invoke("plugins:setStatus", readArg("--ygg-project-id"), scope, id, status),
    delete: (scope: PluginScope, id: string): Promise<void> =>
      ipcRenderer.invoke("plugins:delete", readArg("--ygg-project-id"), scope, id),
    /** Estudio's Ajustes tab — see main/plugins.ts's updatePluginManifest. */
    updateManifest: (scope: PluginScope, id: string, patch: PluginManifestPatch): Promise<PluginRecord> =>
      ipcRenderer.invoke("plugins:updateManifest", readArg("--ygg-project-id"), scope, id, patch),
    listFiles: (scope: PluginScope, id: string): Promise<PluginFileEntry[]> =>
      ipcRenderer.invoke("plugins:listFiles", readArg("--ygg-project-id"), scope, id),
    lintPermissions: (scope: PluginScope, id: string): Promise<PermissionLint> =>
      ipcRenderer.invoke("plugins:lintPermissions", readArg("--ygg-project-id"), scope, id),
    /** A claude/agy terminal session called one of this plugin's declared tools (via the plugins MCP tool → paneControlServer.ts) — PluginToolRuntime.tsx answers by calling the matching headless PluginFrame's callTool() and replying with toolCallResult. */
    onToolCallRequest: (
      handler: (payload: { callId: string; scope: PluginScope; id: string; tool: string; params: unknown }) => void,
    ): (() => void) => {
      const listener = (
        _event: IpcRendererEvent,
        payload: { callId: string; scope: PluginScope; id: string; tool: string; params: unknown },
      ) => handler(payload);
      ipcRenderer.on("plugins:toolCallRequest", listener);
      return () => ipcRenderer.removeListener("plugins:toolCallRequest", listener);
    },
    toolCallResult: (callId: string, ok: boolean, resultOrError: unknown): Promise<void> =>
      ipcRenderer.invoke("plugins:toolCallResult", callId, ok, resultOrError),
  },
  /** ygg.panes.* (a "panes"-permission plugin, pluginHost.ts) — same underlying create/write/list as the panes MCP tool (paneControlServer.ts), called directly instead of over its loopback HTTP server since this preload's own IPC already runs in the same process. */
  panes: {
    list: (): Promise<PaneSummary[]> => ipcRenderer.invoke("panes:list", readArg("--ygg-project-id")),
    create: (spec: CreatePaneSpec): Promise<{ id: string }> =>
      ipcRenderer.invoke("panes:create", readArg("--ygg-project-id"), spec),
    write: (id: string, text: string, pressEnter?: boolean): Promise<void> =>
      ipcRenderer.invoke("panes:write", readArg("--ygg-project-id"), id, text, pressEnter),
  },
  editors: {
    /** An office tool call (agent) wants something done in an open editor; answer with reply(). */
    onRequest: (handler: (req: { callId: string; kind: string; op: string; params: Record<string, unknown> }) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, req: { callId: string; kind: string; op: string; params: Record<string, unknown> }) => handler(req);
      ipcRenderer.on("editors:request", listener);
      return () => ipcRenderer.removeListener("editors:request", listener);
    },
    reply: (callId: string, ok: boolean, payload: unknown): Promise<void> => ipcRenderer.invoke("editors:reply", callId, ok, payload),
  },
  office: {
    sheetLoad: (relativePath: string): Promise<{ snapshot: unknown; lossy: string[] }> => ipcRenderer.invoke("office:sheetLoad", readArg("--ygg-project-id"), relativePath),
    sheetSave: (relativePath: string, snapshot: unknown): Promise<void> =>
      ipcRenderer.invoke("office:sheetSave", readArg("--ygg-project-id"), relativePath, snapshot),
    docLoad: (relativePath: string): Promise<{ model: unknown; lossy: string[] }> => ipcRenderer.invoke("office:docLoad", readArg("--ygg-project-id"), relativePath),
    docSave: (relativePath: string, model: unknown): Promise<void> => ipcRenderer.invoke("office:docSave", readArg("--ygg-project-id"), relativePath, model),
    docSaveCopy: (relativePath: string, model: unknown): Promise<string> => ipcRenderer.invoke("office:docSaveCopy", readArg("--ygg-project-id"), relativePath, model),
    docCreate: (relativePath: string, model: unknown): Promise<void> => ipcRenderer.invoke("office:docCreate", readArg("--ygg-project-id"), relativePath, model),
    deckLoad: (relativePath: string): Promise<{ deck: unknown; lossy: string[] }> => ipcRenderer.invoke("office:deckLoad", readArg("--ygg-project-id"), relativePath),
    deckSave: (relativePath: string, deck: unknown): Promise<void> => ipcRenderer.invoke("office:deckSave", readArg("--ygg-project-id"), relativePath, deck),
    deckSaveCopy: (relativePath: string, deck: unknown): Promise<string> => ipcRenderer.invoke("office:deckSaveCopy", readArg("--ygg-project-id"), relativePath, deck),
    deckCreate: (relativePath: string, deck: unknown): Promise<void> => ipcRenderer.invoke("office:deckCreate", readArg("--ygg-project-id"), relativePath, deck),
    sheetBaseline: (relativePath: string, snapshot: unknown): Promise<void> =>
      ipcRenderer.invoke("office:sheetBaseline", readArg("--ygg-project-id"), relativePath, snapshot),
    sheetSaveCopy: (relativePath: string, snapshot: unknown): Promise<string> =>
      ipcRenderer.invoke("office:sheetSaveCopy", readArg("--ygg-project-id"), relativePath, snapshot),
    sheetCreate: (relativePath: string, rows?: Array<Array<string | number | boolean | null>>): Promise<void> =>
      ipcRenderer.invoke("office:sheetCreate", readArg("--ygg-project-id"), relativePath, rows),
  },
  files: {
    /** Copies files/folders pasted from Finder/Explorer (absolute OS paths) into destRelativePath inside the project. */
    importExternal: (destRelativePath: string, sourcePaths: string[]): Promise<ImportFilesResult> =>
      ipcRenderer.invoke("files:importExternal", readArg("--ygg-project-id"), destRelativePath, sourcePaths),
    /** Electron 32+ removed File.path — this is the replacement, only callable from preload/main, not plain renderer JS. */
    getPathForFile: (file: File): string => webUtils.getPathForFile(file),
    /** Native OS file/folder picker — always returns real absolute paths, unlike a clipboard paste (see main/clipboardFiles.ts). */
    pickToImport: (): Promise<string[]> => ipcRenderer.invoke("files:pickToImport"),
    /** Opens relativePath in the OS's default app for that file type — for file kinds FileViewer.tsx can't render inline. */
    /** ygg-file:// URL (fileProtocol.ts) for a project-relative path — streamed from disk, no size cap; siblings of the file resolve relative to it. */
    fileUrl: (relativePath: string): string =>
      `ygg-file://f/${encodeURIComponent(readArg("--ygg-project-id") ?? "")}/${relativePath
        .split(/[\\/]/)
        .map(encodeURIComponent)
        .join("/")}`,
    openExternal: (relativePath: string): Promise<void> =>
      ipcRenderer.invoke("files:openExternal", readArg("--ygg-project-id"), relativePath),
    /** Absolute path of a project-relative one (confined to the project) — what gets written into a terminal. */
    absolutePath: (relativePath: string): Promise<string> =>
      ipcRenderer.invoke("files:absolutePath", readArg("--ygg-project-id"), relativePath),
    /** Stores an image in `assets/` next to the note and returns its address relative to the note. */
    saveAsset: (noteRelativePath: string, fileName: string, data: ArrayBuffer): Promise<{ src: string }> =>
      ipcRenderer.invoke("files:saveAsset", readArg("--ygg-project-id"), noteRelativePath, fileName, new Uint8Array(data)),
    /** Native picker for the chat's attach button; paths outside the project come back as `external`. */
    pickToAttach: (): Promise<Array<{ relativePath: string; type: "file" | "directory"; external?: true }>> =>
      ipcRenderer.invoke("files:pickToAttach", readArg("--ygg-project-id")),
    /** Files dropped from the OS on the composer. The paths are resolved here: page code can't make one up. */
    attachDropped: (files: File[]): Promise<Array<{ relativePath: string; type: "file" | "directory"; external?: true }>> =>
      ipcRenderer.invoke("files:attachDropped", readArg("--ygg-project-id"), files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
    /** Text of an `external` attachment, ready to go with the message. */
    readAttachment: (path: string): Promise<string> => ipcRenderer.invoke("files:readAttachment", path),
  },
  clipboard: {
    /** Reads file/folder paths off the OS clipboard after a Finder Copy (see main/clipboardFiles.ts) — macOS only for now. */
    readFilePaths: (): Promise<string[]> => ipcRenderer.invoke("clipboard:readFilePaths"),
    /** Copies project files/folders to the OS clipboard the way a file manager's Copy does. */
    writeFilePaths: (relativePaths: string[]): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("clipboard:writeFilePaths", readArg("--ygg-project-id"), relativePaths),
  },
    dialog: {
      openDirectory: (): Promise<string | null> => ipcRenderer.invoke("dialog:openDirectory"),
    },
  whisper: {
    getSettings: (): Promise<WhisperSettings> => ipcRenderer.invoke("whisper:getSettings"),
    saveSettings: (settings: WhisperSettings): Promise<void> => ipcRenderer.invoke("whisper:saveSettings", settings),
    pickBinary: (): Promise<string | null> => ipcRenderer.invoke("whisper:pickBinary"),
    findBundledBinary: (backend: WhisperBackend): Promise<string | null> =>
      ipcRenderer.invoke("whisper:findBundledBinary", backend),
    listModels: (): Promise<WhisperModelName[]> => ipcRenderer.invoke("whisper:listModels"),
    listDownloaded: (modelsDir: string): Promise<string[]> => ipcRenderer.invoke("whisper:listDownloaded", modelsDir),
    isDownloaded: (modelsDir: string, name: string): Promise<boolean> =>
      ipcRenderer.invoke("whisper:isDownloaded", modelsDir, name),
    download: (modelsDir: string, name: string): Promise<void> =>
      ipcRenderer.invoke("whisper:download", modelsDir, name),
    deleteModel: (modelsDir: string, name: string): Promise<void> =>
      ipcRenderer.invoke("whisper:deleteModel", modelsDir, name),
    transcribe: (audio: ArrayBuffer, settings: WhisperSettings): Promise<string> =>
      ipcRenderer.invoke("whisper:transcribe", audio, settings),
    onDownloadProgress: (handler: (payload: { name: string; fraction: number }) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, payload: { name: string; fraction: number }) => handler(payload);
      ipcRenderer.on("whisper:downloadProgress", listener);
      return () => ipcRenderer.removeListener("whisper:downloadProgress", listener);
    },
  },
  stt: {
    getSettings: (): Promise<SttSettings> => ipcRenderer.invoke("stt:getSettings"),
    saveSettings: (settings: SttSettings): Promise<void> => ipcRenderer.invoke("stt:saveSettings", settings),
    transcribeCloud: (audio: ArrayBuffer, settings: SttCloudSettings): Promise<string> =>
      ipcRenderer.invoke("stt:transcribeCloud", audio, settings),
  },
  tts: {
    getSettings: (): Promise<TtsSettings> => ipcRenderer.invoke("tts:getSettings"),
    saveSettings: (settings: TtsSettings): Promise<void> => ipcRenderer.invoke("tts:saveSettings", settings),
  },
  settingsTransfer: {
    exportSettings: (workspaceRoot: string | null, includeSecrets: boolean, includeDashboard: boolean): Promise<{ path: string } | null> =>
      ipcRenderer.invoke("settings:export", workspaceRoot, includeSecrets, includeDashboard),
    /** Applies a reviewed Dashboard import; `planId` comes from importSettings. */
    applyDashboard: (planId: string, choices: DashboardImportChoices): Promise<DashboardImportResult> =>
      ipcRenderer.invoke("dashboard:applyImport", planId, choices),
    importSettings: (): Promise<{
      path: string;
      desktopKeys: string[];
      gateway: Record<string, unknown> | null;
      warnings: string[];
      dashboard: DashboardImportPreview | null;
    } | null> => ipcRenderer.invoke("settings:import"),
  },
  /** Sharing a complemento as a file (main/complementoPackage.ts). The window only sees summaries. */
  packages: {
    exportComplemento: (scope: PluginScope, id: string): Promise<PackageExportResult> =>
      ipcRenderer.invoke("package:export", readArg("--ygg-project-id"), scope, id),
    open: (): Promise<PackageOpenResult> => ipcRenderer.invoke("package:open", readArg("--ygg-project-id")),
    install: (planId: string, choices: PackageInstallChoices): Promise<PackageInstallResult> => ipcRenderer.invoke("package:install", planId, choices),
    installs: (): Promise<PackageInstallEntry[]> => ipcRenderer.invoke("package:installs"),
    communityList: (): Promise<PackageAnswer<CommunityEntry[]>> => ipcRenderer.invoke("package:communityList"),
    communityThemes: (): Promise<PackageAnswer<CommunityThemeEntry[]>> => ipcRenderer.invoke("package:communityThemes"),
    communityTheme: (id: string): Promise<PackageAnswer<SavedTheme>> => ipcRenderer.invoke("package:communityTheme", id),
    communityReview: (id: string): Promise<PackageAnswer<CommunityReview>> => ipcRenderer.invoke("package:communityReview", readArg("--ygg-project-id"), id),
    uninstall: (dir: string, force: boolean): Promise<PackageUninstallResult> => ipcRenderer.invoke("package:uninstall", dir, force),
  },
  roles: {
    listCustom: (): Promise<CustomRole[]> => ipcRenderer.invoke("roles:listCustom"),
    saveCustom: (role: { label: string; summary?: string; systemPrompt: string }): Promise<CustomRole[]> =>
      ipcRenderer.invoke("roles:saveCustom", role),
    deleteCustom: (id: string): Promise<CustomRole[]> => ipcRenderer.invoke("roles:deleteCustom", id),
  },
  flowTemplates: {
    listCustom: (): Promise<CustomFlowTemplate[]> => ipcRenderer.invoke("flowTemplates:listCustom"),
    saveCustom: (template: { label: string; summary?: string; prompt: string }): Promise<CustomFlowTemplate[]> =>
      ipcRenderer.invoke("flowTemplates:saveCustom", template),
    deleteCustom: (id: string): Promise<CustomFlowTemplate[]> => ipcRenderer.invoke("flowTemplates:deleteCustom", id),
  },
  onboarding: {
    getState: (): Promise<OnboardingState> => ipcRenderer.invoke("onboarding:getState"),
    save: (settings: OnboardingSettings): Promise<OnboardingSettings> => ipcRenderer.invoke("onboarding:save", settings),
    detectClis: (): Promise<DetectedCli[]> => ipcRenderer.invoke("onboarding:detectClis"),
    detectOllama: (): Promise<OllamaStatus> => ipcRenderer.invoke("onboarding:detectOllama"),
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke("onboarding:openExternal", url),
  },
  ide: {
    listCatalog: (): Promise<IdeCatalogEntry[]> => ipcRenderer.invoke("ide:listCatalog"),
    detectInstalled: (): Promise<DetectedIde[]> => ipcRenderer.invoke("ide:detectInstalled"),
    getSettings: (): Promise<IdeSettings> => ipcRenderer.invoke("ide:getSettings"),
    saveSettings: (settings: IdeSettings): Promise<void> => ipcRenderer.invoke("ide:saveSettings", settings),
    pickCustomPath: (): Promise<string | null> => ipcRenderer.invoke("ide:pickCustomPath"),
    /** Opens the current project window's project in the configured IDE — see readArg("--ygg-project-id"). `opened: false` (unconfigured, or the configured IDE vanished) means the caller should fall back to Settings → IDE. */
    openProject: (): Promise<OpenIdeResult> => ipcRenderer.invoke("ide:openProject", readArg("--ygg-project-id")),
    /** Opens a project-relative path (typically a folder from the file tree) in the configured IDE. Same `opened: false` fallback semantics as openProject. */
    openPath: (relativePath: string): Promise<OpenIdeResult> =>
      ipcRenderer.invoke("ide:openPath", readArg("--ygg-project-id"), relativePath),
    /** Opens a project-relative file in Blender (configured or autodetected); `opened: false` carries an error telling the user where to set the path. */
    openInBlender: (relativePath: string): Promise<{ opened: boolean; error?: string }> =>
      ipcRenderer.invoke("ide:openInBlender", readArg("--ygg-project-id"), relativePath),
    /** The blender executable currently in effect (configured or autodetected), or null. */
    detectBlender: (): Promise<string | null> => ipcRenderer.invoke("ide:detectBlender"),
    /** Opens a project-relative folder in the OS file explorer, or (for a file) its containing folder with the file selected. */
    revealPath: (relativePath: string, isDir: boolean): Promise<{ opened: boolean; error?: string }> =>
      ipcRenderer.invoke("ide:revealPath", readArg("--ygg-project-id"), relativePath, isDir),
    /** Resolves a path printed in a terminal (absolute, ~/…, or relative to `cwd`/the project) to what exists on disk, or null. Only stats. */
    resolveTerminalPath: (
      raw: string,
      cwd: string | null,
    ): Promise<{ abs: string; kind: "file" | "directory"; insideProject: boolean; relativePath?: string } | null> =>
      ipcRenderer.invoke("paths:resolve", readArg("--ygg-project-id"), raw, cwd),
    /** Shows any existing absolute path in the OS file explorer (selected, never opened/executed). */
    revealAbsolutePath: (abs: string): Promise<{ opened: boolean; error?: string }> =>
      ipcRenderer.invoke("paths:reveal", abs),
  },
  catalog: {
    list: (type: CatalogType): Promise<CatalogResult<CatalogEntry[]>> => ipcRenderer.invoke("catalog:list", type),
    /** Downloads a component and says what installing it would change; main keeps the reviewed copy. */
    preview: (type: CatalogType, id: string): Promise<CatalogResult<CatalogPreview>> =>
      ipcRenderer.invoke("catalog:preview", readArg("--ygg-project-id"), type, id),
    /** Asks the reviewed remote MCP server for its tool list; no keys are sent and no tool is run. */
    probe: (planId: string): Promise<CatalogResult<CatalogProbeResult>> => ipcRenderer.invoke("catalog:probe", readArg("--ygg-project-id"), planId),
    install: (planId: string, accepted: boolean, replaceExisting: boolean): Promise<CatalogResult<void>> =>
      ipcRenderer.invoke("catalog:install", readArg("--ygg-project-id"), planId, accepted, replaceExisting),
    /** Keeps a reviewed agent as an Agent Flow role, without installing it. */
    saveRole: (planId: string, accepted: boolean): Promise<CatalogResult<void>> =>
      ipcRenderer.invoke("catalog:saveRole", readArg("--ygg-project-id"), planId, accepted),
    variables: (): Promise<CatalogResult<CatalogVariables>> => ipcRenderer.invoke("catalog:variables", readArg("--ygg-project-id")),
    /** Saves a value for this project (empty deletes it). Values are never sent back. */
    setVariable: (name: string, value: string): Promise<CatalogResult<void>> =>
      ipcRenderer.invoke("catalog:setVariable", readArg("--ygg-project-id"), name, value),
    installed: (): Promise<CatalogResult<CatalogInstalled[]>> => ipcRenderer.invoke("catalog:installed", readArg("--ygg-project-id")),
    remove: (type: CatalogType, id: string): Promise<CatalogResult<{ kept: string[] }>> =>
      ipcRenderer.invoke("catalog:remove", readArg("--ygg-project-id"), type, id),
    /** A `yggdrasil://catalog/…` link asked this window to show that community item (main/catalogDeepLink.ts). */
    onOpenRequest: (handler: (link: CatalogLink) => void): (() => void) => {
      const listener = (_event: IpcRendererEvent, link: CatalogLink) => handler(link);
      ipcRenderer.on("catalog:openRequest", listener);
      return () => ipcRenderer.removeListener("catalog:openRequest", listener);
    },
    /** The link that arrived while this window was still loading, once. */
    takePendingOpen: (): Promise<CatalogLink | null> => ipcRenderer.invoke("catalog:takePendingOpen"),
  },
  skills: {
    /** Project, user and installed-plugin skills Claude Code would see for this project window. */
    list: (): Promise<SkillInfo[]> => ipcRenderer.invoke("skills:list", readArg("--ygg-project-id")),
    /** Opens a listed SKILL.md in the default app, or (reveal) shows it in the file explorer. */
    open: (skillPath: string, reveal: boolean): Promise<{ opened: boolean; error?: string }> =>
      ipcRenderer.invoke("skills:open", readArg("--ygg-project-id"), skillPath, reveal),
    /** Creates .claude/skills/<name>/SKILL.md in this project from a starter template. */
    create: (name: string, description: string): Promise<{ ok: true; path: string } | { ok: false; error: string }> =>
      ipcRenderer.invoke("skills:create", readArg("--ygg-project-id"), name, description),
  },
  automation: {
    getPermissions: (): Promise<DesktopPermissions> => ipcRenderer.invoke("automation:getPermissions"),
    requestPermission: (kind: PermissionKind): Promise<void> => ipcRenderer.invoke("automation:requestPermission", kind),
    getSettings: (): Promise<AutomationSettings> => ipcRenderer.invoke("automation:getSettings"),
    saveSettings: (settings: AutomationSettings): Promise<void> => ipcRenderer.invoke("automation:saveSettings", settings),
  },
  sync: {
    getSettings: (): Promise<SyncSettings> => ipcRenderer.invoke("sync:getSettings"),
    saveSettings: (settings: SyncSettings): Promise<void> => ipcRenderer.invoke("sync:saveSettings", settings),
    createShare: (ref: ResourceRef): Promise<{ shareId: string }> => ipcRenderer.invoke("sync:createShare", ref),
    createInvite: (ref: ResourceRef, role: SharedResourceRole, expiresInHours?: number): Promise<{ code: string }> =>
      ipcRenderer.invoke("sync:createInvite", ref, role, expiresInHours),
    redeemInvite: (code: string, memberName: string, ref: ResourceRef): Promise<unknown> =>
      ipcRenderer.invoke("sync:redeemInvite", code, memberName, ref),
    listMyShares: (): Promise<MyShareSummary[]> => ipcRenderer.invoke("sync:listMyShares"),
    getResourceStatus: (ref: ResourceRef): Promise<ResourceStatus> => ipcRenderer.invoke("sync:getResourceStatus", ref),
    push: (ref: ResourceRef): Promise<PushResult> => ipcRenderer.invoke("sync:push", ref),
    pull: (ref: ResourceRef): Promise<PullResult> => ipcRenderer.invoke("sync:pull", ref),
    resolveConflict: (ref: ResourceRef, choice: "keep-mine" | "take-theirs"): Promise<PullResult> =>
      ipcRenderer.invoke("sync:resolveConflict", ref, choice),
    createWebLink: (ref: ResourceRef, email: string, role: SharedResourceRole): Promise<{ url: string; keyHash: string }> =>
      ipcRenderer.invoke("sync:createWebLink", ref, email, role),
    listMembers: (ref: ResourceRef): Promise<ShareMember[]> => ipcRenderer.invoke("sync:listMembers", ref),
    revokeMember: (ref: ResourceRef, memberKeyHash: string): Promise<void> =>
      ipcRenderer.invoke("sync:revokeMember", ref, memberKeyHash),
    refreshWebBundle: (ref: ResourceRef): Promise<void> => ipcRenderer.invoke("sync:refreshWebBundle", ref),
  },
  phoneLink: {
    devices: (): Promise<Array<{ id: string; name: string; createdAt: string; revokedAt?: string }>> => ipcRenderer.invoke("phoneLink:devices"),
    issueDevice: (name: string): Promise<{ id: string; key: string; desktopId: string }> => ipcRenderer.invoke("phoneLink:issueDevice", name),
    revokeDevice: (id: string): Promise<Array<{ id: string; name: string; createdAt: string; revokedAt?: string }>> =>
      ipcRenderer.invoke("phoneLink:revokeDevice", id),
    sharedKeyPhones: (): Promise<Array<{ deviceId: string; lastSeen: number }>> => ipcRenderer.invoke("phoneLink:sharedKeyPhones"),
    pairOnly: (): Promise<boolean> => ipcRenderer.invoke("phoneLink:pairOnly"),
    setPairOnly: (value: boolean): Promise<boolean> => ipcRenderer.invoke("phoneLink:setPairOnly", value),
    get: (): Promise<PhoneLinkInfo> => ipcRenderer.invoke("phoneLink:get"),
    save: (input: { hubUrl?: string; hubKey?: string; publish?: boolean; localLink?: boolean }): Promise<PhoneLinkInfo> =>
      ipcRenderer.invoke("phoneLink:save", input),
    localQr: (): Promise<string> => ipcRenderer.invoke("phoneLink:localQr"),
    publishNow: (): Promise<PhoneLinkInfo> => ipcRenderer.invoke("phoneLink:publishNow"),
    qr: (): Promise<string> => ipcRenderer.invoke("phoneLink:qr"),
    checkUrl: (hubUrl: string): Promise<HubUrlCheck> => ipcRenderer.invoke("phoneLink:checkUrl", hubUrl),
    generateKey: (): Promise<string> => ipcRenderer.invoke("phoneLink:generateKey"),
    test: (input: { hubUrl: string; hubKey: string }): Promise<HubTestResult> => ipcRenderer.invoke("phoneLink:test", input),
  },
};

contextBridge.exposeInMainWorld("yggdrasil", api);

export type YggdrasilPreloadApi = typeof api;
export type PackageInstallResult = { ok: true; entry: PackageInstallEntry } | { ok: false; error: string };
export type PackageUninstallResult = { removed: true } | { removed: false; changed: string[]; unknown?: true };
export type PackageAnswer<T> = { ok: true; value: T } | { ok: false; error: string; code?: string; params?: Record<string, string | number> };
