import { useEffect, useRef } from "react";

// What each open editor has that isn't on disk yet. The main process reads it
// before closing a window or quitting (main/unsavedGuard.ts).

export interface UnsavedEntry {
  name: string;
  /** Resolves to true once it is on disk. Null when it can't be saved without the user deciding something. */
  save: (() => Promise<boolean>) | null;
  /** The editor saves this on its own, so it is written without asking. */
  auto?: boolean;
}

export interface UnsavedItem {
  name: string;
  canSave: boolean;
}

type Source = () => UnsavedEntry[];

const sources = new Set<Source>();

export function registerUnsaved(source: Source): () => void {
  sources.add(source);
  return () => sources.delete(source);
}

const entries = (): UnsavedEntry[] => [...sources].flatMap((source) => source());

async function trySave(entry: UnsavedEntry): Promise<boolean> {
  if (!entry.save) return false;
  try {
    return await entry.save();
  } catch {
    return false;
  }
}

/** Writes what saves itself and lists what is left. */
export async function checkUnsaved(): Promise<UnsavedItem[]> {
  const left: UnsavedItem[] = [];
  for (const entry of entries()) {
    if (entry.auto && (await trySave(entry))) continue;
    left.push({ name: entry.name, canSave: entry.save !== null });
  }
  return left;
}

/** Saves everything; returns the names that couldn't be saved. */
export async function saveAllUnsaved(): Promise<string[]> {
  const failed: string[] = [];
  for (const entry of entries()) {
    if (!(await trySave(entry))) failed.push(entry.name);
  }
  return failed;
}

declare global {
  interface Window {
    __yggUnsaved?: { check: typeof checkUnsaved; saveAll: typeof saveAllUnsaved };
  }
}

if (typeof window !== "undefined") window.__yggUnsaved = { check: checkUnsaved, saveAll: saveAllUnsaved };

/** Registers a component's unsaved work while it is mounted. `source` may close over the current render. */
export function useUnsaved(source: Source): void {
  const latest = useRef(source);
  latest.current = source;
  useEffect(() => registerUnsaved(() => latest.current()), []);
}
