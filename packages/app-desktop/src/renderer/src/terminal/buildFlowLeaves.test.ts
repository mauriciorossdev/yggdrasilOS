import { describe, expect, it } from "vitest";
import type { AgentFlowNode } from "../types.js";
import { buildFlowLeaves, selectTeamRootNodes } from "./buildFlowLeaves.js";

const yggNode = (harness: object = {}): AgentFlowNode =>
  ({ id: "node-1", name: "Local", position: { x: 0, y: 0 }, harness: { type: "yggdrasil", agentId: "default", ...harness } }) as AgentFlowNode;

describe("buildFlowLeaves — yggdrasil session key", () => {
  it("mints a fresh session key per load by default", () => {
    const a = buildFlowLeaves([yggNode()], "/p").leaves[0]!;
    const b = buildFlowLeaves([yggNode()], "/p").leaves[0]!;
    expect(a.sessionKey).toMatch(/^tui:default:desktop-/);
    expect(a.sessionKey).not.toBe(b.sessionKey);
  });

  it("reuses a stable per-node key when the node continues its conversation", () => {
    const a = buildFlowLeaves([yggNode({ continueSession: true })], "/p").leaves[0]!;
    const b = buildFlowLeaves([yggNode({ continueSession: true })], "/p").leaves[0]!;
    expect(a.sessionKey).toBe("tui:default:desktop-node-node-1");
    expect(b.sessionKey).toBe(a.sessionKey);
  });
});

describe("buildFlowLeaves — yggdrasil task and context", () => {
  it("offers only the task through the pane's Send task button", () => {
    const leaf = buildFlowLeaves([yggNode({ task: "Fix the bug", initialPrompt: "You are a backend engineer." })], "/p").leaves[0]!;
    expect(leaf.initialPrompt).toBe("Fix the bug");
    expect(leaf.args).toEqual(["--system", "You are a backend engineer.", "--node", "local"]);
  });

  it("has no task to send when the node only carries roles", () => {
    expect(buildFlowLeaves([yggNode({ initialPrompt: "You are a backend engineer." })], "/p").leaves[0]!.initialPrompt).toBeUndefined();
  });
});

describe("buildFlowLeaves — yggdrasil orchestration", () => {
  const lead = { id: "l", name: "Agent 1", position: { x: 0, y: 0 }, harness: { type: "yggdrasil", agentId: "", initialPrompt: "Lead the team." } } as AgentFlowNode;
  const front = { id: "f", name: "Frontend Dev", position: { x: 0, y: 0 }, harness: { type: "yggdrasil", agentId: "", task: "Build the UI" } } as AgentFlowNode;
  const edges = [{ from: "l", to: "f" }];
  const argOf = (args: string[] | undefined, flag: string) => args?.[args.indexOf(flag) + 1];

  it("names each pane by its node and lists the teammates in its context", () => {
    const { leaves } = buildFlowLeaves([lead, front], "/p", edges);
    const [l, f] = leaves;
    expect(argOf(l!.args, "--node")).toBe("agent-1");
    expect(argOf(f!.args, "--node")).toBe("frontend-dev");
    const system = argOf(l!.args, "--system")!;
    expect(system).toContain("Lead the team.");
    expect(system).toContain("- frontend-dev (you lead): Build the UI");
    expect(argOf(f!.args, "--system")).toContain("- agent-1 (leads you)");
  });

  it("still names a lone node, with no team in its context", () => {
    const leaf = buildFlowLeaves([lead], "/p").leaves[0]!;
    expect(argOf(leaf.args, "--node")).toBe("agent-1");
    expect(argOf(leaf.args, "--system")).toBe("Lead the team.");
  });
});

describe("buildFlowLeaves — claude user MCP", () => {
  const claudeNode = (harness: object = {}): AgentFlowNode =>
    ({ id: "c1", name: "Worker", position: { x: 0, y: 0 }, harness: { type: "claude", ...harness } }) as AgentFlowNode;

  it("carries the node's own MCP choice to the pane", () => {
    const choice = { mode: "pick" as const, allowed: ["playwright"], known: ["playwright", "aws-mcp"] };
    expect(buildFlowLeaves([claudeNode({ userMcp: choice })], "/p").leaves[0]!.claudeUserMcp).toEqual(choice);
  });

  it("leaves it unset (global setting) when the node has none", () => {
    expect(buildFlowLeaves([claudeNode()], "/p").leaves[0]!.claudeUserMcp).toBeUndefined();
  });
});

describe("buildFlowLeaves — team roster note", () => {
  const node = (id: string, name: string, initialPrompt?: string): AgentFlowNode =>
    ({ id, name, position: { x: 0, y: 0 }, harness: { type: "claude", initialPrompt } }) as AgentFlowNode;
  const lead = node("lead", "Orquestador", "Reparte el trabajo.");
  const front = node("front", "Frontend", "Implementa la UI.");
  const qa = node("qa", "QA", "Escribe tests.");
  const team = [lead, front, qa];
  const edges = [
    { from: "lead", to: "front" },
    { from: "lead", to: "qa" },
  ];
  const leadPrompt = (spawn: AgentFlowNode[]) =>
    buildFlowLeaves(spawn, "/p", edges, team).leaves.find((l) => l.title === "Orquestador")!.initialPrompt!;

  it("lists members as live when they spawn in the same batch (Load into Terminal)", () => {
    const prompt = leadPrompt(team);
    expect(prompt).toContain("spawned alongside you");
    expect(prompt).toContain("- Frontend: Implementa la UI.");
    expect(prompt).not.toContain("not started yet");
  });

  it("gives an antigravity lead curl pane tools instead of MCP tool names", () => {
    const agyLead: AgentFlowNode = { ...lead, harness: { type: "antigravity", initialPrompt: "Reparte el trabajo." } };
    const prompt = buildFlowLeaves([agyLead, front, qa], "/p", edges, [agyLead, front, qa]).leaves.find(
      (l) => l.title === "Orquestador",
    )!.initialPrompt!;
    expect(prompt).toContain("spawned alongside you");
    expect(prompt).toContain('node "$YGG_PANE_CLI" write');
    expect(prompt).not.toContain("curl");
    expect(prompt).not.toContain("write_pane/read_pane");
    expect(prompt).not.toContain("create_pane");
  });

  it("asks the root to create members that a saved-team load doesn't spawn", () => {
    const prompt = leadPrompt(selectTeamRootNodes(team, edges));
    expect(prompt).toMatch(/^Reparte el trabajo\./);
    expect(prompt).toContain("not started yet");
    expect(prompt).toContain("create_pane");
    expect(prompt).toContain("- QA: Escribe tests.");
    expect(prompt).not.toContain("spawned alongside you");
  });

  it("splits a partly spawned team into live and to-create", () => {
    const prompt = leadPrompt([lead, front]);
    const [live, missing] = prompt.split("not started yet");
    expect(live).toContain("- Frontend:");
    expect(live).not.toContain("- QA:");
    expect(missing).toContain("- QA:");
  });

  it("leaves a node without members untouched", () => {
    expect(buildFlowLeaves([front], "/p", edges, team).leaves[0]!.initialPrompt).toBe("Implementa la UI.");
  });
});

describe("selectTeamRootNodes — yggdrasil nodes", () => {
  const ygg = (id: string): AgentFlowNode => ({ ...yggNode(), id, name: id });
  const claude = (id: string): AgentFlowNode =>
    ({ id, name: id, position: { x: 0, y: 0 }, harness: { type: "claude" } }) as AgentFlowNode;

  it("spawns every yggdrasil node, connected or not", () => {
    const nodes = [ygg("lead"), ygg("backend"), ygg("frontend")];
    const edges = [
      { from: "lead", to: "backend" },
      { from: "lead", to: "frontend" },
    ];
    expect(selectTeamRootNodes(nodes, edges).map((n) => n.id)).toEqual(["lead", "backend", "frontend"]);
    expect(selectTeamRootNodes(nodes, []).map((n) => n.id)).toEqual(["lead", "backend", "frontend"]);
  });

  it("still leaves a claude orchestrator's workers to it", () => {
    const nodes = [claude("boss"), claude("worker"), ygg("local")];
    const edges = [{ from: "boss", to: "worker" }];
    expect(selectTeamRootNodes(nodes, edges).map((n) => n.id)).toEqual(["boss", "local"]);
    expect(selectTeamRootNodes([claude("a"), claude("b")], []).map((n) => n.id)).toEqual(["a"]);
  });
});
