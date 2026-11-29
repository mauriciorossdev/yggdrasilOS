// Asks about unsaved work before a window closes or the app quits. The windows
// and dialogs are injected (index.ts), so the decisions are unit-testable.

import type { UnsavedItem } from "../renderer/src/unsaved/registry.js";

export type UnsavedChoice = "save" | "discard" | "cancel";

export interface UnsavedGuardDeps<W> {
  /** Writes autosaved work and returns what is still unsaved. */
  check(window: W): Promise<UnsavedItem[]>;
  /** Returns the names that couldn't be saved. */
  saveAll(window: W): Promise<string[]>;
  ask(window: W, items: UnsavedItem[]): Promise<UnsavedChoice>;
  reportFailed(window: W, names: string[]): Promise<void>;
  checkTimeoutMs?: number;
  saveTimeoutMs?: number;
}

function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

export function createUnsavedGuard<W>(deps: UnsavedGuardDeps<W>) {
  /** True when this window may close. */
  async function mayClose(window: W): Promise<boolean> {
    // A window that crashed or doesn't answer must not trap the user.
    const items = await within(deps.check(window), deps.checkTimeoutMs ?? 5000, []);
    if (items.length === 0) return true;
    const choice = await deps.ask(window, items);
    if (choice !== "save") return choice === "discard";
    const failed = await within(
      deps.saveAll(window),
      deps.saveTimeoutMs ?? 30_000,
      items.map((item) => item.name),
    );
    if (failed.length === 0) return true;
    await deps.reportFailed(window, failed);
    return false;
  }

  return {
    mayClose,
    /** One window after another; the first "Cancel" stops. */
    async mayCloseAll(windows: W[]): Promise<boolean> {
      for (const window of windows) {
        if (!(await mayClose(window))) return false;
      }
      return true;
    },
  };
}
