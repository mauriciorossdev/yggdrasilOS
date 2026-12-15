import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DEFAULT_CONFIG, mergeConfig } from "@yggdrasil/config";
import { bootstrapKernel, resetKernelForTest, resetRegistryForTest } from "@yggdrasil/kernel";
import { registerBuiltinHarnesses } from "@yggdrasil/harness-runtime";
import { resetSessionStoreForTest } from "@yggdrasil/sessions";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { invokeAgentTool } from "./invoke-agent-tool.js";

// An Agent Flow node with no terminal open: it runs here, in the background.
describe("invoke_agent on a flow node", () => {
  let workspaceRoot: string;

  beforeEach(async () => {
    resetRegistryForTest();
    resetKernelForTest();
    resetSessionStoreForTest();
    registerBuiltinHarnesses();
    workspaceRoot = await mkdtemp(join(tmpdir(), "ygg-invoke-flow-"));
    const node = (name: string, harness: object) => ({ id: name, name, position: { x: 0, y: 0 }, harness });
    const nodes = [node("QA", { type: "yggdrasil", agentId: "helper", initialPrompt: "You test." }), node("Gravity", { type: "antigravity" })];
    await writeFile(join(workspaceRoot, "agent-flow.json"), JSON.stringify({ version: 1, name: "f", nodes, edges: [], supervisor: { type: "human" }, updatedAt: 0 }));
    const config = mergeConfig(DEFAULT_CONFIG, { agents: [{ id: "helper", provider: "builtin", model: "echo" }] });
    await bootstrapKernel({ config, workspaceRoot });
  });

  afterEach(() => rm(workspaceRoot, { recursive: true, force: true }));

  const invoke = (agentId: string) => invokeAgentTool.execute({ sessionKey: "s", config: {}, workspaceRoot }, { agentId, message: "do it" });

  it("runs it on its own agent, with its role ahead of the task", async () => {
    const result = (await invoke("qa")) as { delegated: boolean; reply: string };
    expect(result.delegated).toBe(true);
    expect(result.reply).toContain("Your role: QA ---\nYou test.");
    expect(result.reply).toContain("--- Task ---\ndo it");
  });

  it("refuses a node that only works in its own terminal", async () => {
    expect(await invoke("gravity")).toMatchObject({ delegated: false, error: expect.stringContaining("antigravity") });
  });
});
