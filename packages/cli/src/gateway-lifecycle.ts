/** Set by whoever spawns the gateway holding its stdin open (the desktop app): end of stdin means they are gone. */
export const EXIT_ON_STDIN_CLOSE = "YGGDRASIL_EXIT_ON_STDIN_CLOSE";

const SHUTDOWN_TIMEOUT_MS = 5000;

/**
 * Stops the gateway on SIGINT/SIGTERM and, when asked to, when its parent dies. A parent that crashes or is
 * force-quit sends no signal, but the OS still closes its end of the pipe. The time limit keeps a `stop` that
 * hangs from leaving the process behind.
 */
export function exitOnShutdown(
  stop: () => Promise<void>,
  proc: NodeJS.Process = process,
  timeoutMs = SHUTDOWN_TIMEOUT_MS,
): void {
  let stopping = false;
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    setTimeout(() => proc.exit(1), timeoutMs);
    stop().then(
      () => proc.exit(0),
      (err) => {
        console.error("Gateway shutdown failed:", err);
        proc.exit(1);
      },
    );
  };

  proc.on("SIGINT", shutdown);
  proc.on("SIGTERM", shutdown);

  if (proc.env[EXIT_ON_STDIN_CLOSE] !== "1") return;
  // Not inherited by what the gateway runs: their stdin says nothing about the app.
  delete proc.env[EXIT_ON_STDIN_CLOSE];
  // The parent was also reading our output; logging into the closed pipe must not crash the shutdown.
  proc.stdout.on("error", () => {});
  proc.stderr.on("error", () => {});
  proc.stdin.once("end", shutdown);
  proc.stdin.once("error", shutdown);
  proc.stdin.resume();
}
