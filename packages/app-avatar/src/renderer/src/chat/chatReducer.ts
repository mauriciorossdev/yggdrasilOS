import type { AgentRunInfo, EngineAgentPayload } from "@yggdrasil/ui-kit";
import { t } from "../i18n/index.js";
import type {
  AgentInfo,
  ChatDeltaPayload,
  ChatFinalPayload,
  ChatSegmentPayload,
  ProviderInfo,
  ToolApprovalRequestedPayload,
  ToolApprovalResolvedPayload,
  ToolExecutePayload,
  TurnEndPayload,
} from "../types.js";
import { fallbackReplyText, isJunkReply } from "./fallbackReply.js";

export type MessageRole = "user" | "assistant" | "system" | "tool" | "agent";

export type ChatMessage = {
  id: string;
  role: MessageRole;
  text: string;
  timestamp: number;
  toolName?: string;
  toolStatus?: "running" | "ok" | "error";
  toolArgs?: Record<string, unknown>;
  /** A subagent's section, drawn like in the desktop chat. */
  agent?: AgentRunInfo;
};

export type PendingApproval = {
  requestId: string;
  toolName: string;
  args: Record<string, unknown>;
  riskLevel?: "destructive" | "moderate" | "safe";
  deletesFiles?: boolean;
};

export type ChatState = {
  sessionKey: string | null;
  messages: ChatMessage[];
  streamingText: string;
  isStreaming: boolean;
  isTurnActive: boolean;
  /** The user stopped this turn: what still arrives from it is ignored. */
  stopped: boolean;
  /** The model answered and only waits for its background agents. */
  awaitingAgents: boolean;

  agents: AgentInfo[];
  activeAgentId: string | null;
  defaultAgent: string | null;

  providers: ProviderInfo[];

  /** Oldest first; several can be waiting when a turn delegates. */
  pendingApprovals: PendingApproval[];
  runningTools: string[];
};

export function initialChatState(): ChatState {
  return {
    sessionKey: null,
    messages: [],
    streamingText: "",
    isStreaming: false,
    isTurnActive: false,
    stopped: false,
    awaitingAgents: false,
    agents: [],
    activeAgentId: null,
    defaultAgent: null,
    providers: [],
    pendingApprovals: [],
    runningTools: [],
  };
}

export type ChatAction =
  | { type: "SET_SESSION_KEY"; sessionKey: string }
  | { type: "SWITCH_AGENT"; agentId: string; sessionKey: string }
  | { type: "ADD_USER_MESSAGE"; text: string }
  | { type: "ADD_SYSTEM_MESSAGE"; text: string }
  | { type: "CHAT_DELTA"; payload: ChatDeltaPayload }
  | { type: "CHAT_SEGMENT"; payload: ChatSegmentPayload }
  | { type: "CHAT_FINAL"; payload: ChatFinalPayload }
  | { type: "STOP" }
  | { type: "ENGINE_AGENT"; payload: EngineAgentPayload }
  | { type: "TURN_START" }
  | { type: "TURN_END"; payload: TurnEndPayload }
  | { type: "TOOL_EXECUTE"; payload: ToolExecutePayload }
  | { type: "TOOL_APPROVAL_REQUESTED"; payload: ToolApprovalRequestedPayload }
  | { type: "TOOL_APPROVAL_RESOLVED"; payload: ToolApprovalResolvedPayload }
  | { type: "SET_AGENTS"; agents: AgentInfo[]; defaultAgent: string }
  | { type: "SET_PROVIDERS"; providers: ProviderInfo[] };

/** The section of a turn that was stopped: nothing in it is still working. */
function halted(agent: AgentRunInfo): AgentRunInfo {
  const live = agent.status === "running" || agent.status === "waiting";
  return {
    ...agent,
    status: live ? "stopped" : agent.status,
    steps: agent.steps.map((step) => (step.kind === "agent" ? { ...step, agent: halted(step.agent) } : step)),
  };
}

/** A subagent working on its own, while the conversation goes on. */
export function isWorking(agent: AgentRunInfo | undefined): boolean {
  return !!agent?.background && (agent.status === "running" || agent.status === "waiting");
}

let messageCounter = 0;
function nextMessageId(): string {
  return `msg-${++messageCounter}`;
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "SET_SESSION_KEY":
      return { ...state, sessionKey: action.sessionKey };

    // A conversation stays with the engine that holds its history, so another agent starts a new one.
    case "SWITCH_AGENT":
      return {
        ...initialChatState(),
        agents: state.agents,
        providers: state.providers,
        defaultAgent: state.defaultAgent,
        activeAgentId: action.agentId,
        sessionKey: action.sessionKey,
      };

    case "ADD_USER_MESSAGE":
      return {
        ...state,
        awaitingAgents: false,
        messages: [...state.messages, { id: nextMessageId(), role: "user", text: action.text, timestamp: Date.now() }],
      };

    case "ADD_SYSTEM_MESSAGE":
      return {
        ...state,
        messages: [...state.messages, { id: nextMessageId(), role: "system", text: action.text, timestamp: Date.now() }],
      };

    case "STOP": {
      // What was already written stays.
      const partial: ChatMessage[] = state.streamingText.trim()
        ? [{ id: nextMessageId(), role: "assistant", text: state.streamingText.trim(), timestamp: Date.now() }]
        : [];
      return {
        ...state,
        messages: [
          ...state.messages.map((m) => (m.agent ? { ...m, agent: halted(m.agent) } : m)),
          ...partial,
          { id: nextMessageId(), role: "system", text: t("chat.stopped"), timestamp: Date.now() },
        ],
        streamingText: "",
        isStreaming: false,
        isTurnActive: false,
        stopped: true,
        awaitingAgents: false,
        pendingApprovals: [],
        runningTools: [],
      };
    }

    case "ENGINE_AGENT": {
      if (state.stopped) return state;
      const { agent } = action.payload;
      const id = `agent-${agent.id}`;
      const message: ChatMessage = { id, role: "agent", text: agent.name, timestamp: agent.startedAt, agent };
      // Updated in place, so the section stays where the agent was started.
      const known = state.messages.some((m) => m.id === id);
      return { ...state, messages: known ? state.messages.map((m) => (m.id === id ? message : m)) : [...state.messages, message] };
    }

    case "CHAT_DELTA":
      if (state.stopped) return state;
      return {
        ...state,
        streamingText: state.streamingText ? state.streamingText + action.payload.text : action.payload.text.trimStart(),
        isStreaming: true,
        awaitingAgents: false,
      };

    case "CHAT_SEGMENT": {
      if (state.stopped) return state;
      const text = action.payload.text.trim();
      const shown: ChatMessage[] =
        text && !isJunkReply(text) ? [{ id: nextMessageId(), role: "assistant", text, timestamp: Date.now() }] : [];
      const awaitingAgents = action.payload.reply === true && state.messages.some((m) => isWorking(m.agent));
      return { ...state, messages: [...state.messages, ...shown], streamingText: "", isStreaming: false, awaitingAgents };
    }

    case "CHAT_FINAL":
      if (state.stopped) return { ...state, stopped: false, streamingText: "", isStreaming: false };
      return {
        ...state,
        messages: [
          ...state.messages,
          {
            id: nextMessageId(),
            role: "assistant",
            text: fallbackReplyText(action.payload.closingText ?? action.payload.text, state.messages),
            timestamp: Date.now(),
          },
        ],
        streamingText: "",
        isStreaming: false,
        awaitingAgents: false,
      };

    case "TURN_START":
      return { ...state, isTurnActive: true, stopped: false, awaitingAgents: false };

    case "TURN_END":
      return { ...state, isTurnActive: false };

    case "TOOL_EXECUTE": {
      if (state.stopped) return state;
      const { toolName, status } = action.payload;
      if (status === "running") {
        return { ...state, runningTools: [...state.runningTools, toolName] };
      }
      return {
        ...state,
        runningTools: state.runningTools.filter((n) => n !== toolName),
        messages: [
          ...state.messages,
          {
            id: nextMessageId(),
            role: "tool",
            text: action.payload.result ?? action.payload.error ?? "",
            timestamp: Date.now(),
            toolName,
            toolStatus: status,
            toolArgs: action.payload.args,
          },
        ],
      };
    }

    case "TOOL_APPROVAL_REQUESTED":
      return {
        ...state,
        pendingApprovals: [
          ...state.pendingApprovals,
          {
            requestId: action.payload.requestId,
            toolName: action.payload.toolName,
            args: action.payload.args,
            riskLevel: action.payload.riskLevel,
            deletesFiles: action.payload.deletesFiles,
          },
        ],
      };

    case "TOOL_APPROVAL_RESOLVED": {
      // The gateway can also resolve this on its own after a timeout
      // (default-deny) — without a message here, a timed-out approval just
      // silently vanishes with no indication anything happened.
      const label = action.payload.approved ? t("chat.approved") : t("chat.denied");
      return {
        ...state,
        pendingApprovals: state.pendingApprovals.filter((a) => a.requestId !== action.payload.requestId),
        messages: [
          ...state.messages,
          {
            id: nextMessageId(),
            role: "system",
            text: `${label}: ${action.payload.toolName}`,
            timestamp: Date.now(),
          },
        ],
      };
    }

    case "SET_AGENTS":
      return {
        ...state,
        agents: action.agents,
        defaultAgent: action.defaultAgent,
        activeAgentId: state.activeAgentId ?? action.defaultAgent,
      };

    case "SET_PROVIDERS":
      return { ...state, providers: action.providers };

    default:
      return state;
  }
}
