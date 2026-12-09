import type {
  AgentInfo,
  ApprovalMode,
  ChatDeltaPayload,
  ChatFinalPayload,
  ProviderRetryPayload,
  ProviderInfo,
  SessionInfo,
  ToolApprovalRequestedPayload,
  ToolApprovalResolvedPayload,
  ToolExecutePayload,
  ToolInfo,
  TurnEndPayload,
  TurnLogEntry,
  TurnStartPayload,
} from "../client/types.js";

export type MessageRole = "user" | "assistant" | "system" | "tool";

export type ChatMessage = {
  id: string;
  role: MessageRole;
  text: string;
  timestamp: number;
  toolName?: string;
  toolStatus?: "running" | "ok" | "error";
  toolArgs?: Record<string, unknown>;
};

export type PendingApproval = {
  requestId: string;
  toolName: string;
  args: Record<string, unknown>;
  riskLevel?: "destructive" | "moderate" | "safe";
};

export type ViewMode = "chat" | "config" | "sessions" | "agents" | "tools" | "turns" | "command-palette";

export type TuiState = {
  connected: boolean;
  connectionError: string | null;
  sessionKey: string | null;
  /** Title of the current session, once it has one (set by /rename or when loaded from the session list). */
  sessionTitle: string | null;
  workspaceRoot: string | null;
  tools: ToolInfo[];
  turns: TurnLogEntry[];
  messages: ChatMessage[];
  streamingText: string;
  isStreaming: boolean;
  isTurnActive: boolean;
  /** The user asked to cancel and the gateway has not finished the turn yet. */
  isCancelling: boolean;
  /** The provider is waiting to retry a failed request; cleared as soon as anything arrives or the turn ends. */
  retryNotice: { attempt: number; delayMs: number; reason: string } | null;
  turnDurationMs: number | null;

  agents: AgentInfo[];
  activeAgentId: string | null;
  defaultAgent: string | null;

  providers: ProviderInfo[];
  sessions: SessionInfo[];

  pendingApproval: PendingApproval | null;
  toolCalls: Map<string, ToolExecutePayload>;
  lastUsage: { inputTokens?: number; outputTokens?: number } | null;

  viewMode: ViewMode;
  viewStack: ViewMode[];
  /** Goes up when the messages are replaced rather than extended. */
  transcriptEpoch: number;
  /** Bumped when the terminal changed size: the transcript is printed again at the new width. */
  redrawCount: number;
  inputHistory: string[];
  historyIndex: number;

  config: Record<string, unknown> | null;
  configPath: string | null;

  mode: ApprovalMode;
};

export function initialState(): TuiState {
  return {
    connected: false,
    connectionError: null,
    sessionKey: null,
    sessionTitle: null,
    workspaceRoot: null,
    tools: [],
    turns: [],
    messages: [],
    streamingText: "",
    isStreaming: false,
    isTurnActive: false,
    isCancelling: false,
    retryNotice: null,
    turnDurationMs: null,
    agents: [],
    activeAgentId: null,
    defaultAgent: null,
    providers: [],
    sessions: [],
    pendingApproval: null,
    toolCalls: new Map(),
    lastUsage: null,
    viewMode: "chat",
    viewStack: [],
    transcriptEpoch: 0,
    redrawCount: 0,
    inputHistory: [],
    historyIndex: -1,
    config: null,
    configPath: null,
    mode: "auto",
  };
}

export type TuiAction =
  | { type: "SET_CONNECTED"; connected: boolean }
  | { type: "SET_CONNECTION_ERROR"; error: string }
  | { type: "SET_SESSION_KEY"; sessionKey: string }
  | { type: "ADD_USER_MESSAGE"; text: string }
  | { type: "ADD_SYSTEM_MESSAGE"; text: string }
  | { type: "CHAT_DELTA"; payload: ChatDeltaPayload }
  | { type: "CHAT_FINAL"; payload: ChatFinalPayload }
  | { type: "TURN_START"; payload: TurnStartPayload }
  | { type: "TURN_END"; payload: TurnEndPayload }
  | { type: "TOOL_EXECUTE"; payload: ToolExecutePayload }
  | { type: "TOOL_APPROVAL_REQUESTED"; payload: ToolApprovalRequestedPayload }
  | { type: "TOOL_APPROVAL_RESOLVED"; payload: ToolApprovalResolvedPayload }
  | { type: "SET_AGENTS"; agents: AgentInfo[]; defaultAgent: string }
  | { type: "SET_ACTIVE_AGENT"; agentId: string }
  | { type: "SET_PROVIDERS"; providers: ProviderInfo[] }
  | { type: "SET_SESSIONS"; sessions: SessionInfo[] }
  | { type: "SET_VIEW_MODE"; mode: ViewMode }
  | { type: "PUSH_VIEW"; mode: ViewMode }
  | { type: "POP_VIEW" }
  | { type: "RESET_MESSAGES" }
  | { type: "PUSH_INPUT_HISTORY"; text: string }
  | { type: "SET_HISTORY_INDEX"; index: number }
  | { type: "SET_CONFIG"; config: Record<string, unknown>; configPath: string | null }
  | { type: "LOAD_SESSION"; sessionKey: string; messages: ChatMessage[]; title?: string | null }
  | { type: "SET_SESSION_TITLE"; title: string | null }
  | { type: "SET_WORKSPACE"; workspaceRoot: string | null }
  | { type: "SET_TOOLS"; tools: ToolInfo[] }
  | { type: "SET_TURNS"; turns: TurnLogEntry[] }
  | { type: "LOAD_INPUT_HISTORY"; entries: string[] }
  | { type: "SET_MODE"; mode: ApprovalMode }
  | { type: "PROVIDER_RETRY"; payload: ProviderRetryPayload }
  | { type: "CANCEL_REQUESTED" }
  | { type: "CANCEL_SETTLED" }
  | { type: "RESYNC_SESSION"; messages: ChatMessage[]; notice: string }
  | { type: "REDRAW" };

let messageCounter = 0;
function nextMessageId(): string {
  return `msg-${++messageCounter}`;
}

/**
 * The screen after reading a conversation from the gateway. What is already printed can't be taken back, so when it is
 * the one on screen only what comes after the last thing both have is added; otherwise it is printed from the start.
 */
function reconcile(state: TuiState, incoming: ChatMessage[], sameSession: boolean): Pick<TuiState, "messages" | "transcriptEpoch"> {
  if (state.messages.length === 0) return { messages: incoming, transcriptEpoch: state.transcriptEpoch };
  // Tool and system lines on screen are not all saved with the session: compare what was said.
  const said = [...state.messages].reverse().find((m) => m.role === "user" || m.role === "assistant");
  let at = sameSession && said ? incoming.length - 1 : -1;
  while (at >= 0 && (incoming[at]!.role !== said!.role || incoming[at]!.text !== said!.text)) at--;
  return at < 0
    ? { messages: incoming, transcriptEpoch: state.transcriptEpoch + 1 }
    : { messages: [...state.messages, ...incoming.slice(at + 1)], transcriptEpoch: state.transcriptEpoch };
}

export function tuiReducer(state: TuiState, action: TuiAction): TuiState {
  switch (action.type) {
    case "SET_CONNECTED":
      return { ...state, connected: action.connected, connectionError: null };

    case "SET_CONNECTION_ERROR":
      return { ...state, connected: false, connectionError: action.error };

    case "SET_SESSION_KEY":
      return { ...state, sessionKey: action.sessionKey, sessionTitle: null };

    case "ADD_USER_MESSAGE":
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: nextMessageId(),
            role: "user",
            text: action.text,
            timestamp: Date.now(),
          },
        ],
      };

    case "ADD_SYSTEM_MESSAGE":
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: nextMessageId(),
            role: "system",
            text: action.text,
            timestamp: Date.now(),
          },
        ],
      };

    case "CHAT_DELTA":
      return {
        ...state,
        streamingText: state.streamingText + action.payload.text,
        isStreaming: true,
        retryNotice: null,
      };

    case "CHAT_FINAL":
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: nextMessageId(),
            role: "assistant",
            text: action.payload.text,
            timestamp: Date.now(),
          },
        ],
        streamingText: "",
        isStreaming: false,
        isCancelling: false,
        retryNotice: null,
        lastUsage: action.payload.usage ?? state.lastUsage,
      };

    case "TURN_START":
      return { ...state, isTurnActive: true, isCancelling: false, retryNotice: null, turnDurationMs: null };

    case "TURN_END":
      return {
        ...state,
        isTurnActive: false,
        isCancelling: false,
        retryNotice: null,
        // A turn that ended can't still be waiting on an approval (e.g. it was cancelled while the prompt was open).
        pendingApproval: null,
        turnDurationMs: action.payload.durationMs,
      };

    case "PROVIDER_RETRY":
      return { ...state, retryNotice: { attempt: action.payload.attempt, delayMs: action.payload.delayMs, reason: action.payload.reason } };

    case "CANCEL_REQUESTED":
      return state.isTurnActive || state.isStreaming ? { ...state, isCancelling: true } : state;

    case "CANCEL_SETTLED":
      return { ...state, isCancelling: false };

    case "REDRAW":
      return { ...state, redrawCount: state.redrawCount + 1 };

    case "RESYNC_SESSION": {
      const next = reconcile(state, action.messages, true);
      return {
        ...state,
        transcriptEpoch: next.transcriptEpoch,
        messages: [...next.messages, { id: nextMessageId(), role: "system", text: action.notice, timestamp: Date.now() }],
        streamingText: "",
        isStreaming: false,
        isTurnActive: false,
        isCancelling: false,
        pendingApproval: null,
      };
    }

    case "TOOL_EXECUTE": {
      const toolCalls = new Map(state.toolCalls);
      const key = `${action.payload.toolName}-${Date.now()}`;
      state = { ...state, retryNotice: null };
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
            },
          ],
        };
      }
      return { ...state, toolCalls };
    }

    case "TOOL_APPROVAL_REQUESTED":
      return {
        ...state,
        pendingApproval: {
          requestId: action.payload.requestId,
          toolName: action.payload.toolName,
          args: action.payload.args,
          riskLevel: action.payload.riskLevel,
        },
      };

    case "TOOL_APPROVAL_RESOLVED":
      return { ...state, pendingApproval: null };

    case "SET_AGENTS":
      return {
        ...state,
        agents: action.agents,
        defaultAgent: action.defaultAgent,
        activeAgentId: state.activeAgentId ?? action.defaultAgent,
      };

    case "SET_ACTIVE_AGENT":
      return { ...state, activeAgentId: action.agentId };

    case "SET_PROVIDERS":
      return { ...state, providers: action.providers };

    case "SET_SESSIONS":
      return { ...state, sessions: action.sessions };

    case "SET_VIEW_MODE":
      return { ...state, viewMode: action.mode };

    case "PUSH_VIEW": {
      if (action.mode === state.viewMode) return state;
      return {
        ...state,
        viewStack: [...state.viewStack, state.viewMode],
        viewMode: action.mode,
      };
    }

    case "POP_VIEW": {
      if (state.viewStack.length === 0) {
        return { ...state, viewMode: "chat" };
      }
      const nextStack = state.viewStack.slice(0, -1);
      const prevMode = state.viewStack[state.viewStack.length - 1]!;
      return { ...state, viewStack: nextStack, viewMode: prevMode };
    }

    case "RESET_MESSAGES":
      return {
        ...state,
        transcriptEpoch: state.transcriptEpoch + 1,
        messages: [],
        streamingText: "",
        isStreaming: false,
      };

    case "PUSH_INPUT_HISTORY":
      return {
        ...state,
        inputHistory: [...state.inputHistory, action.text],
        historyIndex: -1,
      };

    case "SET_HISTORY_INDEX":
      return { ...state, historyIndex: action.index };

    case "SET_CONFIG":
      return {
        ...state,
        config: action.config,
        configPath: action.configPath,
      };

    case "SET_SESSION_TITLE":
      return { ...state, sessionTitle: action.title };

    case "SET_WORKSPACE":
      return { ...state, workspaceRoot: action.workspaceRoot };

    case "SET_TOOLS":
      return { ...state, tools: action.tools };

    case "SET_TURNS":
      return { ...state, turns: action.turns };

    case "LOAD_INPUT_HISTORY":
      // Anything typed before the file finished loading stays newest.
      return { ...state, inputHistory: [...action.entries, ...state.inputHistory].slice(-500) };

    case "LOAD_SESSION":
      return {
        ...state,
        ...reconcile(state, action.messages, action.sessionKey === state.sessionKey),
        sessionKey: action.sessionKey,
        sessionTitle: action.title ?? null,
        streamingText: "",
        isStreaming: false,
        viewMode: "chat",
        viewStack: [],
      };

    case "SET_MODE":
      return { ...state, mode: action.mode };

    default:
      return state;
  }
}
