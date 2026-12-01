/**
 * The real tool definitions going through the tool loop: what asks in each mode.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ApprovalMode } from "@yggdrasil/tools-sdk";
import { runToolLoop } from "../../packages/harness-llm/src/tool-loop.js";
import { getTool, registerToolDefinition } from "../../packages/tools-runtime/src/registry.js";
import { readFileTool, writeFileTool } from "../../packages/tool-system/src/filesystem.js";

let project: string;
let outside: string;

beforeAll(async () => {
  project = await mkdtemp(join(tmpdir(), "approval-project-"));
  outside = await mkdtemp(join(tmpdir(), "approval-outside-"));
  await writeFile(join(project, "in.txt"), "in");
  await writeFile(join(outside, "out.txt"), "out");
});

afterAll(async () => {
  await rm(project, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

/** Runs one call of a real tool and says whether the user was asked, and whether it ran. */
async function call(mode: ApprovalMode, def: typeof readFileTool, args: Record<string, unknown>, withApprover = true) {
  let asked = false;
  let ran = false;
  let turns = 0;
  await runToolLoop({
    provider: {
      id: "fake",
      chatComplete: async () =>
        turns++ === 0
          ? { text: "", model: "fake", finishReason: "tool_calls", toolCalls: [{ id: "1", name: def.name, arguments: JSON.stringify(args) }] }
          : { text: "done", model: "fake", finishReason: "stop" },
    } as never,
    providerCfg: {} as never,
    model: "fake",
    sessionKey: "s",
    messages: [{ role: "user", content: "go" }],
    tools: [],
    maxIterations: 3,
    streaming: false,
    approvalMode: mode,
    workspaceRoot: project,
    getToolDefinition: () => def,
    executeTool: async () => {
      ran = true;
      return "ok";
    },
    approveTool: withApprover
      ? async () => {
          asked = true;
          return false;
        }
      : undefined,
  });
  return { asked, ran };
}

describe("approval of real tools", () => {
  it("reads inside the project freely and asks outside only in Manual", async () => {
    const inside = { path: join(project, "in.txt") };
    const out = { path: join(outside, "out.txt") };
    expect(await call("auto", readFileTool, inside)).toEqual({ asked: false, ran: true });
    expect(await call("auto", readFileTool, out)).toEqual({ asked: true, ran: false });
    expect(await call("auto-safe", readFileTool, out)).toEqual({ asked: false, ran: true });
    expect(await call("plan", readFileTool, out)).toEqual({ asked: false, ran: true });
  });

  it("asks before writing in Auto too", async () => {
    expect(await call("auto-safe", writeFileTool, { path: join(project, "new.txt"), content: "x" })).toEqual({ asked: true, ran: false });
  });

  it("refuses, instead of running, when nobody can be asked", async () => {
    expect(await call("auto", writeFileTool, { path: join(project, "new.txt"), content: "x" }, false)).toEqual({ asked: false, ran: false });
    expect(await call("yolo", writeFileTool, { path: join(project, "new.txt"), content: "x" }, false)).toEqual({ asked: false, ran: true });
  });

  it("keeps the risk information through the registry", () => {
    registerToolDefinition(readFileTool);
    expect(getTool(readFileTool.name)?.assessRisk).toBeTypeOf("function");
    expect(getTool(readFileTool.name)?.readOnly).toBe(true);
  });
});
