import { definePlugin } from "@yggdrasil/sdk";
import { defineTool, pathRisk } from "@yggdrasil/tools-sdk";
import { runShellInSandbox } from "@yggdrasil/sandbox-runtime";
import type { YggdrasilConfig } from "@yggdrasil/config";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 300_000;

// Read-only / non-destructive command segments that skip the approval prompt.
// Anything not matched here still requires approval — this list only ever
// grants, never denies (fail closed on ambiguity).
const SAFE_SEGMENT_PATTERNS: RegExp[] = [
  /^sw_vers\b/,
  /^sysctl\s+-n\s+\S+$/,
  /^system_profiler\s+\S+$/,
  /^open\s+-a\s+("[^"]+"|'[^']+'|\S+)$/,
  /^pwd$/,
  /^whoami$/,
  /^date\b/,
  /^uname\b/,
  /^hostname$/,
  /^ls(\s+-\S+)*$/,
];

/**
 * Splits a command on top-level `&&` / `|` boundaries, respecting quotes (so a
 * `|` inside a quoted grep pattern isn't mistaken for a pipe). Returns null
 * (fail closed) on any other shell metacharacter outside quotes (`;`, `||`,
 * background `&`, backticks, `$`, redirection `<`/`>`) — those change control
 * flow or I/O in ways this allowlist doesn't reason about.
 */
function splitShellSequence(command: string): string[] | null {
  const segments: string[] = [];
  let buf = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      buf += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      buf += c;
      continue;
    }
    if (c === "&") {
      if (command[i + 1] === "&") {
        segments.push(buf);
        buf = "";
        i++;
        continue;
      }
      return null; // background `&` — not reasoned about, fail closed
    }
    if (c === "|") {
      if (command[i + 1] === "|") return null; // `||` — fail closed
      segments.push(buf);
      buf = "";
      continue;
    }
    if (";`$<>".includes(c)) return null; // subshells/redirection — fail closed
    buf += c;
  }
  if (quote) return null; // unterminated quote — fail closed
  segments.push(buf);
  return segments.map((s) => s.trim()).filter(Boolean);
}

/**
 * grep reads files, so it is only free over the project's own: no other path, no file of patterns, nothing that the
 * shell would expand to somewhere else. Filtering another command's output names no file.
 */
function isSafeGrep(segment: string, cwd: string, root: string): boolean {
  const words = (segment.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? []).slice(1);
  if (words.some((w) => /^(-[a-zA-Z]*f|--file)/.test(w))) return false;
  const operands = words.filter((w) => !w.startsWith("-")).map((w) => w.replace(/^["']|["']$/g, ""));
  const hasExplicitPattern = words.some((w) => /^(-[a-zA-Z]*e|--regexp)/.test(w));
  const paths = hasExplicitPattern ? operands : operands.slice(1);
  if (pathRisk(".", cwd, root) !== "safe") return false;
  return paths.every((path) => !/^~|\$|`|\.\./.test(path) && pathRisk(path, cwd, root) === "safe");
}

function isSafeShellCommand(command: string, cwd: string, root: string): boolean {
  const segments = splitShellSequence(command);
  if (!segments || segments.length === 0) return false;
  return segments.every((seg) =>
    /^grep\b/.test(seg) ? isSafeGrep(seg, cwd, root) : SAFE_SEGMENT_PATTERNS.some((re) => re.test(seg)),
  );
}

const shellExecTool = defineTool({
  name: "shell_exec",
  description:
    "Execute a shell command in a sandboxed subprocess. " +
    "Stdin is closed. Env is restricted to safe variables. " +
    "Returns stdout, stderr, exitCode, and timedOut flag.",
  riskLevel: "destructive",
  assessRisk(args, context) {
    const command = String(args.command ?? "").trim();
    const root = context?.workspaceRoot ?? process.cwd();
    return isSafeShellCommand(command, args.cwd ? String(args.cwd) : root, root) ? "safe" : "destructive";
  },
  parameters: {
    type: "object",
    properties: {
      command: {
        type: "string",
        description: "Shell command to run (passed to /bin/sh -c)",
      },
      cwd: {
        type: "string",
        description: "Working directory (must exist). Defaults to process cwd.",
      },
      timeout: {
        type: "number",
        description: `Timeout in seconds (default: ${DEFAULT_TIMEOUT_MS / 1000}, max: ${MAX_TIMEOUT_MS / 1000})`,
      },
    },
    required: ["command"],
  },
  async execute(ctx, args) {
    const command = String(args.command ?? "").trim();
    if (!command) return { error: "command is required" };

    const timeoutSec = Number(args.timeout ?? DEFAULT_TIMEOUT_MS / 1000);
    const timeoutMs = Math.min(timeoutSec * 1000, MAX_TIMEOUT_MS);
    const cwd = args.cwd ? String(args.cwd) : undefined;

    const cfg = ctx.config as YggdrasilConfig | undefined;
    const allowedRoot = (cfg?.pluginConfig?.["tool-shell"] as { allowedRoot?: string } | undefined);

    const result = await runShellInSandbox(command, {
      cwd: cwd ?? ctx.workspaceRoot,
      timeout: timeoutMs,
      allowedCwdRoot: allowedRoot?.allowedRoot,
    });

    return {
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      timedOut: result.timedOut,
    };
  },
});

const plugin = definePlugin({
  id: "tool-shell",
  name: "Shell Execution",
  version: "0.1.0",
  register(api) {
    api.registerTool(shellExecTool);
  },
});

export default plugin;
