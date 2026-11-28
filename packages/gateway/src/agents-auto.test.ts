import { describe, expect, it } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mergeConfig, DEFAULT_CONFIG } from "@yggdrasil/config";
import { createDefaultGatewayContext, handleGatewayRequest } from "./methods.js";

describe("agents.list with automatic agents", () => {
  it("reports them as auto, with what they would use, also the old factory values", async () => {
    const root = await mkdtemp(join(tmpdir(), "ygg-agents-auto-"));
    const prompt = DEFAULT_CONFIG.agents![0]!.systemPrompt;
    const agents = [
      { id: "default", label: "Default Agent", provider: "openai-compat", model: "gpt-4o-mini", systemPrompt: prompt },
      { id: "mine", provider: "ollama", model: "qwen3" },
    ];
    await writeFile(join(root, "yggdrasil.config.json"), JSON.stringify({ agents }));
    const ctx = await createDefaultGatewayContext(mergeConfig(DEFAULT_CONFIG, { agents }), null, root);
    const res = await handleGatewayRequest({ id: "1", method: "agents.list", params: {} }, ctx);
    const listed = (res.result as { agents: Array<Record<string, unknown>> }).agents;

    const factory = listed.find((a) => a.id === "default")!;
    expect(factory.provider).toBe("auto");
    expect(factory.model).toBeUndefined();
    // no provider plugins are registered in this test, so only the echo is left to use
    expect(factory.auto).toEqual({ provider: "builtin" });
    expect(listed.find((a) => a.id === "mine")).toMatchObject({ provider: "ollama", model: "qwen3" });
    expect(listed.find((a) => a.id === "mine")!.auto).toBeUndefined();
  });
});
