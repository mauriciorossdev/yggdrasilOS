import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ToolRiskLevel } from "./types.js";

/**
 * Reading inside the project is free; anywhere else is "moderate". Symlinks are followed first; a
 * file that doesn't exist is judged by its closest existing folder.
 *
 * `base` is what the tool resolves relative paths against; `root` is the project. The tool must read
 * `resolve(base, path)`: handing the raw string to the OS would follow a link before applying "..".
 */
export function pathRisk(path: string, base: string, root: string): ToolRiskLevel {
  try {
    const inside = relative(realpathSync(root), realPathOfClosest(resolve(base, path)));
    const outside = inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside);
    return outside ? "moderate" : "safe";
  } catch {
    return "moderate";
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
