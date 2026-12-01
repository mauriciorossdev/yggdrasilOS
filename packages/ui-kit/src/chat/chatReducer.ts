import { t } from "../i18n/index.js";
import type {
  AgentInfo,
  ApprovalMode,
  ChatDeltaPayload,
  ChatFinalPayload,
  AgentRunInfo,
  EngineAgentPayload,
  EngineInfo,
  EngineUsagePayload,
  ProviderInfo,
  SessionInfo,
  ToolApprovalRequestedPayload,
  ToolApprovalResolvedPayload,
  ToolExecutePayload,
  TurnEndPayload,
} from "../types.js";

export type MessageRole = "user" | "assistant" | "system" | "tool" | "agent";

export type ChatMessage = {
  id: string;
  role: MessageRole;
  text: string;
  timestamp: number;
  toolName?: string;
  toolStatus?: "running" | "ok" | "error";
  toolArgs?: Record<string, unknown>;
  toolImage?: { base64: string; mimeType: string; path?: string };
  agent?: AgentRunInfo;
};

export type PendingApproval = {
  requestId: string;
  toolName: string;
  args: Record<string, unknown>;
  riskLevel?: "destructive" | "moderate" | "safe";
  deviceId?: string;
};

export type ModelOverride = { provider: string; model: string };

export type ChatState = {
  sessionKey: string | null;
  messages: ChatMessage[];
  streamingText: string;
  isStreaming: boolean;
  isTurnActive: boolean;
  turnDurationMs: number | null;

  agents: AgentInfo[];
  activeAgentId: string | null;
  defaultAgent: string | null;

  providers: ProviderInfo[];
  modelOverride: ModelOverride | null;

  sessions: SessionInfo[];

  pendingApproval: PendingApproval | null;
  toolCalls: Map<string, ToolExecutePayload>;
  lastUsage: { inputTokens?: number; outputTokens?: number } | null;

  mode: ApprovalMode;

  engines: EngineInfo[];
  /** The engine this conversation belongs to; once set it can't change. */
  sessionEngine: string | null;
  engineUsage: EngineUsagePayload | null;
  /** Engine turns: streamed text already closed into its own bubble, so the final reply doesn't repeat it. */
  closedText: string[];

  /** Every permission waiting for an answer, of any conversation; `pendingApproval` is the one on screen. */
  approvals: Array<PendingApproval & { sessionKey?: string }>;
  /** Conversations this window sent a message to: their permissions are worth announcing from elsewhere. */
  startedHere: string[];
  /** Conversations with a turn under way, so "Stop" is there again when you come back to one. */
  activeTurns: string[];
};

/** The saved history entry of a subagent section, if that is what `message` is. */
export function historyAgent(message: { name?: string; agentRun?: unknown }): AgentRunInfo | undefined {
  return message.name === "yggdrasil:agent" && message.agentRun ? (message.agentRun as AgentRunInfo) : undefined;
}

type SavedMessage = {
  role: string;
  content: string;
  timestamp?: number;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<{ id: string; name: string; arguments: string }>;
  toolStatus?: "ok" | "error";
  agentRun?: unknown;
};

function parseArgs(raw: string | undefined): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(raw ?? "") as unknown;
    return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** A saved conversation as the chat draws it: tool cards with their name and arguments, subagent sections. */
export function historyMessages(saved: SavedMessage[]): ChatMessage[] {
  const args = new Map(saved.flatMap((m) => (m.tool_calls ?? []).map((c) => [c.id, c.arguments] as const)));
  return saved.flatMap((m, i): ChatMessage[] => {
    const timestamp = m.timestamp ?? Date.now();
    const agent = historyAgent(m);
    if (agent) return [{ id: `agent-${agent.id}`, role: "agent", text: agent.name, timestamp, agent }];
    // An assistant turn that only called tools has no text: its cards follow.
    if (m.role === "assistant" && !m.content) return [];
    const role = m.role === "user" || m.role === "assistant" || m.role === "tool" ? m.role : "system";
    const message: ChatMessage = { id: `resumed-${i}`, role, text: m.content, timestamp };
    if (role === "tool") {
      message.toolName = m.name;
      message.toolArgs = parseArgs(args.get(m.tool_call_id ?? ""));
      message.toolStatus = m.toolStatus ?? (m.content.startsWith("Error:") ? "error" : "ok");
    }
    return [message];
  });
}

export function initialChatState(): ChatState {
  return {
    sessionKey: null,
    messages: [],
    streamingText: "",
    isStreaming: false,
    isTurnActive: false,
    turnDurationMs: null,
    agents: [],
    activeAgentId: null,
    defaultAgent: null,
    providers: [],
    modelOverride: null,
    sessions: [],
    pendingApproval: null,
    toolCalls: new Map(),
    lastUsage: null,
    mode: "auto",
    engines: [],
    sessionEngine: null,
    engineUsage: null,
    closedText: [],
    approvals: [],
    startedHere: [],
    activeTurns: [],
  };
}

export type ChatAction =
  | { type: "SET_SESSION_KEY"; sessionKey: string }
  | { type: "ADD_USER_MESSAGE"; text: string }
  | { type: "ADD_SYSTEM_MESSAGE"; text: string }
  | { type: "CHAT_DELTA"; payload: ChatDeltaPayload }
  | { type: "CHAT_FINAL"; payload: ChatFinalPayload }
  | { type: "TURN_START"; sessionKey?: string }
  | { type: "TURN_END"; payload: TurnEndPayload }
  | { type: "TOOL_EXECUTE"; payload: ToolExecutePayload }
  | { type: "TOOL_APPROVAL_REQUESTED"; payload: ToolApprovalRequestedPayload }
  | { type: "TOOL_APPROVAL_RESOLVED"; payload: ToolApprovalResolvedPayload }
  | { type: "SET_AGENTS"; agents: AgentInfo[]; defaultAgent: string }
  | { type: "SET_ACTIVE_AGENT"; agentId: string }
  | { type: "SET_PROVIDERS"; providers: ProviderInfo[] }
  | { type: "SET_MODEL_OVERRIDE"; override: ModelOverride | null }
  | { type: "SET_SESSIONS"; sessions: SessionInfo[] }
  | { type: "RESET_MESSAGES" }
  | { type: "LOAD_SESSION"; sessionKey: string; messages: ChatMessage[] }
  | { type: "SET_MODE"; mode: ApprovalMode }
  | { type: "SET_ENGINES"; engines: EngineInfo[] }
  | { type: "SET_SESSION_ENGINE"; engine: string | null }
  | { type: "ENGINE_USAGE"; payload: EngineUsagePayload }
  | { type: "ENGINE_AGENT"; payload: EngineAgentPayload };

let messageCounter = 0;
function nextMessageId(): string {
  return `msg-${++messageCounter}`;
}

/** An engine says something, then calls a tool or an agent: the text belongs above it. */
function closeStreamed(state: ChatState): ChatState {
  const text = state.streamingText.trim();
  if (!state.sessionEngine || !text) return state;
  return {
    ...state,
    messages: [...state.messages, { id: nextMessageId(), role: "assistant", text, timestamp: Date.now() }],
    closedText: [...state.closedText, text],
    streamingText: "",
    isStreaming: false,
  };
}

/** What's left of the final reply once the closed bubbles are taken off its start. */
function unclosed(text: string, closed: string[]): string {
  let rest = text.trim();
  for (const part of closed) {
    if (rest.startsWith(part)) rest = rest.slice(part.length).trim();
  }
  return rest;
}

/** The permission the bar asks about: the oldest of this conversation (or one that belongs to none). */
function barFor(approvals: ChatState["approvals"], sessionKey: string | null): PendingApproval | null {
  return approvals.find((a) => !a.sessionKey || a.sessionKey === sessionKey) ?? null;
}

/** Permissions waiting in other conversations this window started. */
export function waitingElsewhere(state: ChatState): ChatState["approvals"] {
  return state.approvals.filter((a) => a.sessionKey && a.sessionKey !== state.sessionKey && state.startedHere.includes(a.sessionKey));
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "SET_SESSION_KEY":
      return { ...state, sessionKey: action.sessionKey, pendingApproval: barFor(state.approvals, action.sessionKey) };

    case "ADD_USER_MESSAGE":
      return {
        ...state,
        startedHere: !state.sessionKey || state.startedHere.includes(state.sessionKey) ? state.startedHere : [...state.startedHere, state.sessionKey],
        messages: [...state.messages, { id: nextMessageId(), role: "user", text: action.text, timestamp: Date.now() }],
      };

    case "ADD_SYSTEM_MESSAGE":
      return {
        ...state,
        messages: [...state.messages, { id: nextMessageId(), role: "system", text: action.text, timestamp: Date.now() }],
      };

    case "CHAT_DELTA":
      return { ...state, streamingText: state.streamingText + action.payload.text, isStreaming: true };

    case "CHAT_FINAL": {
      const text = state.closedText.length ? unclosed(action.payload.text, state.closedText) : action.payload.text;
      return {
        ...state,
        messages: text ? [...state.messages, { id: nextMessageId(), role: "assistant", text, timestamp: Date.now() }] : state.messages,
        closedText: [],
        streamingText: "",
        isStreaming: false,
        lastUsage: action.payload.usage ?? state.lastUsage,
      };
    }

    case "TURN_START": {
      const key = action.sessionKey;
      const activeTurns = key && !state.activeTurns.includes(key) ? [...state.activeTurns, key] : state.activeTurns;
      if (key && key !== state.sessionKey) return { ...state, activeTurns };
      return { ...state, activeTurns, isTurnActive: true, turnDurationMs: null, closedText: [] };
    }

    case "TURN_END": {
      const key = action.payload.sessionKey;
      const activeTurns = state.activeTurns.filter((k) => k !== key);
      if (key && key !== state.sessionKey) return { ...state, activeTurns };
      return { ...state, activeTurns, isTurnActive: false, turnDurationMs: action.payload.durationMs };
    }

    case "TOOL_EXECUTE": {
      state = closeStreamed(state);
      const toolCalls = new Map(state.toolCalls);
      const key = `${action.payload.toolName}-${Date.now()}`;
      toolCalls.set(key, action.payload);

      if (action.payload.status === "ok" || action.payload.status === "error") {
        return {
          ...state,
          toolCalls,
          messages: [
            ...state.messages,
            {
              id: nextMessageId(),
              role: "tool",
              text: action.payload.result ?? action.payload.error ?? "",
              timestamp: Date.now(),
              toolName: action.payload.toolName,
              toolStatus: action.payload.status,
              toolArgs: action.payload.args,
              toolImage: action.payload.image,
            },
          ],
        };
      }
      return { ...state, toolCalls };
    }

    case "TOOL_APPROVAL_REQUESTED": {
      const { requestId, sessionKey, toolName, args, riskLevel, deviceId } = action.payload;
      const approvals = [...state.approvals.filter((a) => a.requestId !== requestId), { requestId, sessionKey, toolName, args, riskLevel, deviceId }];
      if (!sessionKey || sessionKey === state.sessionKey) state = closeStreamed(state);
      return { ...state, approvals, pendingApproval: barFor(approvals, state.sessionKey) };
    }

    case "TOOL_APPROVAL_RESOLVED": {
      const { requestId, sessionKey } = action.payload;
      const known = state.approvals.some((a) => a.requestId === requestId);
      const approvals = known ? state.approvals.filter((a) => a.requestId !== requestId) : state.approvals;
      const pendingApproval = known ? barFor(approvals, state.sessionKey) : state.pendingApproval;
      // The note belongs only to the conversation that asked.
      if (sessionKey && sessionKey !== state.sessionKey) return known ? { ...state, approvals, pendingApproval } : state;
      // The gateway resolves this on its own after a timeout (see
      // APPROVAL_TIMEOUT_MS in gateway/methods.ts) as well as on an explicit
      // click — without a message here, a timed-out approval just silently
      // vanishes with no indication anything happened.
      const text = t(action.payload.approved ? "chat.reducer.approved" : "chat.reducer.denied", { tool: action.payload.toolName });
      return {
        ...state,
        approvals,
        pendingApproval,
        messages: [...state.messages, { id: nextMessageId(), role: "system", text, timestamp: Date.now() }],
      };
    }

    case "SET_AGENTS":
      return {
        ...state,
        agents: action.agents,
        defaultAgent: action.defaultAgent,
        activeAgentId: state.activeAgentId ?? action.defaultAgent,
      };

    case "SET_ENGINES":
      return { ...state, engines: action.engines };

    case "SET_SESSION_ENGINE": {
      if (action.engine) return { ...state, sessionEngine: action.engine, activeAgentId: action.engine };
      // Leaving an engine's conversation: don't carry the engine's model into a normal agent.
      return { ...state, sessionEngine: null };
    }

    case "ENGINE_AGENT": {
      const { agent } = action.payload;
      const id = `agent-${agent.id}`;
      const message: ChatMessage = { id, role: "agent", text: agent.name, timestamp: agent.startedAt, agent };
      // Updated in place, so the section stays where the agent was started.
      if (state.messages.some((m) => m.id === id)) return { ...state, messages: state.messages.map((m) => (m.id === id ? message : m)) };
      const before = closeStreamed(state);
      return { ...before, messages: [...before.messages, message] };
    }

    case "ENGINE_USAGE": {
      // A stopped or failed turn reports less: keep what the last full one said.
      const known = Object.fromEntries(Object.entries(action.payload).filter(([, value]) => value !== undefined));
      return { ...state, engineUsage: { ...state.engineUsage, ...known } as EngineUsagePayload };
    }

    case "SET_ACTIVE_AGENT":
      if (state.sessionEngine) return state;
      // Switching agents clears any model override — the picker falls back
      // to showing (and using) the newly-selected agent's own model.
      return { ...state, activeAgentId: action.agentId, modelOverride: null };

    case "SET_PROVIDERS":
      return { ...state, providers: action.providers };

    case "SET_MODEL_OVERRIDE":
      return { ...state, modelOverride: action.override };

    case "SET_SESSIONS":
      return { ...state, sessions: action.sessions };

    case "RESET_MESSAGES":
      return { ...state, messages: [], streamingText: "", isStreaming: false, sessionEngine: null, engineUsage: null };

    case "LOAD_SESSION":
      return {
        ...state,
        sessionKey: action.sessionKey,
        messages: action.messages,
        streamingText: "",
        isStreaming: false,
        isTurnActive: state.activeTurns.includes(action.sessionKey),
        pendingApproval: barFor(state.approvals, action.sessionKey),
        sessionEngine: null,
        engineUsage: null,
      };

    case "SET_MODE":
      return { ...state, mode: action.mode };

    default:
      return state;
  }
}
