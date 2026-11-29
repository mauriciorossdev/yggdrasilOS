// What the "new version" notice does once a release is found (updateCheck.ts).
// No Electron imports: the updater is injected, so it's unit-testable.

import type { AvailableUpdate } from "./updateCheckCore.js";

/**
 * manual      this system can't update itself: the button opens the release page
 * offer       can be downloaded from inside the app
 * downloading download in progress
 * ready       downloaded; installs on quit, or now with "Restart"
 * failed      download or check failed: the button opens the release page
 */
export type UpdatePhase = "manual" | "offer" | "downloading" | "ready" | "failed";

export interface UpdateState extends AvailableUpdate {
  phase: UpdatePhase;
  percent?: number;
}

/** The part of electron-updater's autoUpdater this uses. */
export interface Updater {
  checkForUpdates(): Promise<unknown>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void;
  on(event: "download-progress", listener: (progress: { percent: number }) => void): unknown;
}

/**
 * True where electron-updater can replace this build without a code signature:
 * the Windows installer and the Linux AppImage. macOS refuses to apply updates
 * to an unsigned app, and a .deb would need the user's password.
 */
export function canSelfUpdate(env: { isPackaged: boolean; platform: string; appImage?: string }): boolean {
  if (!env.isPackaged) return false;
  if (env.platform === "win32") return true;
  return env.platform === "linux" && Boolean(env.appImage);
}

export function createUpdateFlow(options: {
  /** Null where the app can't update itself. Nothing is downloaded until download() is called. */
  updater: Updater | null;
  onChange: (state: UpdateState | null) => void;
  onError?: (error: unknown) => void;
  /** Starts the app's normal quit, which ends in installOnQuit(). */
  quit: () => void;
}) {
  const { updater, onChange } = options;
  let state: UpdateState | null = null;
  let dismissed = false;
  let restartRequested = false;

  const visible = (): UpdateState | null => (dismissed ? null : state);
  const publish = (): void => onChange(visible());
  const set = (next: UpdateState): void => {
    state = next;
    publish();
  };

  updater?.on("download-progress", ({ percent }) => {
    if (state?.phase !== "downloading") return;
    const rounded = Math.floor(percent);
    if (rounded !== state.percent) set({ ...state, percent: rounded });
  });

  return {
    current: visible,

    found(update: AvailableUpdate): void {
      if (state && (state.version === update.version || state.phase === "downloading")) return;
      dismissed = false;
      set({ ...update, phase: updater ? "offer" : "manual" });
    },

    /** "Later": hidden until the app restarts, a newer version appears or a download finishes. */
    dismiss(): void {
      dismissed = true;
      publish();
    },

    async download(): Promise<void> {
      if (!updater || state?.phase !== "offer") return;
      set({ ...state, phase: "downloading", percent: 0 });
      try {
        // electron-updater only downloads what its own check found.
        await updater.checkForUpdates();
        await updater.downloadUpdate();
        dismissed = false;
        set({ version: state.version, url: state.url, phase: "ready" });
      } catch (error) {
        options.onError?.(error);
        dismissed = false;
        set({ version: state.version, url: state.url, phase: "failed" });
      }
    },

    /** "Restart now". Quits first: the installer must not start while terminals are still closing. */
    install(): void {
      if (state?.phase !== "ready") return;
      restartRequested = true;
      options.quit();
    },

    /** The quit that "Restart now" started was cancelled. */
    cancelRestart(): void {
      restartRequested = false;
    },

    /**
     * Called once the app has finished its shutdown work. True when "Restart now"
     * asked for the install and the updater took over quitting.
     */
    installOnQuit(): boolean {
      if (!restartRequested) return false;
      restartRequested = false;
      updater?.quitAndInstall(true, true);
      return true;
    },
  };
}
