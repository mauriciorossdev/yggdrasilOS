// Google's consent wait (tool-google). Like githubDeviceFlow.ts it lives outside the
// settings section, so leaving Connectors doesn't lose the answer.

export type ConsentState =
  | { phase: "idle" }
  | { phase: "starting" }
  | { phase: "waiting" }
  | { phase: "connected" }
  | { phase: "failed"; error: string };

export interface ConsentBridge {
  googleRedirectUri(): Promise<string>;
  googleListen(state: string): Promise<void>;
  googleCancel(): Promise<void>;
  onGoogleCallback(handler: (callback: { state: string; code?: string; error?: string }) => void): () => void;
}

type Call = <T>(method: string, params?: Record<string, unknown>) => Promise<T>;

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function createGoogleConsentFlow() {
  let state: ConsentState = { phase: "idle" };
  let attempt = 0;
  let stopListening: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const set = (next: ConsentState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const retire = (): number => {
    stopListening?.();
    stopListening = null;
    return ++attempt;
  };

  return {
    get: (): ConsentState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async cancel(bridge: ConsentBridge): Promise<void> {
      retire();
      set({ phase: "idle" });
      await bridge.googleCancel();
    },
    /** Starting again while waiting is allowed: the user may have closed the browser tab. */
    async start(call: Call, bridge: ConsentBridge, openUrl: (url: string) => void): Promise<void> {
      if (state.phase === "starting") return;
      const mine = retire();
      set({ phase: "starting" });
      try {
        const redirectUri = await bridge.googleRedirectUri();
        const auth = await call<{ authUrl: string; state: string }>("connectors.google.authUrl", { redirectUri });
        stopListening = bridge.onGoogleCallback((callback) => {
          if (mine !== attempt || callback.state !== auth.state) return;
          stopListening?.();
          stopListening = null;
          if (!callback.code) return set({ phase: "failed", error: callback.error ?? "no code" });
          void call("connectors.google.completeAuth", { code: callback.code, state: callback.state }).then(
            () => mine === attempt && set({ phase: "connected" }),
            (err) => mine === attempt && set({ phase: "failed", error: message(err) }),
          );
        });
        await bridge.googleListen(auth.state);
        if (mine !== attempt) return;
        set({ phase: "waiting" });
        openUrl(auth.authUrl);
      } catch (err) {
        if (mine === attempt) set({ phase: "failed", error: message(err) });
      }
    },
  };
}

/** One per window. */
export const googleConsentFlow = createGoogleConsentFlow();
