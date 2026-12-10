import { describe, expect, it } from "vitest";
import type { ApprovalMode } from "@yggdrasil/tools-sdk";
import { PaneRegistry, SessionQueue, createPaneDelegate, type PaneDelegateDeps } from "./pane-delegation.js";

const RANK: Record<ApprovalMode, number> = { plan: 0, restrict: 1, auto: 2, "auto-safe": 3, yolo: 4 };

function setup(over: { modes?: Record<string, ApprovalMode>; reply?: (sessionKey: string, body: string) => Promise<string> } = {}) {
  const registry = new PaneRegistry();
  registry.attach({ connectionId: "c-lead", sessionKey: "s-lead", agentId: "lead" });
  registry.attach({ connectionId: "c-dev", sessionKey: "s-dev", agentId: "dev" });
  const emitted: Array<{ event: string; payload: any }> = [];
  const turns: Array<{ sessionKey: string; body: string; mode: ApprovalMode; metadata: any }> = [];
  const turnControllers = new Map<string, AbortController>();
  const deps = {
    registry,
    queue: new SessionQueue(),
    turnControllers,
    getApprovalMode: (k: string) => over.modes?.[k] ?? "auto",
    permissiveness: RANK,
    runTurn: async (p: any) => {
      turns.push({ sessionKey: p.message.sessionKey, body: p.message.body, mode: p.approvalMode, metadata: p.message.metadata });
      const replyText = await (over.reply ?? (async () => "done"))(p.message.sessionKey, p.message.body);
      return { admission: "dispatch", replyText, harnessId: "llm", sessionKey: p.message.sessionKey };
    },
    approveTool: async () => true,
    events: { emit: async (event: string, payload: unknown) => void emitted.push({ event, payload }) },
    config: {},
    sessionStore: null,
  } as unknown as PaneDelegateDeps;
  return { registry, deps, emitted, turns, turnControllers, delegate: createPaneDelegate(deps) };
}

describe("delegating to an open pane", () => {
  it("runs the task in the receiver's own conversation and shows it there", async () => {
    const { delegate, turns, emitted } = setup();
    const result = await delegate({ agentId: "dev", message: "fix total.js", fromSessionKey: "s-lead" });
    expect(result).toEqual({ reply: "done", harnessId: "llm" });
    expect(turns).toHaveLength(1);
    expect(turns[0]!.sessionKey).toBe("s-dev");
    expect(turns[0]!.body).toContain("fix total.js");
    expect(turns[0]!.body).toContain("lead");
    expect(turns[0]!.metadata.agentId).toBe("dev");
    const incoming = emitted.find((e) => e.event === "chat.incoming");
    expect(incoming?.payload).toMatchObject({ sessionKey: "s-dev", from: "lead" });
    expect(emitted.some((e) => e.event === "chat.final" && e.payload.sessionKey === "s-dev")).toBe(true);
  });

  it("leaves the task to a hidden sub-conversation when no pane shows that agent", async () => {
    const { delegate, turns } = setup();
    expect(await delegate({ agentId: "reviewer", message: "look", fromSessionKey: "s-lead" })).toBeUndefined();
    expect(turns).toHaveLength(0);
  });

  it("only lets a terminal on this computer hand work to another", async () => {
    const { delegate, turns } = setup();
    expect(await delegate({ agentId: "dev", message: "x", fromSessionKey: "tui:from-a-channel" })).toBeUndefined();
    expect(turns).toHaveLength(0);
  });

  it("applies the stricter of the two panes' modes", async () => {
    const lax = setup({ modes: { "s-lead": "plan", "s-dev": "yolo" } });
    await lax.delegate({ agentId: "dev", message: "x", fromSessionKey: "s-lead" });
    expect(lax.turns[0]!.mode).toBe("plan");
    const strict = setup({ modes: { "s-lead": "yolo", "s-dev": "restrict" } });
    await strict.delegate({ agentId: "dev", message: "x", fromSessionKey: "s-lead" });
    expect(strict.turns[0]!.mode).toBe("restrict");
  });

  it("queues behind a turn the pane is already running", async () => {
    let finishFirst!: () => void;
    const order: string[] = [];
    const { delegate, deps } = setup({
      reply: (_k, body) =>
        body.includes("first")
          ? new Promise<string>((resolve) => {
              finishFirst = () => {
                order.push("first done");
                resolve("1");
              };
            })
          : (order.push("second ran"), Promise.resolve("2")),
    });
    deps.registry.attach({ connectionId: "c-rev", sessionKey: "s-rev", agentId: "reviewer" });
    const first = delegate({ agentId: "dev", message: "first", fromSessionKey: "s-lead" });
    const second = delegate({ agentId: "dev", message: "second", fromSessionKey: "s-rev" });
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual([]);
    finishFirst();
    expect((await first)?.reply).toBe("1");
    expect((await second)?.reply).toBe("2");
    expect(order).toEqual(["first done", "second ran"]);
  });

  it("does not wait forever when the receiver is waiting for the caller", async () => {
    const { delegate, deps } = setup();
    // Dev is busy with a turn that asked Lead; now Lead asks Dev.
    const release = await deps.queue.acquire("s-lead");
    const devAsksLead = delegate({ agentId: "lead", message: "ping", fromSessionKey: "s-dev" });
    await new Promise((r) => setTimeout(r, 10));
    expect(await delegate({ agentId: "dev", message: "pong", fromSessionKey: "s-lead" })).toBeUndefined();
    release();
    await devAsksLead;
  });

  it("refuses to send a task back down the chain it came from", async () => {
    const { delegate } = setup();
    expect(
      await delegate({ agentId: "lead", message: "back", fromSessionKey: "s-dev", metadata: { delegationChain: ["s-lead"] } }),
    ).toBeUndefined();
  });

  it("stops at the depth limit", async () => {
    const { delegate } = setup();
    const result = await delegate({
      agentId: "dev",
      message: "x",
      fromSessionKey: "s-lead",
      metadata: { delegationChain: ["a", "b", "c"] },
    });
    expect(result?.error).toMatch(/depth limit/i);
  });

  it("cancelling the caller cancels the receiver's turn", async () => {
    const { delegate, turnControllers } = setup({
      reply: () => new Promise<string>((_r, reject) => setTimeout(() => reject(new Error("aborted")), 30)),
    });
    const caller = new AbortController();
    turnControllers.set("s-lead", caller);
    const pending = delegate({ agentId: "dev", message: "long", fromSessionKey: "s-lead" });
    await new Promise((r) => setTimeout(r, 5));
    expect(turnControllers.get("s-dev")?.signal.aborted).toBe(false);
    caller.abort();
    expect(turnControllers.get("s-dev")?.signal.aborted).toBe(true);
    expect((await pending)?.error).toMatch(/cancelled/i);
    expect(turnControllers.has("s-dev")).toBe(false);
  });
});

describe("registry", () => {
  it("forgets a terminal when its connection goes away and prefers the newest one", () => {
    const r = new PaneRegistry();
    r.attach({ connectionId: "a", sessionKey: "s1", agentId: "dev" });
    r.attach({ connectionId: "b", sessionKey: "s2", agentId: "dev" });
    expect(r.receivers("dev").map((p) => p.sessionKey)).toEqual(["s2", "s1"]);
    r.detach("b");
    expect(r.receivers("dev").map((p) => p.sessionKey)).toEqual(["s1"]);
  });
});

describe("delegating by node handle", () => {
  function flowSetup() {
    const s = setup();
    // Two flow nodes that both run the default agent, told apart only by their handle.
    s.registry.attach({ connectionId: "c-front", sessionKey: "s-front", agentId: "default", nodeHandle: "frontend", systemAppend: "You are the frontend dev." });
    s.registry.attach({ connectionId: "c-back", sessionKey: "s-back", agentId: "default", nodeHandle: "backend" });
    return s;
  }

  it("reaches the pane of that node even though every node runs the same agent", async () => {
    const { delegate, turns } = flowSetup();
    const result = await delegate({ agentId: "frontend", message: "build the page", fromSessionKey: "s-back" });
    expect(result?.error).toBeUndefined();
    expect(turns.map((t) => t.sessionKey)).toEqual(["s-front"]);
  });

  it("names the sender by its node and runs the receiver with its own context", async () => {
    const { delegate, turns } = flowSetup();
    await delegate({ agentId: "frontend", message: "build the page", fromSessionKey: "s-back" });
    expect(turns[0]!.body).toContain("Message from backend:");
    expect(turns[0]!.metadata.systemAppend).toBe("You are the frontend dev.");
    expect(turns[0]!.metadata.agentId).toBe("default");
  });

  it("prefers a node handle over an agent id, and falls back to the agent id", () => {
    const r = new PaneRegistry();
    r.attach({ connectionId: "a", sessionKey: "s1", agentId: "default", nodeHandle: "dev" });
    r.attach({ connectionId: "b", sessionKey: "s2", agentId: "dev" });
    expect(r.receivers("dev").map((p) => p.sessionKey)).toEqual(["s1"]);
    expect(r.receivers("default").map((p) => p.sessionKey)).toEqual(["s1"]);
  });
});
