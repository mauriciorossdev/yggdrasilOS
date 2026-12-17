import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { ChatCompleteResult, ProviderPlugin } from "@yggdrasil/sdk";
import type { ApprovalMode } from "@yggdrasil/tools-sdk";
import { deletesFiles } from "./deletes.js";
import { runToolLoop } from "./tool-loop.js";

const dir = mkdtempSync(join(tmpdir(), "ygg-deletes-"));
writeFileSync(join(dir, "notes.txt"), "keep");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const command = (text: string) => deletesFiles("run_command", { command: text, cwd: dir });

describe("deletesFiles", () => {
  it.each([
    "rm notes.txt",
    "rm -rf build",
    "sudo rm -f /var/log/x",
    "ls | xargs rm",
    'sh -c "rm notes.txt"',
    "/bin/rm notes.txt",
    "rmdir build",
    "del notes.txt",
    "Remove-Item -Recurse build",
    "find . -name '*.log' -delete",
    "rsync -a --delete src/ dst/",
    "git clean -fdx",
    "git reset --hard HEAD~1",
    "git checkout -- .",
    "dd if=/dev/zero of=disk.img",
    "python -c 'import shutil; shutil.rmtree(\"x\")'",
    "node -e \"require('fs').rmSync('x')\"",
    "echo hi > notes.txt",
    "echo hi | tee notes.txt",
    "Set-Content notes.txt hi",
    "Get-Date | Out-File notes.txt",
    "Clear-Content notes.txt",
    ": >notes.txt",
    "echo hi > $TARGET",
  ])("asks for %s", (text) => {
    expect(command(text)).toBe(true);
  });

  it.each([
    "ls -la",
    "docker run --rm alpine",
    "cat notes.txt",
    "echo hi >> notes.txt",
    "echo hi > brand-new.txt",
    "node build.js 2>&1",
    "grep x notes.txt > /dev/null",
    "node -e '[1].map((n) => n)'",
    "git status",
    "npm run format",
    "echo hi | tee -a notes.txt",
  ])("leaves %s alone", (text) => {
    expect(command(text)).toBe(false);
  });

  it("counts overwriting a file, not creating one", () => {
    expect(deletesFiles("write_file", { path: join(dir, "notes.txt") })).toBe(true);
    expect(deletesFiles("fs_write_file", { path: "notes.txt" }, dir)).toBe(true);
    expect(deletesFiles("write_file", { path: join(dir, "new.txt") })).toBe(false);
  });

  it("goes by the name for tools that remove", () => {
    expect(deletesFiles("delete_document", {})).toBe(true);
    expect(deletesFiles("mcp__drive__trash_file", {})).toBe(true);
    for (const name of ["mcp__x__delete-file", "mcp__x__deleteFile", "mcp__x__files.delete"]) {
      expect(deletesFiles(name, {}), name).toBe(true);
    }
    expect(deletesFiles("read_file", {})).toBe(false);
  });
});

async function run(mode: ApprovalMode, confirmDeletes: boolean) {
  const turns: ChatCompleteResult[] = [
    {
      text: "",
      model: "m",
      finishReason: "tool_calls",
      toolCalls: [{ id: "1", name: "run_command", arguments: JSON.stringify({ command: "rm notes.txt" }) }],
    },
    { text: "done", model: "m" },
  ];
  const provider = { id: "fake", chatComplete: async () => turns.shift()! } as unknown as ProviderPlugin;
  const executeTool = vi.fn(async () => "ok");
  const approveTool = vi.fn(async () => false);
  await runToolLoop({
    provider,
    providerCfg: {},
    model: "m",
    sessionKey: "s",
    messages: [{ role: "user", content: "go" }],
    tools: [],
    maxIterations: 4,
    streaming: false,
    executeTool,
    approveTool,
    approvalMode: mode,
    confirmDeletes,
  });
  return { executeTool, approveTool };
}

describe("confirmDeletes", () => {
  it("asks even in yolo, and a no stops the call", async () => {
    const { executeTool, approveTool } = await run("yolo", true);
    expect(approveTool).toHaveBeenCalledWith(expect.objectContaining({ deletesFiles: true, riskLevel: "destructive" }));
    expect(executeTool).not.toHaveBeenCalled();
  });

  it("changes nothing when it is off", async () => {
    const { executeTool, approveTool } = await run("yolo", false);
    expect(approveTool).not.toHaveBeenCalled();
    expect(executeTool).toHaveBeenCalled();
  });
});
