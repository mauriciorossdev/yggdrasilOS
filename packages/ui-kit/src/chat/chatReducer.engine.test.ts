import { describe, expect, it } from "vitest";
import { chatReducer, historyAgent, initialChatState } from "./chatReducer.js";

describe("engine conversations", () => {
  it("keeps the quota when a stopped turn reports less", () => {
    let state = chatReducer(initialChatState(), {
      type: "ENGINE_USAGE",
      payload: { sessionKey: "s", contextPercent: 3, fiveHour: { usedPercentage: 13, resetsAt: 1 } },
    });
    state = chatReducer(state, { type: "ENGINE_USAGE", payload: { sessionKey: "s", contextPercent: undefined, apiKeySource: "none" } });
    expect(state.engineUsage).toMatchObject({ contextPercent: 3, fiveHour: { usedPercentage: 13 }, apiKeySource: "none" });
  });

  it("fixes the engine once a conversation belongs to it, until a new one", () => {
    let state = chatReducer(initialChatState(), { type: "SET_ACTIVE_AGENT", agentId: "default" });
    state = chatReducer(state, { type: "SET_SESSION_ENGINE", engine: "claude-code" });
    expect(chatReducer(state, { type: "SET_ACTIVE_AGENT", agentId: "default" }).activeAgentId).toBe("claude-code");
    state = chatReducer(state, { type: "LOAD_SESSION", sessionKey: "new", messages: [] });
    expect(state.sessionEngine).toBeNull();
    expect(state.engineUsage).toBeNull();
  });
});

describe("subagent sections", () => {
  const run = (status: "running" | "done") => ({ id: "a1", name: "Tests", status, startedAt: 1, steps: [] });

  it("updates a section where it was started, and finds it again in saved history", () => {
    let state = chatReducer(initialChatState(), { type: "ENGINE_AGENT", payload: { sessionKey: "s", agent: run("running") } });
    state = chatReducer(state, { type: "ADD_SYSTEM_MESSAGE", text: "later" });
    state = chatReducer(state, { type: "ENGINE_AGENT", payload: { sessionKey: "s", agent: run("done") } });
    expect(state.messages.map((m) => m.role)).toEqual(["agent", "system"]);
    expect(state.messages[0]!.agent?.status).toBe("done");

    expect(historyAgent({ name: "yggdrasil:agent", agentRun: run("done") })?.id).toBe("a1");
    expect(historyAgent({ name: "Bash" })).toBeUndefined();
  });
});
