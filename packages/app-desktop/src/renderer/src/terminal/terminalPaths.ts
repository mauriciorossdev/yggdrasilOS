import { requestOpenDocument } from "../chat/documentsBridge.js";
import { requestTab } from "../chat/mainTabsBridge.js";
import { requestOpenInFiles } from "../files/filesBridge.js";
import { folderTabKey } from "../files/folderTabs.js";
import type { ResolvedTerminalPath } from "./pathLinkProvider.js";

// Path links resolve through main (stat only). Cached briefly so hovering
// over the same output doesn't stat the disk again and again; a path that
// didn't exist is retried soon, since an agent may be about to create it.
const pathCache = new Map<string, { at: number; result: Promise<ResolvedTerminalPath | null> }>();
const HIT_TTL_MS = 30_000;
const MISS_TTL_MS = 3_000;

export function resolveTerminalPathCached(path: string, cwd: string | null): Promise<ResolvedTerminalPath | null> {
  const key = `${cwd ?? ""}\0${path}`;
  const now = Date.now();
  const cached = pathCache.get(key);
  if (cached && now - cached.at < HIT_TTL_MS) return cached.result;
  const result = window.yggdrasil.ide.resolveTerminalPath(path, cwd).catch(() => null);
  pathCache.set(key, { at: now, result });
  void result.then((r) => {
    if (!r) pathCache.set(key, { at: now - HIT_TTL_MS + MISS_TTL_MS, result });
  });
  if (pathCache.size > 500) pathCache.delete(pathCache.keys().next().value!);
  return result;
}

/**
 * Where a clicked path goes: notes/ in Documents, the rest of the project in
 * Files (file tab, or a folder tab listing its contents), and anything
 * outside the project is shown selected in Finder/Explorer — never opened,
 * since terminal output is untrusted and opening could run a script or app.
 */
export function openTerminalPath(target: ResolvedTerminalPath, line: number | undefined): void {
  const rel = target.insideProject ? target.relativePath : undefined;
  if (rel === undefined) {
    void window.yggdrasil.ide.revealAbsolutePath(target.abs).then((r) => {
      if (!r.opened && r.error) window.alert(r.error);
    });
    return;
  }
  const key = target.kind === "directory" ? folderTabKey(rel) : rel;
  if (rel === "notes" || rel.startsWith("notes/")) {
    requestOpenDocument(key, line);
    requestTab("documents");
  } else {
    requestOpenInFiles(key, line);
    requestTab("files");
  }
}

// Same convention as a real terminal's drag-and-drop-a-file behavior
// (iTerm2, Terminal.app): wrap in single quotes so spaces/special
// characters in the path paste safely, escaping any embedded quote.
export function shellQuote(path: string): string {
  return `'${path.replace(/'/g, "'\\''")}'`;
}
