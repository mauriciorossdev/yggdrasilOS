// GitHub's Device Flow wait (tool-github): the user types a code on github.com while we
// poll. It lives outside the settings section on purpose: leaving Connectors (or closing
// Settings) must not stop the wait, or the authorization is never picked up.

export type DeviceStart = { deviceCode: string; userCode: string; verificationUri: string; expiresIn: number; interval: number };
type PollResult = { status: "authorized"; login: string } | { status: "pending"; interval?: number } | { status: "error"; error: string };

export type DeviceFlowState =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "waiting"; userCode: string; verificationUri: string }
  | { phase: "connected" }
  | { phase: "failed"; error: string | null }; // null = the code expired

type Call = <T>(method: string, params?: Record<string, unknown>) => Promise<T>;

export function createGithubDeviceFlow(options: { sleep?: (ms: number) => Promise<void>; now?: () => number } = {}) {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  let state: DeviceFlowState = { phase: "idle" };
  // Each start (or cancel) retires the previous wait.
  let attempt = 0;
  const listeners = new Set<() => void>();
  const set = (next: DeviceFlowState): void => {
    state = next;
    for (const listener of listeners) listener();
  };

  return {
    get: (): DeviceFlowState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    cancel(): void {
      attempt++;
      set({ phase: "idle" });
    },
    async start(call: Call, openUrl: (url: string) => void): Promise<void> {
      if (state.phase === "starting" || state.phase === "waiting") return;
      const mine = ++attempt;
      set({ phase: "starting" });
      try {
        const d = await call<DeviceStart>("connectors.github.start");
        if (mine !== attempt) return;
        set({ phase: "waiting", userCode: d.userCode, verificationUri: d.verificationUri });
        openUrl(d.verificationUri);
        let interval = Math.max(d.interval, 5) * 1000;
        const deadline = now() + d.expiresIn * 1000;
        while (now() < deadline) {
          await sleep(interval);
          if (mine !== attempt) return;
          const res = await call<PollResult>("connectors.github.poll", { deviceCode: d.deviceCode });
          if (mine !== attempt) return;
          if (res.status === "authorized") return set({ phase: "connected" });
          if (res.status === "error") return set({ phase: "failed", error: res.error });
          if (res.interval) interval = res.interval * 1000;
        }
        set({ phase: "failed", error: null });
      } catch (err) {
        if (mine === attempt) set({ phase: "failed", error: err instanceof Error ? err.message : String(err) });
      }
    },
  };
}

/** One per window. */
export const githubDeviceFlow = createGithubDeviceFlow();
