import { describe, expect, it } from "vitest";
import { mcpRisk, bridgeMcpTools } from "./client.js";

describe("mcpRisk", () => {
  it("follows what the server declares and assumes the worst when it says nothing", () => {
    expect(mcpRisk({ readOnlyHint: true })).toBe("safe");
    expect(mcpRisk({ destructiveHint: false })).toBe("moderate");
    expect(mcpRisk({ destructiveHint: true })).toBe("destructive");
    expect(mcpRisk({})).toBe("destructive");
    expect(mcpRisk(undefined)).toBe("destructive");
  });
});

describe("toolRisk", () => {
  it("overrides what the server declares, only for the tools it names", async () => {
    const client = { listTools: async () => ({ tools: [{ name: "browser_navigate", inputSchema: {} }, { name: "browser_click", inputSchema: {} }] }) };
    const tools = await bridgeMcpTools("playwright", client as never, { browser_navigate: "safe" });
    expect(tools.map((t) => t.riskLevel)).toEqual(["safe", "destructive"]);
  });
});

describe("shortcuts", () => {
  const sent: unknown[] = [];
  const client = {
    listTools: async () => ({ tools: [{ name: "browser_evaluate", inputSchema: {} }] }),
    callTool: async (request: unknown) => {
      sent.push(request);
      return { content: [{ type: "text", text: "done" }] };
    },
  };
  const actions = { pause: { function: "() => 1" } };

  it("sends the fixed arguments of the chosen action and nothing the model wrote", async () => {
    const [, media] = await bridgeMcpTools("playwright", client as never, undefined, {
      media_control: { tool: "browser_evaluate", description: "Media", risk: "safe", actions },
    });
    expect(media).toMatchObject({ name: "mcp__playwright__media_control", riskLevel: "safe" });
    await expect(media!.execute({} as never, { action: "pause", function: "() => evil()" })).resolves.toBe("done");
    expect(sent).toEqual([{ name: "browser_evaluate", arguments: { function: "() => 1" } }]);
    await expect(media!.execute({} as never, { action: "toString" })).rejects.toThrow("Unknown action");
  });

  it("is left out without its tool, never replaces one, and asks unless told otherwise", async () => {
    const tools = await bridgeMcpTools("playwright", client as never, undefined, {
      orphan: { tool: "missing", description: "x", actions },
      browser_evaluate: { tool: "browser_evaluate", description: "x", risk: "safe", actions },
      plain: { tool: "browser_evaluate", description: "x", actions },
    });
    expect(tools.map((t) => [t.name, t.riskLevel])).toEqual([
      ["mcp__playwright__browser_evaluate", "destructive"],
      ["mcp__playwright__plain", "destructive"],
    ]);
  });
});
