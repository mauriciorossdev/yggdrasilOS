import { spawn, type ChildProcess } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

const DELIM = "___YGGDRASIL_PATH___";
const PATH_LINE = new RegExp(`${DELIM}(.*?)${DELIM}`);
const TIMEOUT_MS = 10_000;
/** Profiles can print banners before the PATH; keep only the tail of the output. */
const MAX_OUTPUT = 1024 * 1024;

const probes = new Set<ChildProcess>();

/**
 * SIGKILL the shell and everything it started. Never SIGTERM: a shell can catch it
 * and run exit hooks from inside the signal handler.
 */
function killProbe(child: ChildProcess): void {
  if (!probes.delete(child) || child.pid === undefined) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // The whole group already exited.
  }
}

/** For app quit: the probes run in their own process group, so they'd outlive the app. */
export function killShellPathProbes(): void {
  for (const child of [...probes]) killProbe(child);
}

/** The current PATH plus the usual install folders, for when the shell never answered. */
export function fallbackPath(current = process.env.PATH ?? "", home = homedir()): string {
  const dirs = current.split(delimiter).filter(Boolean);
  const usual = [join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  return [...usual.filter((dir) => !dirs.includes(dir)), ...dirs].join(delimiter);
}

/**
 * An Electron app launched from Finder/Dock (not from a terminal) inherits
 * macOS's minimal LaunchServices PATH — it never sources ~/.zshrc/.zprofile,
 * so anything installed via nvm, Homebrew, or a `~/.local/bin` installer
 * (node, claude, agy, ...) is invisible to it. `node-pty`'s spawn execs the
 * target binary directly with no shell in between (see terminals.ts), so
 * without this fix any Agent Flow harness whose CLI lives outside the OS
 * default PATH fails immediately (execvp ENOENT) with no pty output at all —
 * the "[process exited (code 1)]" symptom, and nothing to explain it. The
 * plain Terminal tab doesn't need this: that pty runs a real login shell,
 * which sources its own profile independently of this process's env.
 *
 * `-ilc` runs an interactive login shell so profile files that only fire for
 * those actually get sourced; some setups print banners/noise on top of that,
 * so the PATH is wrapped in a unique delimiter and pulled out with a regex
 * rather than assumed to be the only or last line of output.
 *
 * Startup waits for this (bootState.ts's "settings" stage), so it never depends
 * on the shell exiting: it resolves as soon as the PATH is printed, or after
 * `timeoutMs`, and then kills the shell's process group. A zsh once deadlocked in
 * an exit hook while handling a signal mid-write, and the app loaded forever.
 */
export function resolveShellPathAsync({
  shell = process.env.SHELL || "/bin/zsh",
  timeoutMs = TIMEOUT_MS,
}: { shell?: string; timeoutMs?: number } = {}): Promise<string> {
  if (process.platform === "win32") return Promise.resolve(process.env.PATH ?? "");

  return new Promise((resolve) => {
    // detached: its own process group, so one signal reaches its subshells too.
    // stdin ignored: a profile that asks something gets EOF instead of waiting.
    const child = spawn(shell, ["-ilc", `echo ${DELIM}\${PATH}${DELIM}`], {
      detached: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    probes.add(child);

    let output = "";
    let settled = false;
    const finish = (path: string | undefined, why: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killProbe(child);
      child.stdout?.destroy();
      if (path) return resolve(path);
      console.warn(`[shellPath] ${shell} ${why}; using the usual folders instead`);
      resolve(fallbackPath());
    };
    const timer = setTimeout(() => finish(undefined, `didn't answer in ${timeoutMs} ms`), timeoutMs);

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      output = (output + chunk).slice(-MAX_OUTPUT);
      const match = output.match(PATH_LINE);
      if (match) finish(match[1], "printed an empty PATH");
    });
    child.on("error", (error) => finish(undefined, `couldn't start (${error.message})`));
    child.on("close", () => finish(undefined, "exited without printing a PATH"));
  });
}
