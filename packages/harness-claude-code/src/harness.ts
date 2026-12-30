import type { ChildProcess } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import spawn from "cross-spawn";
import { deletesFiles } from "@yggdrasil/harness-llm";
import type { AgentHarness, ChatMessage, HostTool, HarnessAttemptParams, HarnessAttemptResult, SteeredMessage } from "@yggdrasil/sdk";
import { startBridge, type PermissionReply, type PermissionRequest } from "./bridge.js";
import { claudeArgs, claudeEnv, safeModel, stopClaude } from "./claude.js";
import { EngineState } from "./state.js";
import type { AgentRun } from "./agents.js";
import { messagesFor, type Messages } from "./messages.js";
import { TurnCollector, type ClaudeEvent, type ToolRun } from "./stream.js";

export const CLAUDE_CODE_ID = "claude-code";
/** `name` of the history entry that holds a subagent section. */
export const AGENT_ENTRY = "yggdrasil:agent";
const MAX_RESULT_CHARS = 20_000;
const READ_TOOLS = new Set(["Read", "Glob", "Grep", "WebFetch", "WebSearch"]);
const SAFE_TOOLS = new Set(["Read", "Glob", "Grep"]);
// Not "yggdrasil": the app's own pane server has that name in the user's settings.
const HOST_SERVER = "yggdrasil_team";
const HOST_PREFIX = `mcp__${HOST_SERVER}__`;
// Delegated work runs inside the tool call, and it can take a long while.
const HOST_TOOL_TIMEOUT_MS = 60 * 60 * 1000;

export type ClaudeCodeOptions = {
  /** For tests: what to run instead of `claude`. */
  command?: string;
  prefixArgs?: string[];
  stateDir?: string;
  approverPath?: string;
};

// One exit hook for however many harnesses exist: claude outlives a gateway that just exits.
const live = new Set<ChildProcess>();
const stopAll = () => {
  for (const child of live) stopClaude(child);
};
process.once("exit", stopAll);

/** Claude's names for what `deletesFiles` knows as `run_command` and `write_file`. */
function removes(tool: string, input: Record<string, unknown>, root: string): boolean {
  if (tool === "Bash" || tool === "PowerShell") return deletesFiles("run_command", { command: input.command, cwd: root }, root);
  if (tool === "Write") return deletesFiles("write_file", { path: input.file_path }, root);
  return deletesFiles(tool.replace(HOST_PREFIX, ""), input, root);
}

const clip = (text: string, say: Messages) => (text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n… ${say.truncated}` : text);

/** How long to wait for Claude to start reporting a background agent that ended. */
const REPORT_WAIT_MS = 30_000;

export function createClaudeCodeHarness(options: ClaudeCodeOptions = {}): AgentHarness {
  const state = new EngineState(options.stateDir);
  const command = options.command ?? "claude";
  const approverPath = options.approverPath ?? fileURLToPath(new URL("./approver.js", import.meta.url));
  // Two processes resuming the same Claude session would tangle its history.
  const busy = new Set<string>();
  const reply = (text: string, classification: HarnessAttemptResult["classification"] = "error"): HarnessAttemptResult => ({
    text,
    classification,
    metadata: { harnessId: CLAUDE_CODE_ID },
  });

  const harness: AgentHarness = {
    id: CLAUDE_CODE_ID,
    label: "Claude Code",
    virtualAgent: {
      id: CLAUDE_CODE_ID,
      label: "Claude Code",
      provider: CLAUDE_CODE_ID,
      models: [
        { id: "opus", label: "Claude Opus" },
        { id: "sonnet", label: "Claude Sonnet" },
        { id: "haiku", label: "Claude Haiku" },
      ],
    },
    supports(ctx) {
      return ctx.provider === CLAUDE_CODE_ID ? { supported: true, priority: 100 } : { supported: false, reason: "only for the claude-code provider" };
    },
    async ownsSession(workspaceRoot, sessionKey) {
      return (await state.session(workspaceRoot, sessionKey)) !== undefined;
    },
    dispose() {
      stopAll();
    },

    async runAttempt(params: HarnessAttemptParams): Promise<HarnessAttemptResult> {
      const key = `${params.workspaceRoot}::${params.sessionKey}`;
      if (busy.has(key)) return reply(messagesFor(params.metadata?.uiLanguage).busy);
      busy.add(key);
      try {
        return await attempt(params);
      } catch (error) {
        // A thrown error would skip turn.end and leave the chat looking busy.
        return reply(error instanceof Error ? error.message : String(error));
      } finally {
        busy.delete(key);
      }
    },
  };

  return harness;

  async function attempt(params: HarnessAttemptParams): Promise<HarnessAttemptResult> {
    const root = params.workspaceRoot;
    const { sessionKey, approveTool, signal, events } = params;
    const say = messagesFor(params.metadata?.uiLanguage);
    if (!root) return reply(say.noFolder);

    const hasReplies = params.history?.some((m) => m.role === "assistant");
    let resume = await state.session(root, sessionKey);
    // The conversation was reset: start a new one in Claude too.
    if (resume && hasReplies === false) resume = undefined;
    if (resume === undefined && hasReplies) {
      return reply(say.otherEngine);
    }
    // Claimed before anything can fail, so a first turn that errors doesn't lock the engine out.
    await state.setSession(root, sessionKey, resume ?? "");

    if (!(await state.isTrusted(root))) {
      const trusted = await approveTool?.({
        sessionKey,
        toolName: say.trustTitle,
        // The bar shows `command`: say what saying yes means, not only the path.
        args: { command: `${root} — ${say.trustWarning}`, folder: root },
        riskLevel: "moderate",
      });
      if (!trusted) return reply(say.notTrusted, "cancelled");
      await state.trust(root);
    }
    if (signal?.aborted) return reply(say.stopped, "cancelled");

    const mode = params.approvalMode ?? "auto";
    const sessionAppend: ChatMessage[] = [];
    const onToolDone = (run: ToolRun) => {
      const result = clip(run.result, say);
      // `toolStatus` is for reloading the card: a failed call must not come back as done.
      const entry: ChatMessage & { toolStatus: "ok" | "error" } = { role: "tool", content: result, tool_call_id: run.id, name: run.name, toolStatus: run.ok ? "ok" : "error" };
      sessionAppend.push({ role: "assistant", content: "", tool_calls: [{ id: run.id, name: run.name, arguments: JSON.stringify(run.input) }] }, entry);
      void events?.emit("tool.execute", {
        sessionKey,
        toolName: run.name,
        status: run.ok ? "ok" : "error",
        args: run.input,
        result: run.ok ? result : undefined,
        error: run.ok ? undefined : result,
      });
    };
    // One history entry per top-level agent, placed where it started and kept up to date. The
    // text is for clients that only show it; `agentRun` rebuilds the section on reload.
    const saved = new Map<string, ChatMessage & { agentRun?: AgentRun }>();
    const onAgent = (agent: AgentRun) => {
      let entry = saved.get(agent.id);
      if (!entry) {
        entry = { role: "tool", name: AGENT_ENTRY, tool_call_id: agent.id, content: "" };
        saved.set(agent.id, entry);
        sessionAppend.push(entry);
      }
      entry.content = `Agent "${agent.name}": ${agent.status}`;
      entry.agentRun = agent;
      void events?.emit("engine.agent", { sessionKey, agent });
    };
    const onSegment = (text: string, reply: boolean) => {
      sessionAppend.push({ role: "assistant", content: text });
      // Sent as the tool starts, so a client can show (or say) it without waiting for the whole reply.
      void events?.emit("chat.segment", { sessionKey, text, ...(reply ? { reply } : {}) });
    };
    const turn = new TurnCollector({ onDelta: params.onDelta, onToolDone, onAgent, onSegment });
    turn.agents.stoppedMark = say.stoppedMark;

    let loaded: Promise<HostTool[]> | undefined;
    const hostTools = () => (loaded ??= params.hostTools?.() ?? Promise.resolve([]));

    // One question at a time: the chat shows a single approval bar.
    let queue: Promise<unknown> = Promise.resolve();
    const decide = async (request: PermissionRequest): Promise<PermissionReply> => {
      const allow: PermissionReply = { behavior: "allow", updatedInput: request.input };
      // Auto lets reading through (also outside the project) and still asks for everything else.
      const deletes = params.confirmDeletes === true && removes(request.tool_name, request.input, root);
      if (!deletes && (mode === "yolo" || (mode === "auto-safe" && READ_TOOLS.has(request.tool_name)))) return allow;
      // Yggdrasil's own tools say how risky they are, as they do for its own engine.
      const own = request.tool_name.startsWith(HOST_PREFIX) ? (await hostTools()).find((t) => HOST_PREFIX + t.name === request.tool_name) : undefined;
      if (!deletes && own?.riskLevel === "safe" && mode !== "restrict") return allow;
      const next = queue.then(async (): Promise<PermissionReply> => {
        if (signal?.aborted || !approveTool) return { behavior: "deny", message: say.notApproved };
        const agent = turn.agents.owner(request.tool_use_id)?.name;
        turn.agents.waiting(request.tool_use_id, true);
        const approved = await approveTool({
          sessionKey,
          toolName: agent ? `${request.tool_name} · ${agent}` : request.tool_name,
          args: request.input,
          riskLevel: own?.riskLevel ?? (SAFE_TOOLS.has(request.tool_name) ? "safe" : "moderate"),
          ...(deletes ? { deletesFiles: true } : {}),
        });
        turn.agents.waiting(request.tool_use_id, false);
        return approved ? allow : { behavior: "deny", message: say.denied };
      });
      queue = next.catch(() => {});
      return next;
    };

    const bridge = await startBridge(decide, params.hostTools && {
      list: async () => (await hostTools()).map((t) => ({ name: t.name, description: t.description, inputSchema: t.parameters })),
      call: async ({ name, arguments: args }) => {
        const tool = (await hostTools()).find((t) => t.name === name);
        if (!tool) return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
        const output = await tool.execute(args ?? {});
        const failed = (output as { delegated?: unknown } | null)?.delegated === false;
        return { content: [{ type: "text", text: typeof output === "string" ? output : JSON.stringify(output) }], ...(failed ? { isError: true } : {}) };
      },
    });
    const dir = await mkdtemp(join(tmpdir(), "ygg-claude-"));
    try {
      // In a private file, not in the arguments: it holds the bridge's token, and `ps` shows arguments.
      const mcpConfig = join(dir, "mcp.json");
      const env = { YGG_APPROVER_PORT: String(bridge.port), YGG_APPROVER_TOKEN: bridge.token, ELECTRON_RUN_AS_NODE: "1" };
      const server = (extra?: Record<string, string>) => ({ command: process.execPath, args: [approverPath], env: { ...env, ...extra } });
      await writeFile(
        mcpConfig,
        JSON.stringify({
          mcpServers: {
            yggdrasil_approver: server(),
            ...(params.hostTools ? { [HOST_SERVER]: server({ YGG_HOST_TOOLS: "1" }) } : {}),
          },
        }),
        { mode: 0o600 },
      );

      const userSettings = params.metadata?.claudeUserSettings === true;
      const args = claudeArgs({ mcpConfig, mode, model: params.modelId, resume: resume || undefined, userSettings, systemPrompt: params.systemPrompt });
      const child = spawn(command, [...(options.prefixArgs ?? []), ...args], { cwd: root, env: { ...claudeEnv(), ...(params.hostTools ? { MCP_TOOL_TIMEOUT: String(HOST_TOOL_TIMEOUT_MS) } : {}) }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      live.add(child);
      const stop = () => {
        // First: on its way out claude reports its agents as failed, and they were stopped.
        turn.agents.endAll("stopped");
        stopClaude(child);
      };
      signal?.addEventListener("abort", stop, { once: true });

      const steered: SteeredMessage[] = [];
      const delivered = (content: unknown) => {
        const at = steered.findIndex((m) => m.text === content);
        if (at < 0) return;
        const [message] = steered.splice(at, 1);
        turn.closeSegment(true);
        sessionAppend.push({ role: "user", content: message!.text });
        message!.consumed();
      };

      let reportTimer: NodeJS.Timeout | undefined;
      let buffer = "";
      let stderr = "";
      let saved: string | undefined;
      child.stdout!.setEncoding("utf8");
      child.stdout!.on("data", (data: string) => {
        buffer += data;
        let end: number;
        while ((end = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          let event: ClaudeEvent;
          try {
            event = JSON.parse(line) as ClaudeEvent;
          } catch {
            continue;
          }
          turn.feed(event);
          if (event.type === "user" && event.isReplay) delivered(event.message?.content);
          if (turn.sessionId && turn.sessionId !== saved) {
            saved = turn.sessionId;
            void state.setSession(root, sessionKey, saved);
          }
          clearTimeout(reportTimer);
          if (turn.done) child.stdin!.end();
          else if (turn.awaitingReport) {
            reportTimer = setTimeout(() => {
              turn.settle();
              if (turn.done) child.stdin!.end();
            }, REPORT_WAIT_MS);
          }
        }
      });
      child.stderr!.on("data", (data) => (stderr = (stderr + String(data)).slice(-600)));
      child.stdin!.on("error", () => {});
      const send = (content: string) => child.stdin!.write(`${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`);
      send(params.message);
      // Claude reads more messages while it works, until its input is closed at the result.
      const stopListening = params.steering?.listen((message) => {
        if (signal?.aborted || !child.stdin!.writable) return false;
        steered.push(message);
        send(message.text);
        return true;
      });

      const failure = await new Promise<NodeJS.ErrnoException | number | null>((resolve) => {
        child.once("error", resolve);
        child.once("close", resolve);
      });
      clearTimeout(reportTimer);
      live.delete(child);
      stopListening?.();
      signal?.removeEventListener("abort", stop);
      turn.agents.endAll(signal?.aborted ? "stopped" : turn.done && !turn.error ? "done" : "failed");

      await events?.emit("engine.usage", { sessionKey, ...turn.usage });
      const base = { usage: turn.tokens, sessionAppend, metadata: { harnessId: CLAUDE_CODE_ID, model: turn.usage.model ?? safeModel(params.modelId) } };
      // `text` is the whole reply; `historyText` only what isn't already saved before a tool or agent.
      const done = (text: string, saved: string, classification: HarnessAttemptResult["classification"]) => ({ ...base, text, historyText: saved, classification });
      if (signal?.aborted) {
        const mark = turn.text ? say.stoppedMark : say.stopped;
        const join = (text: string) => [text, mark].filter(Boolean).join("\n\n");
        return done(join(turn.text), join(turn.trailingText), "cancelled");
      }
      if (typeof failure === "object" && failure !== null) {
        const missing = failure.code === "ENOENT";
        return { ...base, text: missing ? say.missing : failure.message, classification: "error" };
      }
      if (turn.error) {
        // The CLI often says the error as a message too ("Login expired…"): don't repeat it.
        const error = `Claude Code: ${turn.error}`;
        const join = (text: string) => [text.includes(turn.error!) ? "" : text, error].filter(Boolean).join("\n\n");
        return done(join(turn.text), join(turn.trailingText), "error");
      }
      if (!turn.done && failure !== 0) return { ...base, text: `${say.exited} (${failure}). ${stderr.trim()}`.trim(), classification: "error" };
      return done(turn.text || say.noReply, turn.text ? turn.trailingText : say.noReply, "ok");
    } finally {
      bridge.close();
      await rm(dir, { recursive: true, force: true });
    }
  }
}
