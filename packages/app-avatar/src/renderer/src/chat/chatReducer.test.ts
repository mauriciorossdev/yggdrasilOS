import { describe, expect, it } from "vitest";
import { chatReducer, initialChatState, type ChatAction } from "./chatReducer.js";

const run = (actions: ChatAction[]) => actions.reduce(chatReducer, initialChatState());
const delta = (text: string): ChatAction => ({ type: "CHAT_DELTA", payload: { sessionKey: "s", text } });
const segment = (text: string): ChatAction => ({ type: "CHAT_SEGMENT", payload: { sessionKey: "s", text } });
const tool: ChatAction = { type: "TOOL_EXECUTE", payload: { sessionKey: "s", toolName: "run_command", status: "ok" } };
const final = (text: string, closingText?: string): ChatAction => ({
  type: "CHAT_FINAL",
  payload: { sessionKey: "s", harnessId: "h", text, closingText },
});
const said = (actions: ChatAction[]) => run(actions).messages.map((m) => `${m.role}:${m.text}`);

describe("chatReducer with a notice before a tool", () => {
  it("shows the notice, the tool and the answer apart, without repeating the notice", () => {
    expect(said([delta("Let me check."), segment("Let me check."), tool, delta("\n\nAll good."), final("Let me check.\n\nAll good.", "All good.")])).toEqual([
      "assistant:Let me check.",
      "tool:",
      "assistant:All good.",
    ]);
  });

  it("starts the text after a tool without the blank lines", () => {
    expect(run([segment("Let me check."), delta("\n\nAll")]).streamingText).toBe("All");
  });

  it("confirms the tool when nothing was written after it", () => {
    const messages = run([segment("On it."), tool, final("On it.", "")]).messages;
    expect(messages).toHaveLength(3);
    expect(messages[2]!.text).toContain("run_command");
  });

  it("adds nothing for an empty notice", () => {
    expect(said([delta("  "), segment("  ")])).toEqual([]);
  });

  it("keeps what was written on stop and ignores the rest of that turn", () => {
    const stopped = run([delta("Half an ans"), { type: "STOP" }, delta("wer"), segment("late"), tool, final("Half an answer (cancelled)")]);
    expect(stopped.messages.map((m) => m.role)).toEqual(["assistant", "system"]);
    expect(stopped.messages[0]!.text).toBe("Half an ans");
    expect(stopped.streamingText).toBe("");
    expect(stopped.stopped).toBe(false);
  });

  it("listens again when the next turn starts", () => {
    expect(run([{ type: "STOP" }, { type: "TURN_START" }, delta("New")]).streamingText).toBe("New");
  });

  it("keeps one section per subagent, and stops it with the turn", () => {
    const agent = (status: "running" | "done", steps = 0): ChatAction => ({
      type: "ENGINE_AGENT",
      payload: {
        sessionKey: "s",
        agent: {
          id: "a1",
          name: "Run tests",
          status,
          startedAt: 1,
          steps: Array.from({ length: steps }, (_, i) => ({ kind: "text" as const, text: `${i}` })),
        },
      },
    });
    const working = run([segment("I'll hand it over."), agent("running"), agent("running", 2)]);
    expect(working.messages.map((m) => m.role)).toEqual(["assistant", "agent"]);
    expect(working.messages[1]!.agent!.steps).toHaveLength(2);
    expect(chatReducer(working, { type: "STOP" }).messages[1]!.agent!.status).toBe("stopped");
  });

  it("says it waits only for the subagent once it has answered", () => {
    const working: ChatAction = {
      type: "ENGINE_AGENT",
      payload: { sessionKey: "s", agent: { id: "b1", name: "Build", background: true, status: "running", startedAt: 1, steps: [] } },
    };
    const answered = run([{ type: "TURN_START" }, working, { type: "CHAT_SEGMENT", payload: { sessionKey: "s", text: "Handed over.", reply: true } }]);
    expect(answered.awaitingAgents).toBe(true);
    expect(chatReducer(answered, { type: "ADD_USER_MESSAGE", text: "and 7 by 8?" }).awaitingAgents).toBe(false);
    // A notice before a tool is not an answer.
    expect(run([working, segment("Let me check.")]).awaitingAgents).toBe(false);
  });
});
