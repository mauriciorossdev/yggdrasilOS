import chokidar, { type FSWatcher } from "chokidar";
import { watch as nativeWatch, type FSWatcher as NativeFSWatcher, type Stats } from "node:fs";
import { stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { changeScope, loadIgnoreMatcher } from "./fs-ignore.js";
import type { GatewayContext } from "./methods.js";

const DEBOUNCE_MS = 300;

/**
 * Pushes an "fs.changed" event to every connected client (server.ts wires it
 * into the same per-connection broadcast as chat.delta/tool.approval.*)
 * whenever a file/directory is added or removed under `root` — this is what
 * lets FileTree.tsx (project files + Documents, same component) pick up
 * files an agent/import/external editor added without the user having to
 * collapse/expand the folder to force a manual refetch.
 *
 * Also emits a broader "fs.contentChanged" (via the same shared `events`
 * bus; server.ts forwards it to WS clients too, for DocumentsView.tsx's
 * live reload) covering add/change/unlink alike, content edits included —
 * "fs.changed" deliberately stays structural-only (add/remove) since that's
 * all a directory listing cares about, but a plugin like context-memory-db
 * needs to know about a plain content edit too (the common "on save" case)
 * to auto-reindex, and doing that off THIS single watcher instead of
 * running a second recursive one avoids doubling the native fs.watch()
 * handle count against the same tree — a real project can already burn
 * through the OS's per-process fd limit with just one recursive watcher
 * (EMFILE) when chokidar falls back to per-directory fs.watch() instead of
 * a native backend; a second independent one only makes that worse.
 *
 * Uses the same .gitignore-based matcher as fs.list (see changeScope): a build
 * writing into node_modules/dist stays silent, while an ignored file next to
 * visible ones only refreshes listings.
 */
export async function startFsWatcher(root: string, events: GatewayContext["events"]): Promise<() => Promise<void>> {
  const ig = await loadIgnoreMatcher(root);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingStructuralPaths = new Set<string>();
  let pendingContentPaths = new Set<string>();
  const flush = () => {
    timer = null;
    if (pendingStructuralPaths.size > 0) {
      const paths = [...pendingStructuralPaths];
      pendingStructuralPaths = new Set();
      void events.emit("fs.changed", { paths });
    }
    if (pendingContentPaths.size > 0) {
      const paths = [...pendingContentPaths];
      pendingContentPaths = new Set();
      void events.emit("fs.contentChanged", { paths });
    }
  };
  const schedule = (structural: boolean, content: boolean, path: string) => {
    const rel = relative(root, path).split(sep).join("/");
    const scope = changeScope(ig, rel);
    const indexable = content && scope === "all";
    if (scope === "none" || (!structural && !indexable)) return;
    if (structural) pendingStructuralPaths.add(rel);
    if (indexable) pendingContentPaths.add(rel);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, DEBOUNCE_MS);
  };

  // macOS and Windows: one native recursive fs.watch() handle (FSEvents /
  // ReadDirectoryChangesW) for the whole tree. chokidar 5 has no native
  // backend and opens one fd PER FILE and per directory — a real project
  // (30k+ non-ignored files, e.g. a folder holding several monorepo
  // checkouts) blows through the process fd limit (EMFILE) even with
  // node_modules/dist ignored. On Windows that crawl also starved the libuv
  // threadpool for 20-40s, so RPCs that read files (config.get) timed out.
  if (process.platform === "darwin" || process.platform === "win32") {
    const known = new Set<string>();
    const native: NativeFSWatcher = nativeWatch(root, { recursive: true }, (eventType, filename) => {
      if (!filename) return;
      const rel = filename.toString().split(sep).join("/");
      if (changeScope(ig, rel) === "none") return;
      const abs = join(root, rel);
      void stat(abs).then(
        (st) => {
          if (st.isDirectory()) {
            if (eventType === "rename") schedule(true, false, abs);
            return;
          }
          const isNew = !known.has(rel);
          known.add(rel);
          schedule(eventType === "rename" && isNew, true, abs);
        },
        () => {
          // Gone: unlink (or unlinkDir — content channel is harmless for a dir).
          known.delete(rel);
          schedule(true, true, abs);
        },
      );
    });
    native.on("error", (err) => {
      console.warn("[fs-watch] watcher error (ignored, watching continues):", err);
    });
    return async () => {
      if (timer) clearTimeout(timer);
      native.close();
    };
  }

  const watcher: FSWatcher = chokidar.watch(root, {
    ignoreInitial: true,
    ignored: (path: string, stats?: Stats) => {
      const rel = relative(root, path).split(sep).join("/");
      if (rel === "") return false;
      const scope = changeScope(ig, rel);
      // Ignored folders are never walked; ignored files are only listed.
      return scope === "none" || (scope === "listing" && stats?.isDirectory() === true);
    },
  });

  // add/unlink matter to both channels — a new/deleted file changes what a
  // directory listing shows (structural) *and* needs indexing/de-indexing
  // (content). addDir/unlinkDir are structural-only (a directory isn't
  // indexable content); change is content-only (editing a file's content
  // doesn't add/remove anything from a listing).
  watcher.on("add", (path) => schedule(true, true, path));
  watcher.on("unlink", (path) => schedule(true, true, path));
  watcher.on("addDir", (path) => schedule(true, false, path));
  watcher.on("unlinkDir", (path) => schedule(true, false, path));
  watcher.on("change", (path) => schedule(false, true, path));
  // A single unwatchable path (e.g. the "Default Workspace" project's root
  // IS the Electron userData dir, which contains a SingletonSocket —
  // fs.watch() can't watch a Unix socket, and chokidar's default "no
  // listener" behavior on 'error' throws, taking the whole gateway process
  // down with it) must not crash the rest of the watcher.
  watcher.on("error", (err) => {
    console.warn("[fs-watch] watcher error (ignored, watching continues):", err);
  });

  return async () => {
    if (timer) clearTimeout(timer);
    await watcher.close();
  };
}
