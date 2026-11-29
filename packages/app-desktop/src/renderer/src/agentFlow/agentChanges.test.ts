import { describe, expect, it } from "vitest";
import { createAgentChanges } from "./agentChanges.js";
import { snapshotFlow } from "./flowModel.js";
import type { AgentFlow } from "../types.js";

const flow = (name: string): AgentFlow => ({ version: 1, name, nodes: [], edges: [], supervisor: { type: "human" }, updatedAt: 0 });

describe("createAgentChanges", () => {
  const saved = flow("saved");

  it("marks what agents add on top of the saved flow, one after another", () => {
    const changes = createAgentChanges();
    changes.record(saved, flow("one pane"), snapshotFlow(saved));
    changes.record(flow("one pane"), flow("two panes"), snapshotFlow(saved));
    expect(changes.isOnlyAgents(flow("two panes"))).toBe(true);
    expect(changes.isOnlyAgents(flow("edited by hand"))).toBe(false);
  });

  it("keeps asking when agents add to a flow the user already edited", () => {
    const changes = createAgentChanges();
    changes.record(flow("my edit"), flow("my edit plus a pane"), snapshotFlow(saved));
    expect(changes.isOnlyAgents(flow("my edit plus a pane"))).toBe(false);
  });
});
