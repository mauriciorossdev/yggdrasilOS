import { describe, expect, it } from "vitest";
import type { AgentFlow, AgentFlowNode } from "../types.js";
import { addRoleNode, removeRoleNode, applyAutoCapture, connectCommunication, emptyFlow, forgetAgent, pruneDanglingEdges, removeNodeFromFlow, snapshotFlow, teamEdges, teamSaveTarget } from "./flowModel.js";

const claude = (id: string, name: string): AgentFlowNode => ({ id, name, position: { x: 0, y: 0 }, harness: { type: "claude" } });
const flowOf = (nodes: AgentFlowNode[], edges: AgentFlow["edges"] = []): AgentFlow => ({ ...emptyFlow(), nodes, edges });
const names = (flow: AgentFlow) => flow.nodes.map((n) => n.name);
const links = (flow: AgentFlow) => flow.edges.map((e) => `${e.from}>${e.to}`);
const spawned = (id: string, name: string, source?: { id: string; name: string }) => ({
  node: { id, name, initialPrompt: `task of ${name}` },
  source,
});

describe("applyAutoCapture", () => {
  it("adds the spawner if it isn't on the canvas, the child, their edge and the spawner's roster", () => {
    const next = applyAutoCapture(flowOf([]), spawned("c", "Worker", { id: "s", name: "Boss" }), new Map());
    expect(names(next)).toEqual(["Boss", "Worker"]);
    expect(links(next)).toEqual(["s>c"]);
    expect(next.nodes[0]!.harness).toMatchObject({ initialPrompt: "--- Your team (spawned by you) ---\n- Worker: task of Worker" });
    expect(next.nodes[1]!.position).toEqual({ x: next.nodes[0]!.position.x + 320, y: next.nodes[0]!.position.y });
  });

  it("treats a pane for a role already sketched under the same spawner as that node, and remembers the alias", () => {
    const aliases = new Map<string, string>();
    const flow = flowOf([claude("s", "Boss"), claude("sketch", "Back End")], [{ id: "e", from: "s", to: "sketch" }]);
    const next = applyAutoCapture(flow, spawned("pane-1", "backend", { id: "s", name: "Boss" }), aliases);
    expect(names(next)).toEqual(["Boss", "Back End"]);
    expect(aliases.get("pane-1")).toBe("sketch");
    // and what that pane spawns hangs from the same node
    const grand = applyAutoCapture(next, spawned("g", "Helper", { id: "pane-1", name: "backend" }), aliases);
    expect(names(grand)).toEqual(["Boss", "Back End", "Helper"]);
    expect(links(grand)).toContain("sketch>g");
  });

  it("never adds a second node with the same id", () => {
    const next = applyAutoCapture(flowOf([claude("c", "Worker")]), spawned("c", "Worker"), new Map());
    expect(next.nodes).toHaveLength(1);
  });
});

describe("connectCommunication", () => {
  const two = flowOf([claude("a", "A"), claude("b", "B")]);

  it("draws an edge between two nodes that talk and lights it", () => {
    const { flow, edgeId } = connectCommunication(two, "a", "b");
    expect(links(flow)).toEqual(["a>b"]);
    expect(edgeId).toBe(flow.edges[0]!.id);
  });

  it("reuses an edge in either direction", () => {
    const flow = flowOf(two.nodes, [{ id: "e", from: "a", to: "b" }]);
    expect(connectCommunication(flow, "b", "a")).toEqual({ flow, edgeId: "e" });
  });

  it("does nothing when an end isn't on the canvas", () => {
    expect(connectCommunication(two, "a", "nope")).toEqual({ flow: two, edgeId: null });
  });
});

describe("addRoleNode", () => {
  const role = { label: "Tester", prompt: "you test" };

  it("adds the role as a child with the prompt as persona, only once", () => {
    const once = addRoleNode(flowOf([claude("s", "Boss")]), "s", role);
    expect(once.nodes[1]!.harness).toEqual({ type: "claude", systemPromptAppend: "you test" });
    expect(addRoleNode(once, "s", role)).toBe(once);
  });

  it("makes a yggdrasil child (default agent, role in its prompt) from a yggdrasil node", () => {
    const ygg: AgentFlowNode = { id: "s", name: "Boss", position: { x: 0, y: 0 }, harness: { type: "yggdrasil", agentId: "reviewer" } };
    const next = addRoleNode(flowOf([ygg]), "s", role);
    expect(next.nodes[1]!.harness).toEqual({ type: "yggdrasil", agentId: "", initialPrompt: "you test" });
    expect(links(next)).toEqual([`s>${next.nodes[1]!.id}`]);
  });

  it("removeRoleNode takes out that role's child and its link, only", () => {
    const withTester = addRoleNode(flowOf([claude("s", "Boss")]), "s", role);
    const both = addRoleNode(withTester, "s", { label: "Writer", prompt: "you write" });
    const next = removeRoleNode(both, "s", "Tester");
    expect(names(next)).toEqual(["Boss", "Writer"]);
    expect(next.edges).toHaveLength(1);
    expect(removeRoleNode(next, "s", "Tester")).toBe(next);
  });

  it("ignores an unknown source", () => {
    const flow = flowOf([]);
    expect(addRoleNode(flow, "nope", role)).toBe(flow);
  });
});

describe("forgetAgent and snapshotFlow", () => {
  it("clears nodes and the supervisor that pointed at a deleted agent", () => {
    const node: AgentFlowNode = { id: "y", name: "Y", position: { x: 0, y: 0 }, harness: { type: "yggdrasil", agentId: "gone" } };
    const next = forgetAgent({ ...flowOf([node]), supervisor: { type: "yggdrasil", agentId: "gone" } }, "gone");
    expect(next.nodes[0]!.harness).toEqual({ type: "yggdrasil", agentId: "" });
    expect(next.supervisor).toMatchObject({ agentId: undefined });
  });

  it("ignores only the timestamp when telling whether a flow changed", () => {
    const flow = flowOf([claude("a", "A")]);
    expect(snapshotFlow({ ...flow, updatedAt: 1 })).toBe(snapshotFlow({ ...flow, updatedAt: 2 }));
    expect(snapshotFlow({ ...flow, name: "other" })).not.toBe(snapshotFlow(flow));
  });
});

describe("teamEdges", () => {
  it("keeps the connections between nodes still on the canvas, once each", () => {
    const flow = flowOf(
      [claude("a", "A"), claude("b", "B")],
      [{ id: "1", from: "a", to: "b", label: "x" }, { id: "2", from: "a", to: "b" }, { id: "3", from: "a", to: "removed" }],
    );
    expect(teamEdges(flow)).toEqual([{ from: "a", to: "b", label: "x" }]);
  });

  it("keeps what a connection says even when an unlabelled one came first", () => {
    const flow = flowOf(
      [claude("a", "A"), claude("b", "B")],
      [{ id: "1", from: "a", to: "b" }, { id: "2", from: "a", to: "b", label: "hands over" }, { id: "3", from: "b", to: "a" }],
    );
    expect(teamEdges(flow)).toEqual([{ from: "a", to: "b", label: "hands over" }, { from: "b", to: "a" }]);
  });
});

describe("teamSaveTarget", () => {
  const team = (id: string, name: string) => ({ id, name, nodes: [] });
  const teams = [team("a", "Equipo"), team("b", "Otro"), team("c", "Equipo")];

  it("overwrites the team the flow came from when the name is still its own", () => {
    expect(teamSaveTarget(teams, "c", " equipo ")).toEqual({ id: "c", replaces: undefined });
  });

  it("asks before replacing a different team that already has that name", () => {
    expect(teamSaveTarget(teams, undefined, "Equipo")).toEqual({ id: "a", replaces: teams[0] });
    expect(teamSaveTarget(teams, "a", "OTRO")).toEqual({ id: "b", replaces: teams[1] });
  });

  it("makes a new team for a new name, leaving the linked one alone", () => {
    expect(teamSaveTarget(teams, "a", "Copia")).toEqual({ id: undefined, replaces: undefined });
    expect(teamSaveTarget(teams, "deleted", "Nuevo")).toEqual({ id: undefined, replaces: undefined });
  });

  it("doesn't count the link to a team as a change to the flow", () => {
    const flow = flowOf([claude("a", "A")]);
    expect(snapshotFlow({ ...flow, teamId: "a" })).toBe(snapshotFlow(flow));
  });
});

describe("removing a node", () => {
  const flow = () => flowOf([claude("a", "A"), claude("b", "B"), claude("c", "C")], [
    { id: "e1", from: "a", to: "b" },
    { id: "e2", from: "a", to: "c" },
    { id: "e3", from: "c", to: "b" },
  ]);

  it("takes every connection to or from it along", () => {
    const next = removeNodeFromFlow(flow(), "b");
    expect(names(next)).toEqual(["A", "C"]);
    expect(links(next)).toEqual(["a>c"]);
  });

  it("prunes connections left pointing at a missing node, and keeps the flow when there are none", () => {
    const stale = { ...flow(), nodes: flow().nodes.filter((n) => n.id !== "b") };
    expect(links(pruneDanglingEdges(stale))).toEqual(["a>c"]);
    const clean = flow();
    expect(pruneDanglingEdges(clean)).toBe(clean);
  });
});
