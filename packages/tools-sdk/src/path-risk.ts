import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isSensitivePath } from "./sensitive-path.js";
import type { ToolRiskLevel } from "./types.js";

/**
 * Reading inside the project is free; anywhere else is "moderate". Symlinks are followed first; a
 * file that doesn't exist is judged by its closest existing folder. A file that holds credentials is
 * "destructive", so it asks in Manual and Auto even inside the project.
 *
 * `base` is what the tool resolves relative paths against; `root` is the project. The tool must read
 * `resolve(base, path)`: handing the raw string to the OS would follow a link before applying "..".
 */
export function pathRisk(path: string, base: string, root: string): ToolRiskLevel {
  try {
    const asked = resolve(base, path);
    const real = realPathOfClosest(asked);
    // Both: the name asked for, and where a link really leads.
    if (isSensitivePath(asked) || isSensitivePath(real)) return "destructive";
    return isWithin(real, root) ? "safe" : "moderate";
  } catch {
    return "moderate";
  }
}

function isWithin(real: string, root: string): boolean {
  const inside = relative(realpathSync(root), real);
  return !(inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside));
}

/** Whether `resolve(base, path)` really sits in the project, links followed. */
export function isInsideProject(path: string, base: string, root: string): boolean {
  try {
    return isWithin(realPathOfClosest(resolve(base, path)), root);
  } catch {
    return false;
  }
}

function realPathOfClosest(target: string): string {
  try {
    return realpathSync(target);
  } catch (err) {
    const parent = dirname(target);
    if ((err as NodeJS.ErrnoException).code !== "ENOENT" || parent === target) throw err;
    return join(realPathOfClosest(parent), basename(target));
  }
}
