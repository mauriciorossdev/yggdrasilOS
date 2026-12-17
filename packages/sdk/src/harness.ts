export type ConfigSchema = {
  type: "object";
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
};

export type PluginLogger = {
  debug: (msg: string, meta?: Record<string, unknown>) => void;
  info: (msg: string, meta?: Record<string, unknown>) => void;
  warn: (msg: string, meta?: Record<string, unknown>) => void;
  error: (msg: string, meta?: Record<string, unknown>) => void;
};

export type EventHandler<T = unknown> = (payload: T) => void | Promise<void>;

export type EventBus = {
  on<T = unknown>(event: string, handler: EventHandler<T>): () => void;
  emit<T = unknown>(event: string, payload: T): Promise<void>;
  off(event: string, handler: EventHandler): void;
};

export type HarnessSupportContext = {
  provider: string;
  modelId?: string;
  runtime?: string;
};

export type HarnessSupport =
  | { supported: true; priority?: number; reason?: string }
  | { supported: false; reason?: string };

import type { ChatMessage } from "./provider.js";
import type { ApprovalMode, ToolRiskLevel } from "@yggdrasil/tools-sdk";

export type ToolApprovalRequest = {
  sessionKey: string;
  toolName: string;
  args: Record<string, unknown>;
  riskLevel?: ToolRiskLevel;
  /** The call would send a secret out: only a person may say yes, whatever is set to answer on its own. */
  carriesSecret?: boolean;
  /** The call deletes or overwrites a file and the project asks to confirm that: same, only a person may say yes. */
  deletesFiles?: boolean;
  /** The requesting connection's registered device id (see gateway's deviceIdByConnectionId), when known — lets the approval UI offer "trust this device" instead of just "approve this one call". Undefined for the desktop app's own loopback connection, or any connection that never registered a device. */
  deviceId?: string;
};

export type ToolApprovalHandler = (
  request: ToolApprovalRequest,
) => Promise<boolean>;

/** A message the user sent while the turn was already running ("send now"). */
export type SteeredMessage = {
  text: string;
  /** Call when the model actually gets it. Messages never consumed go back to the user's queue. */
  consumed(): void;
};

export type TurnSteering = {
  /** The harness listens; the listener returns false once it can't take more messages. Returns an unsubscribe. */
  listen(listener: (message: SteeredMessage) => boolean): () => void;
};

/** A Yggdrasil tool offered to an engine that brings its own tools. */
export type HostTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  riskLevel?: ToolRiskLevel;
  execute(args: Record<string, unknown>): Promise<unknown>;
};

export type HarnessAttemptParams = {
  sessionKey: string;
  sessionId?: string;
  provider: string;
  modelId?: string;
  message: string;
  history?: ChatMessage[];
  onDelta?: (text: string) => void;
  metadata?: Record<string, unknown>;
  approveTool?: ToolApprovalHandler;
  workspaceRoot?: string;
  events?: EventBus;
  /** Per-session tool-approval mode override — see ToolLoopOptions in @yggdrasil/harness-llm. */
  approvalMode?: ApprovalMode;
  /** Aborted when the user cancels the turn (gateway chat.cancel). Harnesses should stop as soon as practical and return classification "cancelled". */
  signal?: AbortSignal;
  /** Messages to add to the running turn. A harness that doesn't listen leaves them queued for the next turn. */
  steering?: TurnSteering;
  /** Loads the tools the host lends to this turn (delegating to other agents). Asking for permission is the engine's job. */
  hostTools?: () => Promise<HostTool[]>;
  /** The agent's own instructions, for engines that don't build their context from `history`. */
  systemPrompt?: string;
  /** `harness.confirmDeletes`: deleting or overwriting a file asks in every approval mode. */
  confirmDeletes?: boolean;
};

export type HarnessAttemptResult = {
  text: string;
  /** What to save as the closing message when part of `text` is already in `sessionAppend`, before the calls it preceded. */
  historyText?: string;
  usage?: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number };
  classification?: HarnessResultClassification;
  metadata?: Record<string, unknown>;
  /** Intermediate tool-loop messages (assistant+tool), excluding the final assistant reply. */
  sessionAppend?: ChatMessage[];
};

export type HarnessCompactParams = {
  sessionKey: string;
  sessionId?: string;
  reason?: string;
};

export type HarnessCompactResult = {
  compacted: boolean;
  summary?: string;
};

export type HarnessResetParams = {
  sessionId?: string;
  sessionKey?: string;
  reason?: "new" | "reset" | "idle" | "unknown";
};

export type HarnessResultClassification = "ok" | "error" | "retry" | "fallback" | "cancelled";

/** An engine offered as an agent without being written to any config. */
export type VirtualAgent = {
  id: string;
  label: string;
  provider: string;
  models: Array<{ id: string; label: string }>;
};

export type AgentHarness = {
  id: string;
  label: string;
  pluginId?: string;
  virtualAgent?: VirtualAgent;
  /** For engines that keep their own history: whether this conversation is theirs, so no other engine takes it over. */
  ownsSession?(workspaceRoot: string, sessionKey: string): Promise<boolean>;
  supports(ctx: HarnessSupportContext): HarnessSupport;
  runAttempt(params: HarnessAttemptParams): Promise<HarnessAttemptResult>;
  classify?(
    result: HarnessAttemptResult,
    ctx: HarnessAttemptParams,
  ): HarnessResultClassification | undefined;
  compact?(params: HarnessCompactParams): Promise<HarnessCompactResult | undefined>;
  reset?(params: HarnessResetParams): Promise<void> | void;
  dispose?(): Promise<void> | void;
};

export type RegisteredAgentHarness = {
  harness: AgentHarness;
  ownerPluginId?: string;
};
