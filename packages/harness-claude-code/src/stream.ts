/** Reads the lines of `claude -p --output-format stream-json` for one turn. */
import { AgentTree, type AgentRun } from "./agents.js";

type Block = { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown>; tool_use_id?: string; content?: unknown; is_error?: boolean };
type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };

export type ClaudeEvent = {
  type: string;
  subtype?: string;
  session_id?: string;
  parent_tool_use_id?: string | null;
  apiKeySource?: string;
  model?: string;
  event?: { type: string; delta?: { type: string; text?: string } };
  message?: { content?: Block[] | string; usage?: Usage };
  task_id?: string;
  tool_use_id?: string;
  subagent_type?: string;
  status?: string;
  /** A user message echoed back by --replay-user-messages. */
  isReplay?: boolean;
  is_backgrounded?: boolean;
  rate_limit_info?: { unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number } | undefined> };
  result?: string;
  is_error?: boolean;
  usage?: Usage;
  modelUsage?: Record<string, { contextWindow?: number } | undefined>;
};

export type ToolRun = { id: string; name: string; input: Record<string, unknown>; ok: boolean; result: string };

export type EngineUsage = {
  model?: string;
  /** Where the CLI got its credential: "none" means the signed-in account. */
  apiKeySource?: string;
  /** Share of the context window the conversation takes, 0 to 100. */
  contextPercent?: number;
  fiveHour?: { usedPercentage: number; resetsAt: number };
  sevenDay?: { usedPercentage: number; resetsAt: number };
};

export type TurnHandlers = {
  onDelta?: (text: string) => void;
  /** Calls of the main conversation, except Agent calls: those arrive through onAgent. */
  onToolDone?: (run: ToolRun) => void;
  /** A top-level agent changed; it carries its whole subtree. */
  onAgent?: (run: AgentRun) => void;
  /** Text the main conversation wrote before a tool or agent call: it comes before it. */
  onSegment?: (text: string, reply: boolean) => void;
};

const isAgentTool = (name: string) => name === "Agent" || name === "Task";

const percent = (fraction: number) => Math.round(Math.max(0, Math.min(1, fraction)) * 100);

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c) => (c && typeof c === "object" && "text" in c ? String((c as { text: unknown }).text) : "")).join("\n");
}

export class TurnCollector {
  sessionId: string | undefined;
  readonly usage: EngineUsage = {};
  tokens: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number } | undefined;
  error: string | undefined;
  private readonly texts: string[] = [];
  private streamed = "";
  private readonly calls = new Map<string, { name: string; input: Record<string, unknown>; parent: string | null }>();
  private readonly background = new Set<string>();
  private lastContextTokens = 0;
  private finished = false;
  private segmented = 0;
  readonly agents: AgentTree;

  constructor(private readonly handlers: TurnHandlers = {}) {
    this.agents = new AgentTree(handlers.onAgent);
  }

  /** The main conversation's reply: text blocks in order, without what subagents wrote. */
  get text(): string {
    return (this.texts.length ? this.texts.join("\n\n") : this.streamed).trim();
  }

  /** The part of [text] written after the last tool or agent call. */
  get trailingText(): string {
    return this.texts.length ? this.texts.slice(this.segmented).join("\n\n").trim() : this.text;
  }

  /** A background agent ended and Claude hasn't started the turn in which it reports it. */
  awaitingReport = false;

  /** No report came after all: the last result stands. */
  settle(): void {
    this.awaitingReport = false;
    this.finished = true;
  }

  /** A result arrived and no background agent is still working. */
  get done(): boolean {
    return this.finished && this.background.size === 0;
  }

  /** What was written so far stays above whatever comes next (a tool, an agent, a new user message). */
  /** `reply`: an answer to the user, not a notice before a tool. */
  closeSegment(reply = false): void {
    const segment = this.texts.slice(this.segmented).join("\n\n").trim();
    this.segmented = this.texts.length;
    if (segment) this.handlers.onSegment?.(segment, reply);
  }

  feed(e: ClaudeEvent): void {
    if (e.session_id) this.sessionId = e.session_id;
    const main = !e.parent_tool_use_id;
    switch (e.type) {
      case "system":
        if (e.subtype === "init") {
          this.usage.apiKeySource = e.apiKeySource;
          this.usage.model = e.model;
          // Each turn of the conversation starts with one, also those Claude starts itself.
          this.finished = false;
          this.awaitingReport = false;
        } else if (e.subtype === "task_started") {
          if (e.is_backgrounded && e.task_id) this.background.add(e.task_id);
          if (e.tool_use_id) this.agents.describe(e.tool_use_id, { type: e.subagent_type, background: e.is_backgrounded });
        } else if (e.subtype === "task_notification") {
          // Claude reports a background agent in a turn of its own: the input stays open for it.
          if (e.task_id && this.background.delete(e.task_id) && this.finished) {
            this.finished = false;
            this.awaitingReport = true;
          }
          if (e.tool_use_id) this.agents.end(e.tool_use_id, e.status === "failed" ? "failed" : e.status === "stopped" ? "stopped" : "done");
        }
        return;
      case "stream_event": {
        const delta = main && e.event?.type === "content_block_delta" ? e.event.delta : undefined;
        if (delta?.type !== "text_delta" || !delta.text) return;
        // Text after a tool call is a new paragraph.
        const chunk = this.texts.length && this.streamed.endsWith("\u0000") ? `\n\n${delta.text}` : delta.text;
        this.streamed = this.streamed.replace(/\u0000$/, "") + chunk;
        this.handlers.onDelta?.(chunk);
        return;
      }
      case "assistant": {
        if (!Array.isArray(e.message?.content)) return;
        for (const block of e.message.content) {
          if (block.type === "tool_use" && block.id && block.name) {
            if (main) this.closeSegment();
            this.calls.set(block.id, { name: block.name, input: block.input ?? {}, parent: e.parent_tool_use_id ?? null });
            if (isAgentTool(block.name)) this.agents.start(block.id, block.input ?? {}, e.parent_tool_use_id ?? null);
            else if (e.parent_tool_use_id) this.agents.tool(e.parent_tool_use_id, block.id, block.name, block.input ?? {});
          } else if (block.type === "text" && block.text && main) {
            this.texts.push(block.text);
            this.streamed += "\u0000";
          } else if (block.type === "text" && block.text && e.parent_tool_use_id) {
            this.agents.text(e.parent_tool_use_id, block.text);
          }
        }
        const u = e.message.usage;
        if (main && u) {
          this.lastContextTokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
        }
        return;
      }
      case "user": {
        if (!Array.isArray(e.message?.content)) return;
        for (const block of e.message.content) {
          const id = block.type === "tool_result" ? block.tool_use_id : undefined;
          const call = id ? this.calls.get(id) : undefined;
          if (!id || !call) continue;
          const result = resultText(block.content);
          if (isAgentTool(call.name)) {
            // A background agent answers at once with Claude's launch note; it ends with its task_notification.
            if (!result.startsWith("Async agent launched")) this.agents.end(id, block.is_error ? "failed" : "done");
          } else if (!main) {
            this.agents.toolDone(id, !block.is_error, result);
          } else {
            this.handlers.onToolDone?.({ id, name: call.name, input: call.input, ok: !block.is_error, result });
          }
        }
        return;
      }
      case "rate_limit_event": {
        const windows = e.rate_limit_info?.unifiedWindows;
        for (const [from, to] of [["five_hour", "fiveHour"], ["seven_day", "sevenDay"]] as const) {
          const w = windows?.[from];
          if (w?.utilization !== undefined) this.usage[to] = { usedPercentage: percent(w.utilization), resetsAt: w.resetsAt ?? 0 };
        }
        return;
      }
      case "result": {
        this.finished = true;
        // An agent still works in the background: what was answered can't wait for it.
        if (this.background.size > 0) this.closeSegment(true);
        // `subtype` says "success" even for "Login expired": is_error is what counts.
        this.error = e.is_error ? e.result || e.subtype || "error" : undefined;
        // A message sent mid-turn can get its own result: add them up.
        if (e.usage) {
          const sum = (a: number | undefined, b: number | undefined) => (a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0));
          this.tokens = {
            inputTokens: sum(this.tokens?.inputTokens, e.usage.input_tokens),
            outputTokens: sum(this.tokens?.outputTokens, e.usage.output_tokens),
            cacheReadTokens: sum(this.tokens?.cacheReadTokens, e.usage.cache_read_input_tokens),
            cacheWriteTokens: sum(this.tokens?.cacheWriteTokens, e.usage.cache_creation_input_tokens),
          };
        }
        const model = this.usage.model;
        const window = (model ? e.modelUsage?.[model]?.contextWindow : undefined) ?? Object.values(e.modelUsage ?? {})[0]?.contextWindow;
        if (window && this.lastContextTokens) this.usage.contextPercent = percent(this.lastContextTokens / window);
        return;
      }
    }
  }
}
