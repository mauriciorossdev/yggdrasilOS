import { describe, expect, it } from "vitest";
import { chatReducer, initialChatState, waitingElsewhere } from "./chatReducer.js";

const request = (requestId: string, sessionKey: string) => ({ requestId, sessionKey, toolName: "Bash", args: {} });
const resolved = (requestId: string, sessionKey: string) => ({ requestId, sessionKey, toolName: "Bash", approved: true });

describe("the approval bar", () => {
  const asked = () => {
    let state = chatReducer(initialChatState(), { type: "SET_SESSION_KEY", sessionKey: "a" });
    state = chatReducer(state, { type: "TOOL_APPROVAL_REQUESTED", payload: request("1", "a") as never });
    return state;
  };

  it("closes when answered while another conversation is on screen, without writing the note there", () => {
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

  it("announces a permission asked while looking elsewhere, and shows it on going back", () => {
    let state = chatReducer(initialChatState(), { type: "SET_SESSION_KEY", sessionKey: "a" });
    state = chatReducer(state, { type: "ADD_USER_MESSAGE", text: "go" });
    state = chatReducer(state, { type: "TURN_START", sessionKey: "a" });
    state = chatReducer(state, { type: "LOAD_SESSION", sessionKey: "b", messages: [] });
    state = chatReducer(state, { type: "TOOL_APPROVAL_REQUESTED", payload: request("1", "a") as never });
    // A conversation this window never wrote to (a phone's, say) is none of its business.
    state = chatReducer(state, { type: "TOOL_APPROVAL_REQUESTED", payload: request("9", "phone") as never });

    expect(state.pendingApproval).toBeNull();
    expect(state.isTurnActive).toBe(false);
    expect(waitingElsewhere(state).map((a) => a.requestId)).toEqual(["1"]);

    state = chatReducer(state, { type: "LOAD_SESSION", sessionKey: "a", messages: [] });
    expect(state.pendingApproval?.requestId).toBe("1");
    expect(state.isTurnActive).toBe(true);
    expect(waitingElsewhere(state)).toEqual([]);

    state = chatReducer(state, { type: "TURN_END", payload: { sessionKey: "a", durationMs: 1 } as never });
    expect(state.isTurnActive).toBe(false);
  });

  it("asks one after another when several wait", () => {
    let state = chatReducer(asked(), { type: "TOOL_APPROVAL_REQUESTED", payload: request("2", "a") as never });
    expect(state.pendingApproval?.requestId).toBe("1");
    state = chatReducer(state, { type: "TOOL_APPROVAL_RESOLVED", payload: resolved("1", "a") as never });
    expect(state.pendingApproval?.requestId).toBe("2");
  });
});
