import type { ConfigShape } from "@yggdrasil/ui-kit/types";
export type {
  ChatDeltaPayload,
  ChatFinalPayload,
  TurnEndPayload,
  ToolExecutePayload,
  ToolApprovalRequestedPayload,
  ToolApprovalResolvedPayload,
  ApprovalMode,
  ApprovalModeChangedPayload,
  AgentInfo,
  EngineInfo,
  EngineUsagePayload,
  CreateAgentResult,
  GetAgentResult,
  ProviderModelInfo,
  ProviderInfo,
  SessionInfo,
  ConfigAgent,
  ConfigProvider,
  ConfigMcpServer,
  ConfigShape,
  ProviderFieldSource,
  ProviderSources,
  ConfigGetResult,
  CustomRole,
} from "@yggdrasil/ui-kit/types";

// Ad hoc RPC/event payload types for whatever this renderer calls, mirroring
// web-console's convention (no shared, type-safe RPC registry — see
// @yggdrasil/client-web's README). Subset ported from app-tui's
// src/client/types.ts, the fullest existing description of these shapes.

export type ChatSendParams = {
  message: string;
  channelId?: string;
  accountId?: string;
  senderId?: string;
  sessionKey?: string;
  agentId?: string;
};

export type ChatSendResult = {
  sessionKey: string;
  reply: string;
  harnessId: string;
};

export type TurnStartPayload = {
  sessionKey: string;
  agentId: string;
  harnessId: string;
};

/** Claude Code's own session (5h) / weekly (7d) rate-limit usage — see statuslineBridge.ts and paneControlServer.ts's /statusline route. */
export type RateLimitWindow = { usedPercentage: number; resetsAt: number };
export type RateLimitsPayload = { fiveHour?: RateLimitWindow; sevenDay?: RateLimitWindow };

/** Mirrors main/attention.ts: a claude pane's attention state (absent = nothing pending). */
export type AttentionStatus = "working" | "waiting" | "done";
export type PaneAttention = { status: AttentionStatus; since: number; message?: string };

/** Mirrors main/paneQueue.ts: a message waiting for a busy claude pane's turn to end. */
export type QueueSource =
  | { kind: "app" }
  | { kind: "remote" }
  | { kind: "orchestrator"; paneId: string }
  | { kind: "review" }
  | { kind: "browser" }
  | { kind: "workspace"; from?: string }
  | { kind: "plugin" };
export type QueuedMessage = { id: string; text: string; source: QueueSource; createdAt: number; sourceLabel?: string };
export type PaneQueueView = { items: QueuedMessage[]; paused: boolean };
export type SubmitResult = { queued: boolean; position?: number };

/** Mirrors main/codeComments.ts: a review comment on a line range of a diff or a file. */
export type CodeCommentStatus = "idle" | "sent" | "done";
export type CodeCommentSide = "modified" | "original";
export type CodeComment = {
  id: string;
  /** Relative to the repo/worktree root. */
  path: string;
  side: CodeCommentSide;
  startLine: number;
  endLine: number;
  snippet: string;
  commitSha?: string;
  comment: string;
  createdAt: number;
  status: CodeCommentStatus;
  sentTo?: string;
};
export type NewCodeComment = Pick<CodeComment, "path" | "side" | "startLine" | "endLine" | "snippet" | "commitSha" | "comment">;
/** Where a project path lives, git-wise (main/codeCommentsHost.ts). */
export type RepoLocation = { root: string; path: string; label: string };
export type CodeCommentTarget = { kind: "pane"; paneId: string; name?: string } | { kind: "new"; command: string; label: string };
export type CodeCommentTargets = {
  panes: Array<{ id: string; title: string; command?: string; cwd?: string }>;
  providers: Array<{ id: string; label: string; command: string }>;
};

export type CreateAgentParams = {
  id: string;
  label?: string;
  systemPrompt?: string;
  provider?: string;
  model?: string;
  tools?: { allow?: string[] };
  scope: "local" | "global";
};

export type UpdateAgentParams = {
  id: string;
  label?: string;
  systemPrompt?: string;
  provider?: string;
  model?: string;
  tools?: { allow?: string[] };
  scope: "local" | "global";
};

export type GetAgentParams = { id: string; scope: "local" | "global" };

export type SessionRecord = {
  sessionKey: string;
  title?: string;
  // The tool and engine fields are what ui-kit's historyMessages rebuilds the cards from.
  messages: Array<{
    role: string;
    content: string;
    timestamp?: number;
    name?: string;
    tool_call_id?: string;
    tool_calls?: Array<{ id: string; name: string; arguments: string }>;
    toolStatus?: "ok" | "error";
    agentRun?: unknown;
  }>;
};

export type HarnessInfo = { id: string; label: string };

export type McpServerStatus = {
  id: string;
  state?: "connecting" | "connected" | "error" | "stopped";
  autoStart?: boolean;
  connected: boolean;
  toolCount: number;
  tools: string[];
  error?: string;
};

/** Result of `mcp.test`: a server config tried without saving it. */
export type McpTestResult = {
  ok: boolean;
  toolCount: number;
  tools: string[];
  durationMs: number;
  error?: string;
};

export type ConfigPatchResult = {
  ok: true;
  path: string;
  requiresRestart: boolean;
  config: ConfigShape;
};

export type FsEntry = { name: string; type: "directory" | "file" | "other" };

export type FsListResult = { path: string; entries: FsEntry[]; truncated?: boolean };

export type FsReadResult = { path: string; content: string; truncated: boolean; totalLength?: number };

/** LLM-context-appropriate plain text (PDF text-extracted, everything else same as fs.read) — see useAttachments.ts's resolveAttachments. */
export type FsReadDocumentTextResult = { path: string; content: string; truncated: boolean; totalLength?: number };

export type FsReadBinaryResult = { path: string; base64: string; truncated: boolean; totalBytes: number };

export type FsSearchEntry = { relativePath: string; type: "file" | "directory" };

export type FsSearchResult = { entries: FsSearchEntry[] };

export type FsWriteParams = { relativePath: string; content: string };

export type FsMkdirParams = { relativePath: string };

export type FsRenameParams = { fromRelativePath: string; toRelativePath: string };

export type FsDeleteParams = { relativePath: string };

export type FsMutationResult = { ok: true; path: string };

// Mirrors gateway/src/fs-methods.ts's git.status/git.diff result shapes.
export type GitFileStatus = "modified" | "added" | "deleted" | "renamed" | "untracked" | "unmerged";
export type GitFileEntry = { path: string; status: GitFileStatus };
export type GitStatusResult = { isRepo: boolean; branch?: string; files: GitFileEntry[] };

// Main-process whisper concepts (packages/app-desktop/src/main/whisper.ts,
// whisperSettings.ts) — mirrored here structurally, same convention as
// ProjectRecord/PaneNode above (main and renderer keep separate copies
// rather than importing across the Electron process boundary).
export type WhisperModelName = "tiny.en" | "tiny" | "base.en" | "base" | "small.en" | "small" | "medium.en" | "medium";

export type WhisperBackend = "cpu" | "gpu";

export type WhisperSettings = {
  binaryPath: string;
  modelsDir: string;
  model: string;
  language: string;
  backend: WhisperBackend;
};

// Mirrors main/claudePaneSettings.ts (main and renderer keep separate
// tsconfigs). "inherit" = pass nothing; the pane uses ~/.claude/settings.json.
/** Mirrors main/claudePaneSettings.ts UserMcpChoice: user-scope MCP servers a claude pane loads. */
export type UserMcpChoice = { mode: "all" | "none" | "pick"; allowed: string[]; known?: string[] };
export type UserMcpServer = { name: string; kind: "local" | "remote" };

export type ClaudePaneSettings = {
  caveman: "inherit" | "full" | "lite" | "ultra" | "off";
  advisor: "inherit" | "off" | "model";
  advisorModel: string;
  promptSuggestions: "inherit" | "on" | "off";
  extraSettings: string;
  userMcp: UserMcpChoice;
  attention: { enabled: boolean; notifyWaiting: boolean; notifyDone: boolean; holdMessages: boolean };
};

// Mirrors main/whisperSettings.ts's STT cloud dispatcher.
export type SttCloudProvider = "openai" | "replicate" | "custom";

export type SttCloudSettings = {
  provider: SttCloudProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
};

export type SttSource = "local" | "cloud";

export type SttSettings = {
  source: SttSource;
  cloud: SttCloudSettings;
};

// Mirrors main/ttsSettings.ts — same "main and renderer keep separate
// copies" convention as WhisperSettings/SttSettings above.
export type TtsSettings = {
  enabled: boolean;
  voiceId: string;
  apiToken: string;
};

// Mirrors main/flowTemplates.ts's CustomFlowTemplate — same shape as
// CustomRole above by coincidence, different audience (AgentTemplatePicker's
// team-node initial prompt, not AgentManager's standalone systemPrompt);
// kept as a separate type/store, never merged with CustomRole.
export type CustomFlowTemplate = {
  id: string;
  label: string;
  summary?: string;
  prompt: string;
  source?: { id: string; repo: string; commit: string };
};

// Mirrors main/ideSettings.ts — same "main and renderer keep separate
// copies" convention as WhisperSettings/SttSettings above.
export type IdeCatalogEntry = { id: string; label: string };

// Mirrors main/skills.ts.
export type SkillInfo = {
  name: string;
  description: string;
  scope: "project" | "user" | "plugin";
  /** Plugin id (`name@marketplace`) for scope "plugin". */
  plugin?: string;
  /** Absolute path to the SKILL.md file. */
  path: string;
};

export type CliId = "claude" | "antigravity" | "omp" | "copilot";

export type DetectedCli = {
  id: CliId;
  label: string;
  command: string;
  installUrl?: string;
  installed: boolean;
  version?: string;
  path?: string;
};

export type OllamaStatus = { installed: boolean; running: boolean; models: string[] };

/** Mirrors main/bootState.ts: a project window's startup progress (window-first boot). */
export type BootStageId = "settings" | "plugins" | "folder" | "gateway" | "agents" | "connect";
export type BootStage = { id: BootStageId; state: "pending" | "active" | "done" | "failed"; ms?: number };
export type BootSnapshot = {
  kind: "launch" | "project";
  stages: BootStage[];
  gateway: { url: string; lanUrl: string } | null;
  error: { message: string; detail?: string } | null;
};

export type OnboardingUsage = "cli" | "api" | "local";

export type OnboardingSettings = {
  completedAt: string | null;
  version: number;
  language: string | null;
  /** null = the user never chose, so no CLI is filtered out. */
  enabledHarnesses: CliId[] | null;
  usage: OnboardingUsage[];
  showAllClis: boolean;
  /** What the wizard calls the user; null = never given. */
  userName: string | null;
};

export type OnboardingState = { settings: OnboardingSettings; autoOpen: boolean };

export type DetectedIde = {
  id: string;
  label: string;
  installed: boolean;
  launchKind?: "cli" | "app";
  launchPath?: string;
};

export type IdeSettings = {
  configuredId: string | null;
  customLabel?: string;
  customPath?: string;
  blenderPath?: string;
};

export type OpenIdeResult = { opened: boolean; error?: string };

// Mirrors main/automation/types.ts / main/automationSettings.ts — same
// "main and renderer keep separate copies" convention as above.
export type PermissionState = "granted" | "denied" | "not-determined" | "restricted" | "unsupported";
export type DesktopPermissions = { screen: PermissionState; accessibility: PermissionState };
export type PermissionKind = "screen" | "accessibility";
export type AutomationSettings = { paused: boolean };

// Mirrors main/syncSettings.ts / main/sharedResources.ts / main/syncEngine.ts
// — same "main and renderer keep separate copies" convention as above.
export type SyncSettings = { serverUrl?: string; ownerApiKey?: string; ownerName?: string };

export type SharedResourceType = "plugin-storage-key" | "notes-file";
export type SharedResourceRole = "edit" | "view";

export type ResourceRef =
  | { resourceType: "notes-file"; projectId: string; relativePath: string }
  | { resourceType: "plugin-storage-key"; projectId: string; scope: PluginScope; pluginId: string; storageKey: string };

export type ResourceStatus =
  | { shared: false }
  | { shared: true; shareId: string; role: SharedResourceRole; localVersion: number; conflict: boolean; isOwner: boolean };

/** One person with access to a share — `kind: "web"` is a browser link (gated by `email`), `"app"` redeemed an invite code in the desktop app. */
export type ShareMember = {
  keyHash: string;
  name: string;
  email: string | null;
  role: SharedResourceRole;
  kind: "app" | "web";
  invitedAt: number;
};

export type PushResult =
  | { ok: true; version: number }
  | { ok: false; conflict: true; currentVersion: number }
  | { ok: false; error: string };

export type PullResult = { ok: true } | { ok: false; error: string };

export type MyShareSummary = {
  id: string;
  resourceType: SharedResourceType;
  resourceKey: string;
  role: SharedResourceRole;
  version: number;
  memberCount: number;
};

// Mirrors context-memory-db's IndexProgress — payload of the
// "project_index.progress" gateway event (see gateway/src/server.ts),
// consumed by SessionSidebar.tsx's "Indx" button progress bar.
export type IndexProgress = { processed: number; total: number };

/** `external` ones are outside the project and carry an absolute path in `relativePath`. */
export type Attachment = { relativePath: string; type: "file" | "directory"; external?: true };

// Electron main-process concept (packages/app-desktop/src/main/projects.ts),
// not a gateway RPC shape — mirrored here for the renderer/preload side.
export type ProjectRecord = {
  id: string;
  name: string;
  path: string;
  createdAt: number;
  lastOpenedAt: number;
  color: string | null;
};

// Electron main-process concept (packages/app-desktop/src/main/terminalLayout.ts),
// mirrored here structurally (not imported — main/renderer types are kept as
// separate copies throughout this app, see ProjectRecord above). Layout only:
// which panes exist, their split-tree shape/sizes, title, and creation-time
// cwd — never a live pty handle.
export type PaneNode =
  | {
      type: "leaf";
      id: string;
      title: string;
      cwd: string;
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      yggdrasilAgentId?: string;
      flowNodeId?: string;
      /** yggdrasilAgentId only — join this exact session instead of a fresh TUI one (Agent Flow "Run Flow"). */
      sessionKey?: string;
      /** yggdrasilAgentId only — the autonomous run owns this session; the pane is view-only. */
      readOnly?: boolean;
      /** Set for a pane an agent spawned via the create_pane MCP tool (paneControlServer.ts) — its pty is already live, so TerminalPane must attach to it instead of calling terminals.create(). */
      attach?: boolean;
      /**
       * "Type this and press enter" for the *next* real spawn only — never
       * baked into `args` (see buildLaunchCommand.ts) so that paneTree.ts's
       * HYDRATE case can strip it on a plain app-restart respawn without
       * also losing `args`' other (persistent) flags like
       * --append-system-prompt.
       */
      initialPrompt?: string;
      /** How to pass initialPrompt to this harness's CLI — undefined means a bare positional, e.g. "-i" for antigravity. See buildLaunchCommand.ts. */
      initialPromptFlag?: string;
      /** A claude node's own user-MCP choice (harness.userMcp), applied by main at spawn; unset = the global setting. */
      claudeUserMcp?: UserMcpChoice;
      /** Feature doc this pane was handed (create_pane/write_pane specPath) — seeds the status chip after a Team reload. */
      specPath?: string;
      /** Free-form position for Terminal Canvas mode (TerminalNavbar's "Canvas" toggle) — undefined until dragged at least once; TerminalCanvasView computes a cascade default when absent. */
      canvasPosition?: { x: number; y: number };
    }
  | { type: "split"; id: string; direction: "row" | "column"; sizes: number[]; children: PaneNode[] };

export type TerminalLayout = {
  root: PaneNode | null;
  activePaneId: string | null;
  /** "grid" (default) or "canvas" — persisted so reopening a project remembers which view the Terminal tab was left in. Absent means "grid". */
  viewMode?: "grid" | "canvas";
};

// Electron main-process concept (packages/app-desktop/src/main/documentTabs.ts),
// mirrored here structurally, same convention as TerminalLayout above. Which
// notes/ files are open as tabs in the Documents view, and which is active —
// content itself is never persisted here, always re-read via fs.read.
export type DocumentTabsLayout = { openPaths: string[]; activePath: string | null };

// Electron main-process concept (packages/app-desktop/src/main/plugins.ts) —
// a "complemento": a folder with manifest.json + HTML/JS/CSS, loaded in a
// sandboxed iframe via the ygg-plugin:// protocol (see PluginFrame.tsx).
// Mirrored here structurally, same convention as ProjectRecord/PaneNode above.
export type PluginView = "tab" | "panel" | "mobile" | "widget";
// Mirrors main/widgetSpec.ts, dashboardStore.ts and dashboardIpc.ts.
export type WidgetSize = "s" | "m" | "l";
export type WidgetFieldType = "text" | "number" | "bool" | "list" | "secret";
export type WidgetField = {
  key: string;
  type: WidgetFieldType;
  title: string;
  description?: string;
  default?: string | number | boolean;
  required?: boolean;
  options?: { value: string; label: string }[];
  domain?: string;
  header?: string;
  prefix?: string;
};
export type WidgetSpec = { defaultSize: WidgetSize; refresh: { defaultSeconds: number; minSeconds: number }; fields: WidgetField[] };
export type WidgetInstance = {
  instanceId: string;
  pluginKey: string;
  title: string;
  size: WidgetSize;
  config: Record<string, unknown>;
  refreshSeconds: number;
  grantedDomains: string[];
};
export type DashboardLayout = { instances: WidgetInstance[] };
export type WidgetDraft = { instance: WidgetInstance; secrets: Record<string, string>; secretsFrom?: string };
export type WidgetFetchResult =
  | { ok: true; response: { status: number; ok: boolean; body: string; fetchedAt: number; cached: boolean } }
  | { ok: false; error: string };
export type WidgetSecretStatus = { saved: Record<string, string>; canStore: boolean };
export type PluginPermission = "fs" | "fs:write" | "panes" | string;
/** Absent = "published" — see main/plugins.ts's PluginStatus doc comment. */
export type PluginStatus = "draft" | "published";
/** A named, described, JSON-Schema-typed function the plugin registers a handler for (ygg.tools.register) — callable from a claude/agy terminal session, see main/pluginsControlMcpShim.ts. */
export type PluginToolDef = { name: string; description: string; inputSchema?: Record<string, unknown> };
export type PluginManifest = {
  id: string;
  name: string;
  version: string;
  icon?: string;
  entry?: string;
  views: PluginView[];
  defaultView?: PluginView;
  permissions?: PluginPermission[];
  minHeight?: number;
  status?: PluginStatus;
  tools?: PluginToolDef[];
  description?: string;
  widget?: WidgetSpec;
};
export type PluginScope = "global" | "project";
/** Mirrors main/plugins.ts — fields the Estudio's Ajustes tab can change. */
export type PluginManifestPatch = {
  name?: string;
  icon?: string | null;
  views?: PluginView[];
  permissions?: PluginPermission[];
  description?: string | null;
};
export type PluginFileEntry = { path: string; size: number; mtimeMs: number };
export type PermissionUse = { permission: string; file: string; line: number };
export type PermissionLint = { uses: PermissionUse[]; missing: string[] };
export type PluginRecord = {
  key: string;
  scope: PluginScope;
  manifest: PluginManifest;
  dir: string;
  url: string;
  error?: string;
};

// Electron main-process concept (packages/app-desktop/src/main/plugins.ts's
// scaffoldPlugin) — mirrored here structurally so Studio's create form can
// build one to pass to window.yggdrasil.plugins.scaffold.
export type ScaffoldPluginSpec = {
  id: string;
  name: string;
  icon?: string;
  scope?: PluginScope;
  views?: PluginView[];
  defaultView?: PluginView;
  permissions?: PluginPermission[];
  description?: string;
  widgetSize?: WidgetSize;
  status?: PluginStatus;
};

// Cross-project workspace (packages/app-desktop/src/main/workspace.ts), mirrored structurally.
export type WorkspaceAction = "read" | "write";
/** A permission prompt: an agent in this project wants to touch another project's pane. */
export type WorkspaceAsk = {
  id: string;
  fromName: string;
  toName: string;
  action: WorkspaceAction;
  paneTitle: string;
  excerpt: string;
};
/** Something reached a pane in this project from another one without a prompt (a remembered trust). */
export type WorkspaceNotice = { fromName: string; action: WorkspaceAction; paneTitle: string };
export type WorkspaceView = {
  projects: Array<{ id: string; name: string; linked: boolean; open: boolean }>;
  trust: Array<{ key: string; toName: string; action: WorkspaceAction }>;
  audit: Array<{ at: number; from: string; to: string; pane: string; action: WorkspaceAction; via: "ask" | "trust" | "denied" }>;
};
/** Mirrors main/workspace.ts WorkspaceGraph — everything the home window's Workspaces canvas draws. */
export type WorkspaceGraph = {
  projects: Array<{ id: string; name: string; color: string | null; open: boolean }>;
  /** projectId -> projects its agents may ask to reach (directional). */
  links: Record<string, string[]>;
  /** `${from}>${to}:${action}` keys that skip the prompt. */
  trust: string[];
  layout: Record<string, { x: number; y: number }>;
  zones: WorkspaceZone[];
  audit: WorkspaceView["audit"];
};
/** A named, colored rectangle on the Workspaces canvas — visual only (main/workspace.ts). */
/** `locked` (the default): moving the zone moves the projects inside it; unlocked, only the zone moves. */
export type WorkspaceZone = { id: string; name: string; color: string; x: number; y: number; width: number; height: number; locked: boolean };

// Electron main-process concept (packages/app-desktop/src/main/paneControlServer.ts)
// — mirrored here structurally, same convention as ProjectRecord/PaneNode
// above. Exposed to a "panes"-permission plugin via ygg.panes.* (pluginHost.ts).
export type PaneSummary = { id: string; title: string; cwd: string; createdAt: number; sessionKey?: string; command?: string };
export type CreatePaneSpec = {
  cwd?: string;
  title?: string;
  command?: string;
  args?: string[];
  purpose?: string;
  /** Kept on the pane for its "Start task" button; never submitted by itself. App UI only (plugins cannot set it, see pluginHost.ts). */
  initialPrompt?: string;
  sourcePaneId?: string;
};

// Electron main-process concept (packages/app-desktop/src/main/pluginTabs.ts),
// mirrored here structurally, same convention as DocumentTabsLayout above.
// Which complemento pestañas (PluginRecord.key values) were open, per project.
export type PluginTabsLayout = { openKeys: string[] };

// Electron main-process concept (packages/app-desktop/src/main/fileImport.ts),
// mirrored here structurally.
export type ImportFilesResult = { imported: string[]; errors: string[] };

// Electron main-process concept (packages/app-desktop/src/main/agentFlow.ts),
// mirrored here structurally, same convention as ProjectRecord/PaneNode above.
export type AgentFlowHarness =
  | {
      type: "yggdrasil";
      agentId: string;
      /** Context for the agent (roles, brief), passed as `yggdrasil tui --system`: never sent as a message. */
      initialPrompt?: string;
      /** The node's task: offered by the pane's "Send task" button, never auto-submitted (see TerminalPane). */
      task?: string;
      /** `yggdrasil tui --model`: override for the agent's own model on every message. */
      model?: string;
      /** `yggdrasil tui --mode`: approval mode the session starts in. */
      approvalMode?: "auto" | "auto-safe" | "plan" | "restrict" | "yolo";
      /** Reopen this node's previous conversation instead of starting a new one (see buildFlowLeaves.ts). */
      continueSession?: boolean;
    }
  | {
      type: "claude";
      /** Which user-scope MCP servers this node's pane loads; unset = Settings → Agent CLIs. See main/claudePaneSettings.ts. */
      userMcp?: UserMcpChoice;
      systemPromptAppend?: string;
      model?: string;
      effort?: "low" | "medium" | "high" | "xhigh" | "max";
      /** --permission-mode (see buildLaunchCommand.ts). Unset = claude's own default. Ignored for cloud nodes. */
      /** --continue: most recent conversation in the project folder. Ignored when resumeSession is set, and for cloud nodes. */
      continueSession?: boolean;
      /** --resume=<session id or name>. Ignored for cloud nodes. */
      resumeSession?: string;
      /** --name: display name for the session, which makes it resumable by that name later. */
      sessionName?: string;
      permissionMode?: "acceptEdits" | "auto" | "bypassPermissions" | "manual" | "dontAsk" | "plan";
      /** --allowedTools: tool rules that run without asking, e.g. "Read", "Bash(git log:*)". Ignored for cloud nodes. */
      allowedTools?: string[];
      /** --disallowedTools: tool rules that are always refused. Ignored for cloud nodes. */
      disallowedTools?: string[];
      addDirs?: string[];
      initialPrompt?: string;
      cloud?: boolean;
    }
  | {
      type: "antigravity";
      initialPrompt?: string;
      model?: string;
      effort?: "low" | "medium" | "high";
      mode?: "accept-edits" | "plan";
      addDirs?: string[];
    }
  | {
      type: "omp";
      systemPromptAppend?: string;
      model?: string;
      thinking?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "auto";
      approvalMode?: "always-ask" | "write" | "yolo";
      addDirs?: string[];
      initialPrompt?: string;
    }
  | {
      type: "copilot";
      model?: string;
      addDirs?: string[];
      allowAllTools?: boolean;
      initialPrompt?: string;
    };

export type AgentFlowNode = {
  id: string;
  name: string;
  position: { x: number; y: number };
  harness: AgentFlowHarness;
  communication?: string;
  /** Feature doc (project-relative) this node was created with — create_pane's specPath. */
  specPath?: string;
  /** Run this node's pane in its own git worktree (<repo>/.yggdrasil/worktrees/<name>) instead of the project folder. */
  worktree?: boolean;
};

// Electron main-process concept (packages/app-desktop/src/main/agentTeams.ts),
// mirrored here structurally. A named, saved snapshot of AgentFlowNodes.
// `edges` is populated only for auto-captured orchestrator/worker
// relationships (create_pane's sourcePaneId) — a lighter shape than
// AgentFlowEdge (no id/label), not the canvas's supervisor concept.
export type AgentTeamEdge = { from: string; to: string; label?: string };
export type AgentTeam = { id: string; name: string; nodes: AgentFlowNode[]; edges?: AgentTeamEdge[] };

export type AgentFlowEdge = { id: string; from: string; to: string; label?: string };

// Electron main-process concept (paneControlServer.ts's create_pane handler)
// — fired whenever an agent spawns another via create_pane with a stated
// `purpose`, so the AgentFlowView canvas (if mounted) can drop the new node
// + edge on live instead of only being visible after reopening the
// auto-captured Team it was also persisted into (agentTeams.ts).
export type AgentFlowAutoCapturePayload = {
  node: { id: string; name: string; initialPrompt: string; specPath?: string };
  source?: { id: string; name: string };
};

// Electron main-process concept (paneControlServer.ts's write_pane handler)
// — fired on every write_pane call that carries a resolved sourcePaneId, so
// AgentFlowCanvas can briefly pulse the edge between the two nodes involved
// (if one exists) as a live "who's talking to whom" signal. `from`/`to` are
// already resolved to stable flowNodeIds, matching AgentFlowEdge.from/.to.
export type AgentFlowCommunicationPayload = { from: string; to: string };

// Electron main-process concept (main/browserTabView.ts) — mirrors that
// module's own BrowserTabBounds/BrowserTabHandle shape (same "main and
// renderer keep separate copies" convention as WhisperSettings etc.). A
// WebContentsView is a native layer Electron composites into the window,
// not a DOM node, so BrowserTabView.tsx's placeholder div reports its own
// real screen rect here instead of any CSS being able to size the actual
// content.
export type BrowserTabBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
  emulate?: { width: number; height: number; mobile: boolean };
  crop?: { width: number; height: number };
};

// Mirrors main/browserTabView.ts's BrowserTabState — pushed on browserTab:state:
// the active page's navigation state plus the tab strip.
export type BrowserTabSummary = { id: string; title: string; url: string; loading: boolean };
// Mirrors main/browserTabView.ts's BrowserDownload — pushed on browserTab:download.
export type BrowserDownload = { name: string; path: string; state: "completed" | "cancelled" | "interrupted" };
export type BrowserTabState = {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Page zoom in percent (100 = default). */
  zoom: number;
  error: string | null;
  tabs: BrowserTabSummary[];
  activeId: string | null;
};

// Mirrors main/browserTabView.ts's own PickedElement — the shape a
// browserTab:startPick call resolves with (browserTabPickerPreload.ts is the
// one that actually builds it, inside the loaded page).
export type PickedElement = {
  tag: string;
  id?: string;
  classes?: string;
  selector: string;
  text: string;
  outerHtml: string;
  rect: { x: number; y: number; width: number; height: number };
  pageUrl: string;
  pageTitle: string;
};

export type AgentFlowSupervisor = {
  type: "human" | "yggdrasil" | "claude" | "antigravity" | "omp" | "copilot";
  agentId?: string;
  systemPromptAppend?: string;
  initialPrompt?: string;
  note?: string;
};

export type AgentFlow = {
  version: 1;
  name: string;
  nodes: AgentFlowNode[];
  edges: AgentFlowEdge[];
  supervisor: AgentFlowSupervisor;
  updatedAt: number;
  /** The saved team this canvas was opened from or saved as, so saving it again updates that team. */
  teamId?: string;
};

export type HubUrlCheck = "empty" | "ok" | "insecure-local" | "insecure-public" | "invalid";

/** Mirrors main/phoneLinkCore.ts's HubTestResult. */
export type HubTestResult =
  | { ok: true; desktops: number; insecure: boolean }
  | {
      ok: false;
      code: "invalid-url" | "insecure" | "missing-key" | "unreachable" | "not-yggdrasil" | "bad-key" | "server-open" | "no-directory";
      detail?: string;
    };

/** Settings → Teléfono (main/phoneLink.ts): this desktop as published to the link server. Never carries the hub key. */
export type PhoneLinkInfo = {
  hubUrl: string;
  hubUrlCheck: HubUrlCheck;
  hasHubKey: boolean;
  publish: boolean;
  desktopName: string;
  addresses: { lan?: string; tailscale?: string };
  status: { state: "disabled" | "ok" | "error" | "idle"; lastOkAt?: number; lastAttemptAt?: number; lastError?: string };
  tunnel: { state: "disabled" | "connecting" | "connected" | "error"; lastError?: string };
  /** Open projects left out of the hub because they were opened before publishing. */
  needsReopen: string[];
  /** Same-network link without a link server (only usable while no hub URL is set). */
  localLink: { enabled: boolean; active: boolean; url?: string; error?: string };
};

export type CatalogType = "agent" | "skill" | "mcp" | "hook";
export type CatalogEntry = { id: string; type: CatalogType; name: string; category: string; description: string; downloads: number };
export type CatalogFileView = { path: string; text: string | null; previousText: string | null; isNew: boolean; executable: boolean; script: boolean; size: number; merge: boolean };
export type CatalogProbedTool = { name: string; description: string; readOnly: boolean; destructive: boolean };
export type CatalogProbeResult =
  | { status: "ok"; tools: CatalogProbedTool[]; more: boolean }
  | { status: "account" }
  | {
      status: "failed";
      reason:
        | "timeout" | "redirect" | "tooBig" | "blocked" | "answer"
        // The trial in Docker, for a local server.
        | "noDocker" | "dockerUnavailable" | "noSpace" | "busy" | "download" | "needsBuild" | "didNotStart";
    };
export type CatalogPreview = {
  planId: string;
  type: CatalogType;
  id: string;
  repo: string;
  commit: string;
  sourceUrl: string;
  files: CatalogFileView[];
  conflicts: string[];
  commands: string[];
  replacesEarlierHooks: boolean;
  envVars: string[];
  toEdit: string[];
  installed: boolean;
  ownedBy: string | null;
  probe: { host: string } | "needsSetup" | null;
  sandbox: { package: string; registry: "npm" | "PyPI"; declaresEnv: boolean } | "needsSetup" | null;
};
export type CatalogInstalled = { type: CatalogType; id: string; commit: string; installedAt: string };
export type CatalogFailure = { ok: false; error: string; code?: string; params?: Record<string, string | number> };
export type CatalogResult<T> = { ok: true; value: T } | CatalogFailure;
export type CatalogVariables = {
  canStore: boolean;
  variables: Array<{ name: string; saved: boolean; inEnvironment: boolean; used: boolean; storable: boolean }>;
};

export type DashboardImportStatus = "new" | "same" | "different";
export type DashboardImportPreview = {
  planId: string;
  plugins: Array<{
    id: string;
    rejected?: string;
    status: DashboardImportStatus;
    name: string;
    permissions: string[];
    tools: string[];
    files: Array<{ path: string; text: string | null; size: number }>;
  }>;
  instances: Array<{ instanceId: string; pluginId: string; title: string; status: DashboardImportStatus; missingPlugin: boolean }>;
};
export type DashboardImportChoices = { accepted: boolean; plugins: Record<string, "mine" | "theirs">; instances: Record<string, "mine" | "theirs"> };
export type DashboardImportResult =
  | { ok: true; result: { addedWidgets: string[]; replacedWidgets: string[]; addedCards: number; replacedCards: number } }
  | { ok: false; error: string };

// Sharing a complemento as a file (main/complementoPackage.ts, main/ipc/packageIpc.ts).
export type PackageFinding = { path: string; line: number; label: string };
export type PackagePlan = {
  id: string;
  name: string;
  packageVersion: string;
  description: string;
  scope: "global" | "project";
  rejected?: string;
  needsProject: boolean;
  status: "new" | "same" | "different";
  permissions: string[];
  warnings: string[];
  findings: PackageFinding[];
  files: Array<{ path: string; text: string | null; size: number }>;
};
export type PackageExportResult =
  | { ok: true; path: string }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; problems: string[]; findings: PackageFinding[] };
export type PackageOpenResult = { ok: true; planId: string; plan: PackagePlan } | { ok: false; canceled?: true; error?: string };
export type PackageInstallChoices = { accepted: boolean; replace?: boolean };
export type PackageInstallEntry = {
  id: string;
  scope: "global" | "project";
  dir: string;
  packageVersion: string;
  installedAt: string;
  source?: { repo: string; commit: string; author: string };
  files: Array<{ path: string; sha256: string }>;
};
export type PackageInstallResult = { ok: true; entry: PackageInstallEntry } | { ok: false; error: string };
export type PackageUninstallResult = { removed: true } | { removed: false; changed: string[]; unknown?: true };

// The Yggdrasil community catalog (main/catalog/community.ts).
export type CommunityEntry = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  tags: string[];
  views: string[];
  permissions: string[];
  warnings: string[];
  commit: string;
  sha256: string;
  size: number;
  updatedAt: string;
};
export type CatalogLink = { kind: "complemento" | "theme"; id: string };
export type CommunityThemeEntry = {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  tags: string[];
  theme: { bg: string; surface: string; text: string; accent: string; paneCorners: "rounded" | "square" };
  commit: string;
  sha256: string;
  size: number;
  updatedAt: string;
};
export type CommunityReview = { planId: string; plan: PackagePlan; sourceUrl: string; commit: string; author: string };

