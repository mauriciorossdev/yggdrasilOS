// Hands a task from one agent to another agent that already has a terminal open (a TUI attached to this gateway).
// The task becomes a message in the receiver's own conversation, so its pane shows it, works on it in front of the
// user and asks for permissions there. Without an open pane the caller falls back to a hidden sub-conversation.
import type { ApprovalMode } from "@yggdrasil/tools-sdk";
import type { PaneDelegate, PaneDelegation, PaneDelegationResult, runChannelTurn } from "@yggdrasil/pipeline";

/** Hops a task may take through open panes (Lead → Dev → Reviewer is two). */
export const MAX_PANE_DELEGATION_DEPTH = 3;

export type AttachedPane = {
  connectionId: string;
  sessionKey: string;
  agentId: string;
  /** Name of this terminal's node in an Agent Flow (`yggdrasil tui --node`), by which teammates address it. */
  nodeHandle?: string;
  /** The node's own context (`--system`), so a task handed to this pane runs with it, as the pane's own turns do. */
  systemAppend?: string;
  model?: string;
  provider?: string;
  /** Order of attaching; a later one is a newer terminal. */
  attachedAt: number;
};

/** The terminals attached to this gateway, one per connection. */
export class PaneRegistry {
  private readonly byConnection = new Map<string, AttachedPane>();
  private attached = 0;

  attach(pane: Omit<AttachedPane, "attachedAt">): void {
    this.byConnection.set(pane.connectionId, { ...pane, attachedAt: ++this.attached });
  }

  detach(connectionId: string): void {
    this.byConnection.delete(connectionId);
  }

  forSession(sessionKey: string): AttachedPane | undefined {
    for (const pane of this.byConnection.values()) if (pane.sessionKey === sessionKey) return pane;
    return undefined;
  }

  has(sessionKey: string): boolean {
    return this.forSession(sessionKey) !== undefined;
  }

  /**
   * Panes a task for `target` can go to, most recently attached first. A node handle names one pane in a flow, so it
   * wins over an agent id: every node without an agent of its own runs "default", which would be ambiguous.
   */
  receivers(target: string): AttachedPane[] {
    const newestFirst = (a: AttachedPane, b: AttachedPane) => b.attachedAt - a.attachedAt;
    const all = [...this.byConnection.values()];
    const byNode = all.filter((p) => p.nodeHandle === target).sort(newestFirst);
    if (byNode.length > 0) return byNode;
    return all.filter((p) => p.agentId === target).sort(newestFirst);
  }
}

/** One turn at a time per conversation: whoever asks later waits for the earlier turn to end. */
export class SessionQueue {
  private readonly tails = new Map<string, Promise<void>>();

  /** Resolves with a release function once every earlier holder of `key` has released. Rejects if `signal` aborts first. */
  async acquire(key: string, signal?: AbortSignal): Promise<() => void> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => mine);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new Error("cancelled"));
        const onAbort = () => reject(new Error("cancelled"));
        signal?.addEventListener("abort", onAbort, { once: true });
        void previous.then(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        });
      });
    } catch (err) {
      release();
      throw err;
    }
    return release;
  }
}

type ApprovalHandler = Parameters<typeof runChannelTurn>[0]["approveTool"];

export type PaneDelegateDeps = {
  registry: PaneRegistry;
  queue: SessionQueue;
  /** In-flight turns by conversation; the receiver's turn is registered here so its own pane can cancel it. */
  turnControllers: Map<string, AbortController>;
  getApprovalMode: (sessionKey: string) => ApprovalMode;
  /** How much each mode lets run without asking; the stricter of the two panes' modes applies. */
  permissiveness: Record<ApprovalMode, number>;
  runTurn: typeof runChannelTurn;
  approveTool: ApprovalHandler;
  events: { emit: (event: string, payload: unknown) => Promise<void> | void };
  config: Parameters<typeof runChannelTurn>[0]["config"];
  workspaceRoot?: string;
  sessionStore: Parameters<typeof runChannelTurn>[0]["sessionStore"];
  logTurn?: (entry: { sessionKey: string; harnessId?: string; classification: string; timestamp: number }) => void;
};

function stricter(a: ApprovalMode, b: ApprovalMode, rank: Record<ApprovalMode, number>): ApprovalMode {
  return rank[a] <= rank[b] ? a : b;
}

export function createPaneDelegate(deps: PaneDelegateDeps): PaneDelegate {
  // Who is waiting for whom, to refuse a request that would end up waiting on itself.
  const waiting = new Map<string, string>();

  return async (task: PaneDelegation): Promise<PaneDelegationResult | undefined> => {
    // Only a terminal on this computer may hand work to another: an agent reached from a channel or the chat tab
    // keeps using a hidden sub-conversation, so nothing outside can type into someone's pane.
    const caller = deps.registry.forSession(task.fromSessionKey);
    if (!caller) return undefined;

    const earlier = Array.isArray(task.metadata?.delegationChain)
      ? (task.metadata.delegationChain as unknown[]).filter((k): k is string => typeof k === "string")
      : [];
    const trail = [...earlier, task.fromSessionKey];
    if (trail.length > MAX_PANE_DELEGATION_DEPTH) {
      return { reply: "", error: `Delegation depth limit (${MAX_PANE_DELEGATION_DEPTH}) reached — refusing to delegate further.` };
    }

    const receiver = deps.registry.receivers(task.agentId).find((p) => !trail.includes(p.sessionKey));
    if (!receiver) return undefined;

    // The receiver is already waiting, directly or through others, for the caller: queuing would never end.
    let hops = 0;
    for (let cur: string | undefined = receiver.sessionKey; cur && hops < 32; cur = waiting.get(cur), hops++) {
      if (cur === task.fromSessionKey) return undefined;
    }

    const callerSignal = deps.turnControllers.get(task.fromSessionKey)?.signal;
    waiting.set(task.fromSessionKey, receiver.sessionKey);
    let release: () => void;
    try {
      release = await deps.queue.acquire(receiver.sessionKey, callerSignal);
    } catch {
      waiting.delete(task.fromSessionKey);
      return { reply: "", error: "Cancelled while waiting for the other pane to be free." };
    }

    const controller = new AbortController();
    deps.turnControllers.set(receiver.sessionKey, controller);
    const forwardCancel = () => controller.abort();
    callerSignal?.addEventListener("abort", forwardCancel, { once: true });

    try {
      const mode = stricter(deps.getApprovalMode(receiver.sessionKey), deps.getApprovalMode(task.fromSessionKey), deps.permissiveness);
      // Every node without an agent of its own runs "default", so name the sender by its node when it has one.
      const from = caller.nodeHandle ?? caller.agentId;
      const body = `Message from ${from}:\n${task.message}`;
      await deps.events.emit("chat.incoming", { sessionKey: receiver.sessionKey, from, text: body });

      const result = await deps.runTurn({
        message: {
          channelId: "tui",
          accountId: "default",
          sessionKey: receiver.sessionKey,
          senderId: `agent:${from}`,
          body,
          metadata: {
            ...(task.metadata?.agentFlowEdges ? { agentFlowEdges: task.metadata.agentFlowEdges } : {}),
            agentId: receiver.agentId,
            ...(receiver.systemAppend ? { systemAppend: receiver.systemAppend } : {}),
            ...(receiver.model ? { model: receiver.model } : {}),
            ...(receiver.provider ? { provider: receiver.provider } : {}),
            delegationChain: trail,
          },
        },
        config: deps.config,
        workspaceRoot: deps.workspaceRoot,
        sessionStore: deps.sessionStore,
        // Permissions are asked in the receiver's pane, and the receiver's own tool-use rules apply.
        approveTool: deps.approveTool,
        approvalMode: mode,
        events: deps.events as never,
        signal: controller.signal,
        onDelta: (delta) => {
          void deps.events.emit("chat.delta", { sessionKey: receiver.sessionKey, text: delta, partial: true });
        },
      });

      deps.logTurn?.({
        sessionKey: result.sessionKey,
        harnessId: result.harnessId,
        classification: result.admission,
        timestamp: Date.now(),
      });
      await deps.events.emit("chat.final", {
        sessionKey: result.sessionKey,
        text: result.replyText,
        harnessId: result.harnessId,
        usage: result.usage,
      });
      return { reply: result.replyText ?? "", harnessId: result.harnessId };
    } catch (err) {
      return { reply: "", error: controller.signal.aborted ? "The other pane's turn was cancelled." : err instanceof Error ? err.message : String(err) };
    } finally {
      callerSignal?.removeEventListener("abort", forwardCancel);
      if (deps.turnControllers.get(receiver.sessionKey) === controller) deps.turnControllers.delete(receiver.sessionKey);
      waiting.delete(task.fromSessionKey);
      release();
    }
  };
}
