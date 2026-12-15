import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addFlowAgentTool, listFlowAgentsTool } from "./flow-tools.js";

let root: string;
beforeEach(async () => (root = await mkdtemp(join(tmpdir(), "ygg-flow-"))));
afterEach(() => rm(root, { recursive: true, force: true }));

const ctx = (agentId?: string) => ({ sessionKey: "s", config: {}, workspaceRoot: root, metadata: agentId ? { agentId } : {} });
const saved = async () => JSON.parse(await readFile(join(root, "agent-flow.json"), "utf8"));

describe("agentflow tools", () => {
  it("adds an agent on the caller's engine once, and keeps both of two added together", async () => {
    const [qa, architect] = (await Promise.all([
      addFlowAgentTool.execute(ctx("claude-code"), { name: "QA", role: "test things" }),
      addFlowAgentTool.execute(ctx("claude-code"), { name: "Arquitecto", role: "design things" }),
    ])) as Array<{ handle: string; created: boolean }>;
    expect([qa!.handle, architect!.handle]).toEqual(["qa", "arquitecto"]);
    expect(await addFlowAgentTool.execute(ctx("claude-code"), { name: "qa", role: "other" })).toMatchObject({ created: false, handle: "qa" });
    const { nodes } = await saved();
    expect(nodes.map((n: { harness: unknown }) => n.harness)).toEqual([
      { type: "claude", systemPromptAppend: "test things" },
      { type: "claude", systemPromptAppend: "design things" },
    ]);
  });

  it("links an agent to the one that leads it, and lists them", async () => {
    await addFlowAgentTool.execute(ctx("planner"), { name: "Lead", role: "lead" });
    await addFlowAgentTool.execute(ctx("planner"), { name: "QA", role: "test", reportsTo: "lead" });
    const flow = await saved();
    expect(flow.edges).toEqual([expect.objectContaining({ from: flow.nodes[0].id, to: flow.nodes[1].id })]);
    expect(await listFlowAgentsTool.execute(ctx(), {})).toMatchObject({ agents: [{ handle: "lead", engine: "yggdrasil" }, { handle: "qa", role: "test" }] });
  });

  it("never writes over a flow file it cannot read", async () => {
    await writeFile(join(root, "agent-flow.json"), "{broken");
    await expect(addFlowAgentTool.execute(ctx(), { name: "QA", role: "r" })).rejects.toThrow();
    expect(await readFile(join(root, "agent-flow.json"), "utf8")).toBe("{broken");
  });
});
