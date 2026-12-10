import { describe, expect, it } from "vitest";
import type { AgentFlowNode, AgentTeamEdge } from "../types.js";
import { nodeHandles, yggdrasilTeamNote } from "./yggdrasilTeam.js";

const ygg = (id: string, name: string, harness: object = {}): AgentFlowNode =>
  ({ id, name, position: { x: 0, y: 0 }, harness: { type: "yggdrasil", agentId: "", ...harness } }) as AgentFlowNode;
const claude = (id: string, name: string): AgentFlowNode =>
  ({ id, name, position: { x: 0, y: 0 }, harness: { type: "claude" } }) as AgentFlowNode;

describe("nodeHandles", () => {
  it("makes a short unique slug per yggdrasil node and skips the others", () => {
    const handles = nodeHandles([ygg("a", "Front-end Dev"), ygg("b", "Front-end Dev"), ygg("c", "Ñandú  QA!"), claude("d", "Worker"), ygg("e", "!!!")]);
    expect(handles.get("a")).toBe("front-end-dev");
    expect(handles.get("b")).toBe("front-end-dev-2");
    expect(handles.get("c")).toBe("nandu-qa");
    expect(handles.has("d")).toBe(false);
    expect(handles.get("e")).toBe("node");
  });
});

describe("yggdrasilTeamNote", () => {
  const lead = ygg("l", "Agent 1");
  const front = ygg("f", "frontend-developer", { initialPrompt: "--- Role: frontend-developer ---\nYou are a senior frontend developer." });
  const back = ygg("b", "Backend Engineer", { task: "Build the API", initialPrompt: "ctx" });
  const nodes = [lead, front, back, claude("c", "Reviewer")];
  const edges: AgentTeamEdge[] = [
    { from: "l", to: "f" },
    { from: "l", to: "b" },
    { from: "l", to: "c" },
  ];
  const handles = nodeHandles(nodes);

  it("lists the neighbours with their handle and what they do, and says how to reach them", () => {
    const note = yggdrasilTeamNote(lead, handles, nodes, edges);
    expect(note).toContain("invoke_agent");
    expect(note).toContain('You are "agent-1"');
    expect(note).toContain("- frontend-developer (you lead): You are a senior frontend developer.");
    expect(note).toContain("- backend-engineer (you lead): Build the API");
  });

  it("leaves out nodes that have no yggdrasil pane", () => {
    expect(yggdrasilTeamNote(lead, handles, nodes, edges)).not.toContain("Reviewer");
  });

  it("tells a child who leads it", () => {
    expect(yggdrasilTeamNote(front, handles, nodes, edges)).toContain("- agent-1 (leads you)");
  });

  it("is empty for a node with no neighbours", () => {
    expect(yggdrasilTeamNote(lead, handles, [lead], [])).toBe("");
    expect(yggdrasilTeamNote(back, handles, nodes, [{ from: "l", to: "c" }])).toBe("");
  });
});
