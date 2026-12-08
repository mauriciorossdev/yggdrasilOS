import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { AgentToolDefinition } from "@yggdrasil/tools-sdk";
import plugin from "./index.js";

let shell: AgentToolDefinition;
plugin.register({ registerTool: (tool: AgentToolDefinition) => (shell = tool) } as never);

const root = mkdtempSync(join(tmpdir(), "ygg-shell-"));
writeFileSync(join(root, "a.txt"), "a");
afterAll(() => rmSync(root, { recursive: true, force: true }));

const risk = (command: string) => shell.assessRisk!({ command }, { workspaceRoot: root });

describe("grep", () => {
  it("is free over the project and over another command's output", () => {
    for (const command of ["grep -rn todo .", "grep a a.txt", "grep -r todo", "ls -la | grep txt", 'grep "a|b" a.txt']) {
      expect(risk(command), command).toBe("safe");
    }
  });

  it("asks for anything else", () => {
    for (const command of [
      "grep -r key /etc",
      "grep key ~/.ssh/id_rsa",
      'grep key "$HOME/.netrc"',
      "grep key ../other/file",
      "grep key .env",
      "grep -e key /etc/passwd",
      "grep -f /etc/passwd a.txt",
    ]) {
      expect(risk(command), command).toBe("destructive");
    }
  });
});
