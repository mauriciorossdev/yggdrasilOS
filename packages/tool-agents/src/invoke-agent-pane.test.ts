import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  delegate: undefined as undefined | ((task: Record<string, any>) => Promise<unknown>),
  subTurns: 0,
}));

vi.mock("@yggdrasil/pipeline", () => ({
  getPaneDelegate: () => state.delegate,
  runChannelTurn: async () => {
    state.subTurns++;
    return { replyText: "from sub-conversation", harnessId: "fake" };
  },
}));
vi.mock("@yggdrasil/kernel", () => ({ getKernelContext: () => ({ config: { agents: [{ id: "dev" }] }, workspaceRoot: "/p" }) }));
vi.mock("@yggdrasil/sessions", () => ({ getSessionStore: () => ({}) }));

import { invokeAgentTool } from "./invoke-agent-tool.js";

const ctx = { sessionKey: "tui:lead", config: {}, metadata: { agentId: "lead", delegationChain: ["x"] } };

beforeEach(() => {
  state.delegate = undefined;
  state.subTurns = 0;
});

describe("invoke_agent with an open terminal", () => {
  it("hands the task to the terminal and returns its reply, without a hidden sub-conversation", async () => {
    let seen: Record<string, any> | undefined;
    state.delegate = async (task) => ((seen = task), { reply: "fixed it", harnessId: "llm" });
    const result = (await invokeAgentTool.execute(ctx, { agentId: "dev", message: "fix total.js" })) as Record<string, unknown>;
    expect(result).toMatchObject({ delegated: true, agentId: "dev", reply: "fixed it", inPane: true });
    expect(seen).toMatchObject({ agentId: "dev", message: "fix total.js", fromSessionKey: "tui:lead", metadata: ctx.metadata });
    expect(state.subTurns).toBe(0);
  });

  it("reports a refusal from the terminal instead of falling back", async () => {
    state.delegate = async () => ({ reply: "", error: "depth limit" });
    const result = (await invokeAgentTool.execute(ctx, { agentId: "dev", message: "x" })) as Record<string, unknown>;
    expect(result).toEqual({ delegated: false, error: "depth limit" });
    expect(state.subTurns).toBe(0);
  });

  it("falls back to a sub-conversation when no terminal takes it", async () => {
    state.delegate = async () => undefined;
    const result = (await invokeAgentTool.execute(ctx, { agentId: "dev", message: "x" })) as Record<string, unknown>;
    expect(result).toMatchObject({ delegated: true, reply: "from sub-conversation" });
    expect(state.subTurns).toBe(1);
  });
});

describe("invoke_agent with a teammate's node handle", () => {
  it("reaches a terminal by a handle that is not a configured agent", async () => {
    state.delegate = async (task) => (task.agentId === "frontend" ? { reply: "page built", harnessId: "llm" } : undefined);
    const result = (await invokeAgentTool.execute(ctx, { agentId: "frontend", message: "build it" })) as Record<string, unknown>;
    expect(result).toMatchObject({ delegated: true, agentId: "frontend", reply: "page built", inPane: true });
    expect(state.subTurns).toBe(0);
  });

  it("says so when neither a terminal nor a configured agent has that id", async () => {
    state.delegate = async () => undefined;
    const result = (await invokeAgentTool.execute(ctx, { agentId: "nobody", message: "x" })) as Record<string, unknown>;
    expect(result).toMatchObject({ delegated: false });
    expect(String(result.error)).toContain("nobody");
    expect(state.subTurns).toBe(0);
  });
});

