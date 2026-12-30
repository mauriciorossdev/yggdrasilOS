import type { AgentConfig, YggdrasilConfig } from "@yggdrasil/config";
import { resolveAgent, resolveProviderConfig,
  resolveAgentModel,
} from "@yggdrasil/config";
import { resolveContext } from "@yggdrasil/context-runtime";
import type {
  ChannelPlugin,
  ChannelTurnAdmission,
  ChatMessage,
  EventBus,
  NormalizedInboundMessage,
  OutboundContext,
  OutboundFinal,
  ToolApprovalHandler,
  HarnessAttemptResult,
  TurnSteering,
  HostTool,
} from "@yggdrasil/sdk";
import type { ApprovalMode } from "@yggdrasil/tools-sdk";
import { getChannel, getHarness, getProvider, listHarnesses } from "@yggdrasil/kernel";
import { selectHarness, BUILTIN_ECHO_HARNESS_ID } from "@yggdrasil/harness-runtime";
import {
  getSessionStore,
  maybeCompactSession,
  trimHistoryToTokenBudget,
  compactSummarize,
  compactTruncate,
  type SessionStore,
  type SessionMessage,
} from "@yggdrasil/sessions";
import { OPENAI_COMPAT_PROVIDER_ID } from "@yggdrasil/provider-openai-compat";

export type ReplyDispatcherOptions = {
  config: YggdrasilConfig;
  workspaceRoot?: string;
  sessionStore?: SessionStore | null;
  onBlock?: (text: string) => void;
  approveTool?: ToolApprovalHandler;
  events?: EventBus;
  approvalMode?: ApprovalMode;
  signal?: AbortSignal;
  steering?: TurnSteering;
  hostTools?: () => Promise<HostTool[]>;
};

export type DispatchResult = {
  replyText: string;
  /** The part of [replyText] after the last tool call, when the engine tells them apart. */
  closingText?: string;
  harnessId: string;
  sessionKey: string;
  /** How the harness says the turn went ("ok", "error", "cancelled"…). */
  outcome?: HarnessAttemptResult["classification"];
  usage?: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number };
};

async function createSummarizeFn(
  config: YggdrasilConfig,
  agent: AgentConfig,
): Promise<((messages: ChatMessage[]) => Promise<string>) | undefined> {
  const { provider: providerId, model: agentModel } = await resolveAgentModel(config, agent, getProvider);
  const provider = getProvider(providerId);
  if (!provider?.chatComplete) return undefined;

  const providerCfg = resolveProviderConfig(config, providerId);
  const apiKey = await provider.resolveApiKey?.({ config: providerCfg });
  if (!apiKey && providerId === OPENAI_COMPAT_PROVIDER_ID) return undefined;

  const defaultModel =
    (providerCfg.defaultModel as string | undefined) ?? agentModel ?? "gpt-4o-mini";

  return async (messages: ChatMessage[]) => {
    const transcript = messages.map((m) => `${m.role}: ${m.content}`).join("\n");
    const result = await provider.chatComplete!(
      { config: providerCfg },
      {
        model: defaultModel,
        messages: [
          {
            role: "system",
            content:
              "Resume esta conversación en ≤200 palabras preservando hechos y decisiones.",
          },
          { role: "user", content: transcript },
        ],
      },
    );
    return result.text;
  };
}

export class ReplyDispatcher {
  private readonly sessionStore: SessionStore | null;

  constructor(private readonly options: ReplyDispatcherOptions) {
    this.sessionStore = options.sessionStore ?? getSessionStore();
  }

  async dispatchToHarness(message: NormalizedInboundMessage): Promise<DispatchResult> {
    const requestedAgentId = message.metadata?.agentId as string | undefined;
    // Engines such as Claude Code are agents no config file lists.
    const virtual = requestedAgentId ? getHarness(requestedAgentId)?.harness.virtualAgent : undefined;
    const agent: AgentConfig = virtual
      ? { id: virtual.id, label: virtual.label, provider: virtual.provider, harness: virtual.id }
      : resolveAgent(this.options.config, requestedAgentId);
    if (requestedAgentId && agent.id !== requestedAgentId) {
      // resolveAgent fell back (e.g. the phone's "assistant" on a desktop project): say so.
      console.warn(`[turn] agent "${requestedAgentId}" not configured here; using "${agent.id}" for ${message.sessionKey}`);
    }
    // A per-message provider/model override (e.g. a UI model picker) takes
    // precedence over the resolved agent's own defaults, without mutating
    // the agent's stored config — same metadata-passthrough pattern agentId
    // itself already uses.
    const overrideProvider = message.metadata?.provider as string | undefined;
    const own = overrideProvider
      ? { provider: overrideProvider, model: agent.model }
      : await resolveAgentModel(this.options.config, agent, getProvider);
    const provider = own.provider;
    const modelId = (message.metadata?.model as string | undefined) ?? own.model;
    const compactBeforeTurn = this.options.config.harness?.compactBeforeTurn !== false;

    if (this.sessionStore) {
      await this.sessionStore.appendUser(message.sessionKey, message.body);
    }

    let history: ChatMessage[] | undefined;
    if (this.sessionStore) {
      if (compactBeforeTurn) {
        const summarize = await createSummarizeFn(this.options.config, agent);
        history = await maybeCompactSession({
          sessionKey: message.sessionKey,
          store: this.sessionStore,
          config: this.options.config,
          summarize,
        });
      } else {
        history = await this.sessionStore.getHistoryBeforeLastUser(message.sessionKey);
      }

      const maxTokens = this.options.config.sessions?.maxTokens;
      if (history && maxTokens) {
        history = trimHistoryToTokenBudget(history, maxTokens);
      }
    }

    const pinnedHarness = agent.harness ? getHarness(agent.harness) : undefined;
    const selection = pinnedHarness
      ? { harness: pinnedHarness.harness, harnessId: agent.harness!, reason: "agent-pinned" as const, candidates: [] }
      : selectHarness({
          config: this.options.config,
          provider,
          modelId,
          runtime: "default",
        });

    // A conversation stays with the engine that keeps its history: another one wouldn't know what was said.
    const owner = await engineOwning(this.options.workspaceRoot, message.sessionKey);
    const takenBy = owner && owner.harness.id !== selection.harness.id && history?.some((m) => m.role === "assistant") ? owner.harness : undefined;

    const turnStarted = Date.now();
    void this.options.events?.emit("turn.start", {
      sessionKey: message.sessionKey,
      agentId: agent.id,
      harnessId: selection.harnessId,
      messagePreview: message.body.slice(0, 100),
    });

    const contextMessages: ChatMessage[] = [];

    if (agent.systemPrompt) {
      contextMessages.push({ role: "system", content: agent.systemPrompt });
    }

    // Per-message extra context (a terminal started with `--system`, e.g. an Agent Flow node's role): added after the
    // agent's own prompt, like the provider/model override, without touching the agent's stored config.
    const systemAppend = message.metadata?.systemAppend;
    if (typeof systemAppend === "string" && systemAppend.trim()) {
      contextMessages.push({ role: "system", content: systemAppend });
    }

    // Project-wide preference (Settings), layered on top of every agent's
    // own system prompt rather than replacing it — set once, applies to
    // every agent's turns in this project.
    if (this.options.config.language) {
      contextMessages.push({
        role: "system",
        content: `Always respond in ${this.options.config.language}, regardless of what language the user writes in, unless they explicitly ask you to switch languages.`,
      });
    }

    // State the current tool-approval mode explicitly every turn, even when
    // it isn't "plan" — the mode can change between turns (the user cycles
    // it with Shift+Tab), and without a fresh, authoritative status line the
    // model tends to keep echoing whatever it said about approval/plan mode
    // in its own earlier replies (now baked into conversation history) even
    // after the mode has actually changed.
    const modeNotice: Record<ApprovalMode, string> = {
      auto: "Tool-approval mode: Manual. Safe tools run automatically; moderate or destructive tools will prompt the user for approval before running.",
      "auto-safe": "Tool-approval mode: Auto. Safe and moderate tools run automatically; destructive tools will prompt the user for approval before running.",
      plan:
        "You are running in Plan Mode: a read-only investigation mode. Tools that only read or inspect " +
        "(list files, read files, search, browse) run normally. Any tool that would write, delete, move, " +
        "execute code/shell commands, or otherwise change state is automatically blocked before it runs — " +
        "do not attempt to call them, you will just get an error. Investigate as needed, then present the " +
        "user with a concrete plan or your findings and wait for them to exit Plan Mode before any action is taken.",
      restrict: "Tool-approval mode: Restrict. Every tool call, including ones that only read data, requires the user's explicit approval before it runs.",
      yolo: "Tool-approval mode: Yolo. Every tool call, including destructive ones, runs immediately with no approval prompt — act freely, you are not in Plan Mode and nothing is blocked.",
    };
    contextMessages.push({ role: "system", content: modeNotice[this.options.approvalMode ?? "auto"] });

    const providerIds = agent.contextProviders ?? this.options.config.context?.defaultProviders ?? [];
    if (providerIds.length > 0) {
      const tokenBudget = this.options.config.context?.tokenBudget;
      const assembled = await resolveContext(
        {
          sessionKey: message.sessionKey,
          agentId: agent.id,
          workspaceRoot: this.options.workspaceRoot ?? process.cwd(),
          config: {},
          globalConfig: this.options.config,
          metadata: message.metadata,
        },
        providerIds,
        tokenBudget,
      );
      contextMessages.push(...assembled);
    }

    if (contextMessages.length > 0) {
      if (history && history.length > 0 && history[0]!.role === "system") {
        history = [...contextMessages, ...history.slice(1)];
      } else {
        history = [...contextMessages, ...(history ?? [])];
      }
    }

    const harnessId = selection.harnessId;
    // Echo answers only for the "builtin" provider, or when a harness is pinned. Echoing the message back for a real
    // provider that isn't there looked like an answer and hid what was wrong; a harness that can't run (no API key)
    // says why in its own reply.
    const isPinned = selection.reason === "pinned" || selection.reason === "agent-pinned";
    const nothingToAnswer = !isPinned && harnessId === BUILTIN_ECHO_HARNESS_ID && provider !== "builtin";

    const result: HarnessAttemptResult = takenBy
      ? {
          text: `This conversation belongs to ${takenBy.label}. Open a new chat to use another agent.`,
          classification: "error",
        }
      : nothingToAnswer
      ? {
          text: `No provider "${provider}" is available. Choose another model, or set one up in Settings → Providers.`,
          classification: "error",
        }
      : await selection.harness.runAttempt({
          sessionKey: message.sessionKey,
          provider,
          modelId,
          message: message.body,
          history,
          metadata: message.metadata,
          onDelta: this.options.onBlock,
          approveTool: this.options.approveTool,
          workspaceRoot: this.options.workspaceRoot,
          events: this.options.events,
          approvalMode: this.options.approvalMode,
          signal: this.options.signal,
          steering: this.options.steering,
          hostTools: this.options.hostTools,
          systemPrompt: agent.systemPrompt,
          confirmDeletes: this.options.config.harness?.confirmDeletes,
        });

    if (this.sessionStore) {
      if (result.sessionAppend?.length) {
        await this.sessionStore.appendMessages(message.sessionKey, result.sessionAppend);
      }
      // Empty `historyText`: everything said is already saved, in its place.
      const closing = result.historyText ?? result.text;
      const saidAlready = result.sessionAppend?.some((m) => m.role === "assistant" && m.content);
      if (closing || !saidAlready) await this.sessionStore.appendAssistant(message.sessionKey, closing);
    }

    void this.options.events?.emit("turn.end", {
      sessionKey: message.sessionKey,
      harnessId,
      classification: result.classification,
      durationMs: Date.now() - turnStarted,
    });

    return {
      replyText: result.text,
      closingText: result.historyText,
      harnessId,
      sessionKey: message.sessionKey,
      outcome: result.classification,
      usage: result.usage,
    };
  }

  async deliverToChannel(
    channelId: string,
    accountId: string,
    sessionKey: string,
    text: string,
  ): Promise<void> {
    const channel = getChannel(channelId);
    if (!channel?.outbound) {
      return;
    }
    const ctx: OutboundContext = { channelId, accountId, sessionKey };
    if (channel.outbound.sendFinal) {
      const final: OutboundFinal = { text };
      await channel.outbound.sendFinal(ctx, final);
    } else if (channel.outbound.sendText) {
      await channel.outbound.sendText(ctx, text);
    }
  }
}

export type CompactSessionNowOptions = {
  sessionKey: string;
  store: SessionStore;
  config: YggdrasilConfig;
  agentId?: string;
};

export type CompactSessionNowResult = {
  compacted: boolean;
  before: number;
  after: number;
};

async function engineOwning(workspaceRoot: string | undefined, sessionKey: string) {
  if (!workspaceRoot) return undefined;
  for (const entry of listHarnesses()) {
    if (await entry.harness.ownsSession?.(workspaceRoot, sessionKey)) return entry;
  }
  return undefined;
}

export async function compactSessionNow(
  options: CompactSessionNowOptions,
): Promise<CompactSessionNowResult> {
  const { sessionKey, store, config, agentId } = options;
  const record = await store.get(sessionKey);
  const before = record?.messages.length ?? 0;
  if (!record || before === 0) {
    return { compacted: false, before, after: before };
  }

  const agent = resolveAgent(config, agentId);
  const summarize = await createSummarizeFn(config, agent);
  const maxMessages = config.sessions?.maxMessages ?? 50;
  const keepRecent = Math.min(10, maxMessages);
  const policy = config.sessions?.compactionPolicy ?? "summarize";

  let compacted: SessionMessage[];
  if (policy === "summarize" && summarize) {
    try {
      compacted = await compactSummarize(record.messages, { keepRecent, summarize });
    } catch {
      compacted = compactTruncate(record.messages, keepRecent);
    }
  } else {
    compacted = compactTruncate(record.messages, keepRecent);
  }

  await store.replaceMessages(sessionKey, compacted, {
    lastCompactedAt: Date.now(),
    summarizedThroughIndex: Math.max(0, before - keepRecent),
  });

  return { compacted: true, before, after: compacted.length };
}

export type RunChannelTurnParams = {
  message: NormalizedInboundMessage;
  config: YggdrasilConfig;
  workspaceRoot?: string;
  admission?: ChannelTurnAdmission;
  sessionStore?: SessionStore | null;
  onBlock?: (text: string) => void;
  onDelta?: (text: string) => void;
  approveTool?: ToolApprovalHandler;
  events?: EventBus;
  approvalMode?: ApprovalMode;
  /** Abort to cancel the turn in flight (see HarnessAttemptParams.signal). */
  signal?: AbortSignal;
  /** Messages the user adds while the turn runs (see HarnessAttemptParams.steering). */
  steering?: TurnSteering;
  hostTools?: () => Promise<HostTool[]>;
};

export type RunChannelTurnResult = {
  admission: ChannelTurnAdmission;
  replyText?: string;
  closingText?: string;
  sessionKey: string;
  harnessId?: string;
  outcome?: DispatchResult["outcome"];
  usage?: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number };
};

function resolveAdmission(
  requested: ChannelTurnAdmission | undefined,
  message: NormalizedInboundMessage,
): ChannelTurnAdmission {
  if (requested) return requested;
  if (!message.body.trim()) return "drop";
  return "dispatch";
}

/**
 * What answers permission requests when the caller has no one to ask (a channel, a scheduled job):
 * nothing, so they are refused — unless the project says `harness.toolApproval: "never"`, which is
 * the explicit way to run without approvals.
 */
export function defaultApprover(config: RunChannelTurnParams["config"]): ToolApprovalHandler | undefined {
  return config.harness?.toolApproval === "never" ? async (request) => !request.carriesSecret && !request.deletesFiles : undefined;
}

export async function runChannelTurn(params: RunChannelTurnParams): Promise<RunChannelTurnResult> {
  const admission = resolveAdmission(params.admission, params.message);

  if (admission === "drop") {
    return { admission, sessionKey: params.message.sessionKey };
  }

  if (admission === "observeOnly") {
    return { admission, sessionKey: params.message.sessionKey };
  }

  const dispatcher = new ReplyDispatcher({
    config: params.config,
    workspaceRoot: params.workspaceRoot,
    sessionStore: params.sessionStore,
    onBlock: params.onDelta ?? params.onBlock,
    approveTool: params.approveTool ?? defaultApprover(params.config),
    events: params.events,
    approvalMode: params.approvalMode,
    signal: params.signal,
    steering: params.steering,
    hostTools: params.hostTools,
  });

  const dispatch = await dispatcher.dispatchToHarness(params.message);

  await dispatcher.deliverToChannel(
    params.message.channelId,
    params.message.accountId,
    params.message.sessionKey,
    dispatch.replyText,
  );

  return {
    admission: "dispatch",
    replyText: dispatch.replyText,
    closingText: dispatch.closingText,
    harnessId: dispatch.harnessId,
    outcome: dispatch.outcome,
    sessionKey: params.message.sessionKey,
    usage: dispatch.usage,
  };
}

export function ingestInboundMessage(message: NormalizedInboundMessage): NormalizedInboundMessage {
  return {
    ...message,
    timestamp: message.timestamp ?? Date.now(),
    body: message.body.trim(),
  };
}

export function getChannelForMessage(channelId: string): ChannelPlugin | undefined {
  return getChannel(channelId);
}
