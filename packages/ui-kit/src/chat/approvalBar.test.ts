import { describe, expect, it } from "vitest";
import { chatReducer, initialChatState } from "./chatReducer.js";

const request = (requestId: string, sessionKey: string) => ({ requestId, sessionKey, toolName: "Bash", args: {} });
const resolved = (requestId: string, sessionKey: string) => ({ requestId, sessionKey, toolName: "Bash", approved: true });

describe("the approval bar", () => {
  const asked = () => {
    let state = chatReducer(initialChatState(), { type: "SET_SESSION_KEY", sessionKey: "a" });
    state = chatReducer(state, { type: "TOOL_APPROVAL_REQUESTED", payload: request("1", "a") as never });
    return state;
  };

  it("closes when answered from another conversation, without writing the note there", () => {
    let state = chatReducer(asked(), { type: "LOAD_SESSION", sessionKey: "b", messages: [] });
    state = chatReducer(state, { type: "TOOL_APPROVAL_RESOLVED", payload: resolved("1", "a") as never });
    expect(state.pendingApproval).toBeNull();
    expect(state.messages).toEqual([]);
  });

  it("notes the answer in its own conversation", () => {
    const state = chatReducer(asked(), { type: "TOOL_APPROVAL_RESOLVED", payload: resolved("1", "a") as never });
    expect(state.pendingApproval).toBeNull();
    expect(state.messages.map((m) => m.role)).toEqual(["system"]);
  });

  it("is not closed by another request being resolved", () => {
    const before = asked();
    expect(chatReducer(before, { type: "TOOL_APPROVAL_RESOLVED", payload: resolved("2", "other") as never })).toBe(before);
    expect(chatReducer(before, { type: "TOOL_APPROVAL_RESOLVED", payload: resolved("2", "a") as never }).pendingApproval?.requestId).toBe("1");
  });
});
