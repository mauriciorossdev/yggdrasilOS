import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HarnessAttemptParams, ToolApprovalRequest } from "@yggdrasil/sdk";
import { claudeArgs, claudeEnv, safeModel } from "./claude.js";
import type { AgentRun } from "./agents.js";
import { createClaudeCodeHarness } from "./harness.js";

const fake = fileURLToPath(new URL("../test/fake-claude.mjs", import.meta.url));

let home: string;
let project: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "ygg-cc-home-"));
  project = await mkdtemp(join(tmpdir(), "ygg-cc-project-"));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
  await rm(project, { recursive: true, force: true });
});

function setup(answer: (request: ToolApprovalRequest) => boolean = () => true) {
  const asked: ToolApprovalRequest[] = [];
  const events: Array<{ name: string; payload: Record<string, unknown> }> = [];
  const deltas: string[] = [];
  const harness = createClaudeCodeHarness({ command: process.execPath, prefixArgs: [fake], stateDir: home, approverPath: "unused" });
  const run = (message: string, extra: Partial<HarnessAttemptParams> = {}) =>
    harness.runAttempt({
      sessionKey: "s1",
      provider: "claude-code",
      message,
      history: [],
      workspaceRoot: project,
      onDelta: (d) => deltas.push(d),
      approveTool: async (request) => {
        asked.push(request);
        return answer(request);
      },
      events: {
        on: () => () => {},
        off: () => {},
        emit: async (name, payload) => void events.push({ name, payload: payload as Record<string, unknown> }),
      },
      ...extra,
    });
  return { harness, run, asked, events, deltas };
}

describe("Claude Code engine", () => {
  it("asks to trust the folder once, and does nothing without it", async () => {
    const refused = setup(() => false);
    const result = await refused.run("hi");
    expect(result.classification).toBe("cancelled");
    expect(refused.deltas).toEqual([]);

    const { run, asked } = setup();
    expect((await run("hi")).text).toBe("echo: hi");
    await run("again", { history: [{ role: "assistant", content: "echo: hi" }] });
    expect(asked.map((r) => r.args.folder)).toEqual([project]);
  });

  it("still takes messages while a second background agent works", async () => {
    const { run } = setup();
    const result = await run("chain", {
      steering: {
        listen: (listener) => {
          setTimeout(() => expect(listener({ text: "and this", consumed: () => {} })).toBe(true), 200);
          return () => {};
        },
      },
    });
    expect(result.classification).toBe("ok");
    expect(result.text).toBe("one launched\n\ntwo launched\n\nGot: and this\n\nboth done");
    expect(result.historyText).toBe("both done");
  });

  it("takes a message sent mid-turn and saves it where the model read it", async () => {
    const { run } = setup();
    let consumed = 0;
    const result = await run("steer", {
      steering: {
        listen: (listener) => {
          setTimeout(() => expect(listener({ text: "also this", consumed: () => void consumed++ })).toBe(true), 50);
          return () => {};
        },
      },
    });
    expect(consumed).toBe(1);
    expect(result.text).toBe("Working.\n\nGot: also this");
    expect(result.historyText).toBe("Got: also this");
    expect(result.sessionAppend).toEqual([
      { role: "assistant", content: "Working." },
      { role: "user", content: "also this" },
    ]);
  });

  it("streams the reply and reports context and quota", async () => {
    const { run, deltas, events } = setup();
    const result = await run("hi");
    expect(result).toMatchObject({ text: "echo: hi", classification: "ok", usage: { inputTokens: 10, outputTokens: 5 } });
    expect(deltas).toEqual(["echo: hi"]);
    expect(events.find((e) => e.name === "engine.usage")?.payload).toMatchObject({
      sessionKey: "s1",
      apiKeySource: "none",
      contextPercent: 10,
      fiveHour: { usedPercentage: 11, resetsAt: 100 },
      sevenDay: { usedPercentage: 40, resetsAt: 200 },
    });
  });

  it("announces the text before a tool as the tool starts, and keeps the rest apart", async () => {
    const { run, events } = setup();
    const result = await run("tool");
    const names = events.map((e) => e.name);
    expect(names.indexOf("chat.segment")).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("chat.segment")).toBeLessThan(names.indexOf("tool.execute"));
    expect(events.find((e) => e.name === "chat.segment")?.payload).toEqual({ sessionKey: "s1", text: "Running it." });
    expect(result.historyText).toBe("Done.");
  });

  it("sends permissions to the approval bar and records the tool", async () => {
    const { run, asked, events } = setup();
    const result = await run("tool");
    expect(asked.at(-1)).toMatchObject({ toolName: "Bash", args: { command: "echo hi" }, riskLevel: "moderate" });
    expect(result.text).toBe("Running it.\n\nDone.");
    expect(events.find((e) => e.name === "tool.execute")?.payload).toMatchObject({ toolName: "Bash", status: "ok", result: "hi" });
    // What it said before the call is saved before the call; only the rest closes the turn.
    expect(result.sessionAppend?.map((m) => [m.role, m.content])).toEqual([["assistant", "Running it."], ["assistant", ""], ["tool", "hi"]]);
    expect(result.historyText).toBe("Done.");
  });

  it("a refused permission reaches claude as a denial", async () => {
    const { run, events } = setup((request) => "folder" in request.args);
    await run("tool");
    expect(events.find((e) => e.name === "tool.execute")?.payload).toMatchObject({ status: "error", error: "The user said no." });
  });

  it("yolo approves inside Yggdrasil without asking", async () => {
    const { run, asked, events } = setup();
    await run("tool", { approvalMode: "yolo" });
    expect(asked).toHaveLength(1); // only the folder trust, which no mode skips
    expect(events.find((e) => e.name === "tool.execute")?.payload).toMatchObject({ status: "ok" });
  });

  it("asks before a delete in every mode when the project says so", async () => {
    for (const approvalMode of ["yolo", "auto-safe", "auto"] as const) {
      const { run, asked } = setup();
      await run("remove", { approvalMode, confirmDeletes: true });
      expect(asked.at(-1)).toMatchObject({ toolName: "Bash", deletesFiles: true });
    }
    const { run, asked } = setup();
    await run("remove", { approvalMode: "yolo" });
    expect(asked.some((r) => r.toolName === "Bash")).toBe(false);
  });

  it("auto still asks before a command", async () => {
    const { run, asked } = setup();
    await run("tool", { approvalMode: "auto-safe" });
    expect(asked.length).toBeGreaterThan(1);
  });

  it("builds a section per subagent, nested ones inside, and says which one asks", async () => {
    const { run, asked, events } = setup();
    const result = await run("agent");
    expect(asked.at(-1)?.toolName).toBe("Bash · Run tests");
    expect(result.text).toBe("All good.");
    // Agent calls are sections, not tool cards.
    expect(events.filter((e) => e.name === "tool.execute")).toEqual([]);

    const updates = events.filter((e) => e.name === "engine.agent").map((e) => e.payload.agent as AgentRun);
    expect(updates.some((a) => a.status === "waiting")).toBe(true);
    const final = updates.at(-1)!;
    expect(final).toMatchObject({ id: "a1", name: "Run tests", type: "general-purpose", status: "done" });
    expect(final.steps).toMatchObject([
      { kind: "text", text: "inner thoughts" },
      { kind: "tool", name: "Bash", status: "ok", result: "ok" },
      { kind: "agent", agent: { name: "Deeper", status: "done", steps: [{ kind: "tool", name: "Read", status: "ok" }] } },
    ]);
    expect(result.sessionAppend).toMatchObject([{ role: "tool", name: "yggdrasil:agent", content: 'Agent "Run tests": done', agentRun: { id: "a1" } }]);
  });

  it("keeps a background agent running until it reports, hiding the launch note", async () => {
    const { run, events } = setup();
    const result = await run("background");
    expect(result.text).toBe("launched\n\nthe agent finished");
    // Answered while the agent still worked, and not repeated at the end.
    expect(events.filter((e) => e.name === "chat.segment").map((e) => e.payload)).toMatchObject([{ text: "launched", reply: true }]);
    expect(result.historyText).toBe("the agent finished");
    const updates = events.filter((e) => e.name === "engine.agent").map((e) => e.payload.agent as AgentRun);
    expect(updates.map((a) => a.status)).toEqual(["running", "running", "done"]);
    expect(updates.at(-1)).toMatchObject({ name: "Wait", background: true, steps: [] });
    expect(events.filter((e) => e.name === "tool.execute")).toEqual([]);
  });

  it("an agent cut off mid-tool is saved stopped, with nothing left running", async () => {
    const controller = new AbortController();
    const { run, events } = setup();
    const updates = () => events.filter((e) => e.name === "engine.agent").map((e) => e.payload.agent as AgentRun);
    const pending = run("stuck-agent", { signal: controller.signal });
    while (!updates().at(-1)?.steps.length) await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    const result = await pending;

    const stopped = { status: "stopped", steps: [{ kind: "tool", status: "error", result: "(stopped)" }] };
    expect(updates().at(-1)).toMatchObject(stopped);
    expect(result.sessionAppend).toMatchObject([{ content: 'Agent "Slow": stopped', agentRun: stopped }]);
  });

  it("refuses a second turn on a conversation that is still working", async () => {
    const controller = new AbortController();
    const { run, deltas } = setup();
    const first = run("hang", { signal: controller.signal });
    while (!deltas.length) await new Promise((r) => setTimeout(r, 20));
    expect((await run("hi", { history: [{ role: "assistant", content: "x" }] })).text).toMatch(/still working/);
    controller.abort();
    await first;
    expect((await run("hi", { history: [{ role: "assistant", content: "x" }] })).text).toBe("echo: hi");
  });

  it("speaks the app's language", async () => {
    const { run, asked } = setup(() => false);
    const result = await run("hi", { metadata: { uiLanguage: "es" } });
    expect(asked[0]?.toolName).toBe("Claude Code: confiar en esta carpeta");
    expect(result.text).toBe("Claude Code no se inició: no confiaste en esta carpeta.");
  });

  it("reports an expired login as an error, once", async () => {
    const { run } = setup();
    expect(await run("expired")).toMatchObject({ classification: "error", text: "Claude Code: Login expired · Run /login" });
  });

  it("stops the process when the turn is cancelled", async () => {
    const controller = new AbortController();
    const { run, deltas } = setup();
    const pending = run("hang", { signal: controller.signal });
    while (!deltas.length) await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    expect(await pending).toMatchObject({ classification: "cancelled", text: "working\n\n(stopped)" });
  });

  it("resumes its own conversation and refuses one another engine started", async () => {
    const record = join(home, "record.json");
    process.env.CLAUDE_CONFIG_DIR = home; // allow-listed: lets the fake find where to record
    const { run, harness } = setup();
    await run("hi");
    expect(await harness.ownsSession!(project, "s1")).toBe(true);
    expect(await harness.ownsSession!(project, "other")).toBe(false);

    const foreign = await run("hi", { sessionKey: "other", history: [{ role: "assistant", content: "from llm" }] });
    expect(foreign.text).toMatch(/another engine/);
    expect(await harness.ownsSession!(project, "other")).toBe(false);
    delete process.env.CLAUDE_CONFIG_DIR;
    await rm(record, { force: true });
    const state = JSON.parse(await readFile(join(home, "claude-code.json"), "utf8")) as { sessions: Record<string, string> };
    expect(Object.values(state.sessions)).toEqual(["claude-session-1"]);
  });

  it("explains a missing claude", async () => {
    const harness = createClaudeCodeHarness({ command: "claude-that-does-not-exist", stateDir: home, approverPath: "unused" });
    const result = await harness.runAttempt({ sessionKey: "s", provider: "claude-code", message: "hi", workspaceRoot: project, approveTool: async () => true });
    expect(result.text).toMatch(/isn't installed/);
  });
});

describe("how claude is started", () => {
  it("never passes the gateway's secrets or an API key", () => {
    const env = claudeEnv({ PATH: "/bin", HOME: "/h", ANTHROPIC_API_KEY: "a", YGGDRASIL_API_KEY: "b", YGGDRASIL_PANE_CONTROL_TOKEN: "c" });
    expect(Object.keys(env).sort()).toEqual(["HOME", "PATH"]);
  });

  it("loads the user's own settings and MCP servers only when asked", () => {
    const own = claudeArgs({ mcpConfig: "m", mode: "auto" });
    expect(own).toContain("--strict-mcp-config");
    expect(own[own.indexOf("--setting-sources") + 1]).toBe("project");

    const asTerminal = claudeArgs({ mcpConfig: "m", mode: "auto", userSettings: true });
    expect(asTerminal).not.toContain("--strict-mcp-config");
    expect(asTerminal[asTerminal.indexOf("--setting-sources") + 1]).toBe("user,project,local");
    // Our approver stays either way.
    expect(asTerminal).toContain("--permission-prompt-tool");
  });

  it("maps the chat's modes and ignores a model that looks like a flag", () => {
    expect(claudeArgs({ mcpConfig: "m", mode: "plan" })).toContain("plan");
    expect(claudeArgs({ mcpConfig: "m", mode: "restrict" }).join(" ")).toContain('"ask"');
    expect(claudeArgs({ mcpConfig: "m", mode: "yolo" }).join(" ")).not.toContain("bypassPermissions");
    expect(safeModel("--dangerously-skip-permissions")).toBeUndefined();
    expect(safeModel("haiku")).toBe("haiku");
    expect(claudeArgs({ mcpConfig: "m", mode: "auto", systemPrompt: "Be brief." }).join(" ")).toContain("--append-system-prompt Be brief.");
  });
});
