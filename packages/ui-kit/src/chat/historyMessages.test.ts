import { describe, expect, it } from "vitest";
import { chatReducer, historyMessages, initialChatState } from "./chatReducer.js";

describe("reopening a conversation", () => {
  const call = (id: string, name: string, args: string) => ({ role: "assistant", content: "", tool_calls: [{ id, name, arguments: args }] });

  it("gives tool cards back their name, arguments and outcome, without empty bubbles", () => {
    const messages = historyMessages([
      { role: "user", content: "go" },
      call("1", "Bash", '{"command":"ls"}'),
      { role: "tool", content: "a.txt", name: "Bash", tool_call_id: "1" },
      call("2", "read_file", "not json"),
      { role: "tool", content: "Error: no such file", name: "read_file", tool_call_id: "2" },
      { role: "tool", content: "refused", name: "Bash", tool_call_id: "3", toolStatus: "error" },
      { role: "assistant", content: "done" },
    ]);
    expect(messages.map((m) => m.role)).toEqual(["user", "tool", "tool", "tool", "assistant"]);
    expect(messages[1]).toMatchObject({ toolName: "Bash", toolArgs: { command: "ls" }, toolStatus: "ok" });
    expect(messages[2]).toMatchObject({ toolName: "read_file", toolArgs: undefined, toolStatus: "error" });
    expect(messages[3]!.toolStatus).toBe("error");
  });
});

describe("an engine's text around its calls", () => {
  const agent = { id: "a", name: "Tests", status: "running" as const, startedAt: 1, steps: [] };
  const say = (state: ReturnType<typeof initialChatState>, text: string) => chatReducer(state, { type: "CHAT_DELTA", payload: { sessionKey: "s", text } });
  const drawn = (state: ReturnType<typeof initialChatState>) => state.messages.map((m) => `${m.role}:${m.text}`);

  it("stays above the section it announced, and the final reply doesn't repeat it", () => {
    let state = chatReducer(initialChatState(), { type: "SET_SESSION_ENGINE", engine: "claude-code" });
    state = say(state, "Launching.");
    state = chatReducer(state, { type: "ENGINE_AGENT", payload: { sessionKey: "s", agent } });
    state = say(state, "\n\nAll good.");
    state = chatReducer(state, { type: "CHAT_FINAL", payload: { sessionKey: "s", text: "Launching.\n\nAll good.", harnessId: "claude-code" } });
    expect(drawn(state)).toEqual(["assistant:Launching.", "agent:Tests", "assistant:All good."]);
  });

  it("leaves other agents' turns as they were", () => {
    let state = say(initialChatState(), "Reading.");
    state = chatReducer(state, { type: "TOOL_EXECUTE", payload: { sessionKey: "s", toolName: "Bash", status: "ok" } as never });
    expect(state.streamingText).toBe("Reading.");
  });
});
