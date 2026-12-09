import React from "react";
import { describe, expect, it } from "vitest";
import { render } from "ink-testing-library";
import { StatusBar } from "./StatusBar.js";
import { initialState } from "../state/store.js";

const show = (over: Partial<ReturnType<typeof initialState>>) =>
  render(React.createElement(StatusBar, { state: { ...initialState(), connected: true, ...over } })).lastFrame() ?? "";

describe("StatusBar", () => {
  it("shows the running state while a turn runs", () => {
    expect(show({ isTurnActive: true })).toContain("thinking");
  });
  it("says cancelling once the user asked", () => {
    const frame = show({ isTurnActive: true, isCancelling: true });
    expect(frame).toContain("cancelling");
    expect(frame).not.toContain("thinking");
  });
  it("shows neither when idle", () => {
    const frame = show({});
    expect(frame).not.toContain("cancelling");
    expect(frame).not.toContain("thinking");
  });
  it("tells the user the provider is retrying, instead of looking frozen", () => {
    const frame = show({ isTurnActive: true, retryNotice: { attempt: 2, delayMs: 4000, reason: "HTTP 500" } });
    expect(frame).toContain("retrying in 4s");
    expect(frame).toContain("HTTP 500");
    expect(frame).not.toContain("thinking");
  });
  it("stays on one line in a narrow pane, keeping the agent and the mode", () => {
    for (const isTurnActive of [false, true]) {
      const { lastFrame, stdout, rerender } = render(React.createElement(StatusBar, { state: initialState() }));
      Object.defineProperty(stdout, "columns", { value: 38, configurable: true });
      stdout.emit("resize");
      rerender(
        React.createElement(StatusBar, {
          state: { ...initialState(), connected: true, workspaceRoot: "/a/tui-team", activeAgentId: "reviewer", sessionKey: "tui:default:abcdef0123456789", isTurnActive },
        }),
      );
      const frame = lastFrame() ?? "";
      expect(frame.split("\n")).toHaveLength(1);
      expect(frame).toContain("reviewer");
      expect(frame).toContain("manual");
      expect(frame).not.toContain("ctrl+k");
    }
  });
  it("shows the model on its own line above the status line", () => {
    const agents = [{ id: "dev", model: "gemma4:e4b", provider: "ollama" }] as never;
    const frame = show({ agents, activeAgentId: "dev" });
    const lines = frame.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("gemma4:e4b");
    expect(lines[1]).toContain("dev");
    expect(lines[1]).not.toContain("gemma4:e4b");
  });
  it("prefers the model the pane was started with", () => {
    const agents = [{ id: "dev", model: "gemma4:e4b", provider: "ollama" }] as never;
    const frame =
      render(React.createElement(StatusBar, { state: { ...initialState(), connected: true, agents, activeAgentId: "dev" }, modelOverride: "claude-sonnet-5-5" })).lastFrame() ?? "";
    expect(frame).toContain("claude-sonnet-5-5");
    expect(frame).not.toContain("gemma4:e4b");
  });
});
