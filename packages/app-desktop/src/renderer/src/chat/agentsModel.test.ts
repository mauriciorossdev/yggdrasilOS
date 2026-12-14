import { describe, expect, it } from "vitest";
import { buildAgentsPanel, type AgentsPanelInput } from "./agentsModel.js";

const input = (over: Partial<AgentsPanelInput["state"]> = {}): AgentsPanelInput => ({
  state: { sessionKey: "s", messages: [], delegations: [], approvals: [], agents: [{ id: "qa", label: "QA" }] as never, ...over },
  panes: [],
  attention: {},
  flow: null,
  teams: [],
});

const delegation = { sessionKey: "s", id: "d1", agentId: "qa", task: "test it", status: "running" as const };

describe("buildAgentsPanel", () => {
  it("shows a delegated agent as busy, and as waiting while it asks for permission", () => {
    const running = buildAgentsPanel(input({ delegations: [delegation] }));
    expect(running.conversation.map((r) => [r.name, r.status])).toEqual([["qa", "running"]]);
    expect(running.defined[0]!.rows[0]!.status).toBe("running");
    expect(running.working).toBe(1);

    const approvals = [{ requestId: "r", sessionKey: "s", toolName: "qa · exec", args: {} }];
    expect(buildAgentsPanel(input({ delegations: [delegation], approvals })).conversation[0]!.status).toBe("waiting");
  });

  it("leaves out other conversations' tasks but keeps nested ones", () => {
    const delegations = [{ ...delegation, sessionKey: "other" }, { ...delegation, id: "d2", sessionKey: "s::sub:qa:1", status: "done" as const }];
    expect(buildAgentsPanel(input({ delegations })).conversation.map((r) => r.id)).toEqual(["d2"]);
  });

  it("lists engine subagents with their own subagents, and terminals by what they are doing", () => {
    const child = { id: "b", name: "child", status: "done", startedAt: 0, steps: [] };
    const agent = { id: "a", name: "parent", status: "running", startedAt: 0, steps: [{ kind: "agent", agent: child }] };
    const panel = buildAgentsPanel({
      ...input({ messages: [{ id: "m", role: "agent", text: "", timestamp: 0, agent }] as never }),
      panes: [{ id: "p1", title: "Claude", minimized: false, docked: false }],
      attention: { p1: { status: "working", since: 0 } as never },
    });
    expect(panel.conversation.map((r) => [r.name, r.depth])).toEqual([["parent", 0], ["child", 1]]);
    expect(panel.terminals[0]!.status).toBe("running");
  });
});
