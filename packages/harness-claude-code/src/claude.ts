/** How the `claude` process is started and stopped. */
import { execFile, type ChildProcess } from "node:child_process";
import type { ApprovalMode } from "@yggdrasil/tools-sdk";

// An allow list: the gateway's own environment holds its API key and the pane-control token, and
// whatever claude gets, every command it runs gets too. ANTHROPIC_API_KEY is left out on purpose:
// with it the CLI would bill that key instead of the signed-in account.
const ENV_KEYS = [
  "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR",
  "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS", "CLAUDE_CONFIG_DIR",
  // Windows
  "Path", "SystemRoot", "SystemDrive", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA",
  "PROGRAMDATA", "ProgramFiles", "PATHEXT", "ComSpec", "TEMP", "TMP", "USERNAME",
];

export function claudeEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(ENV_KEYS.flatMap((key) => (source[key] === undefined ? [] : [[key, source[key]]])));
}

export const APPROVE_TOOL = "mcp__yggdrasil_approver__approve";

/** A model name that can't be mistaken for a flag; anything else means "the CLI's own default". */
export function safeModel(model: string | undefined): string | undefined {
  return model && model !== "default" && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(model) ? model : undefined;
}

export function claudeArgs(options: {
  mcpConfig: string;
  mode: ApprovalMode;
  model?: string;
  resume?: string;
  /** Behave like the user's own terminal: their settings, CLAUDE.md, hooks and MCP servers. */
  userSettings?: boolean;
  systemPrompt?: string;
}): string[] {
  const model = safeModel(options.model);
  return [
    "-p",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    // Echoes each user message when the model takes it: that is when a mid-turn one counts as delivered.
    "--replay-user-messages",
    "--verbose",
    "--include-partial-messages",
    "--forward-subagent-text",
    // By default only the project's own settings: the user's personal allow rules would skip
    // Yggdrasil's approvals, which is why loading them is the user's choice.
    ...(options.userSettings ? ["--setting-sources", "user,project,local"] : ["--setting-sources", "project", "--strict-mcp-config"]),
    "--mcp-config", options.mcpConfig,
    "--permission-prompt-tool", APPROVE_TOOL,
    // Its answer can't be a yes/no, which is all the approval bar gives.
    "--disallowedTools", "AskUserQuestion",
    "--permission-mode", options.mode === "plan" ? "plan" : "default",
    // Claude runs read-only tools without asking; "restrict" means asking for those too.
    ...(options.mode === "restrict" ? ["--settings", JSON.stringify({ permissions: { ask: ["Read", "Glob", "Grep", "Bash", "WebFetch", "WebSearch"] } })] : []),
    ...(model ? ["--model", model] : []),
    ...(options.systemPrompt ? ["--append-system-prompt", options.systemPrompt] : []),
    ...(options.resume ? ["--resume", options.resume] : []),
  ];
}

const exited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

/** SIGINT then SIGTERM: never SIGKILL first, which would leave the commands it started running. */
export function stopClaude(child: ChildProcess, graceMs = 3000): void {
  if (exited(child) || child.pid === undefined) return;
  if (process.platform === "win32") {
    // No signals on Windows: end the whole tree.
    execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
    return;
  }
  child.kill("SIGINT");
  const timer = setTimeout(() => {
    if (!exited(child)) child.kill("SIGTERM");
  }, graceMs);
  timer.unref();
  child.once("exit", () => clearTimeout(timer));
}
