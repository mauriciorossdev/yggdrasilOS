import { beforeEach, describe, expect, it, vi } from "vitest";

const turn = vi.hoisted(() => ({ params: undefined as undefined | Record<string, any> }));

vi.mock("@yggdrasil/pipeline", () => ({
  getPaneDelegate: () => undefined,
  runChannelTurn: async (params: Record<string, any>) => {
    turn.params = params;
    return { replyText: "ok", harnessId: "fake" };
  },
}));
vi.mock("@yggdrasil/kernel", () => ({ getKernelContext: () => ({ config: { agents: [{ id: "helper" }] }, workspaceRoot: "/p" }) }));
vi.mock("@yggdrasil/sessions", () => ({ getSessionStore: () => ({}) }));

import { invokeAgentTool } from "./invoke-agent-tool.js";

beforeEach(() => {
  turn.params = undefined;
});

describe("invoke_agent permissions", () => {
  it("asks through the conversation that delegated, in its mode, naming the agent", async () => {
    const asked: Array<Record<string, unknown>> = [];
    await invokeAgentTool.execute(
      {
        sessionKey: "desktop:default:parent",
        config: {},
        approval: { mode: "auto-safe", approveTool: async (request) => (asked.push(request), true) },
      },
      { agentId: "helper", message: "go" },
    );

    expect(turn.params?.approvalMode).toBe("auto-safe");
    const answer = await turn.params?.approveTool({ sessionKey: "sub", toolName: "run_command", args: { command: "ls" } });
    expect(answer).toBe(true);
    expect(asked).toEqual([{ sessionKey: "desktop:default:parent", toolName: "helper · run_command", args: { command: "ls" } }]);
  });

  it("refuses when the conversation that delegated has nobody to ask", async () => {
    await invokeAgentTool.execute({ sessionKey: "s", config: {} }, { agentId: "helper", message: "go" });
    expect(await turn.params?.approveTool({ sessionKey: "sub", toolName: "run_command", args: {} })).toBe(false);
  });
});
