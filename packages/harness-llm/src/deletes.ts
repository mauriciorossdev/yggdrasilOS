import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";

/** Tools named after a removal: `delete_document`, `memory_remove`, an MCP server's `trash-file` or `deleteFile`. */
const DELETE_TOOL = /(^|_)(delete|remove|trash|unlink|rmdir)(_|$)/i;

// Matched anywhere in the command, not only where a command starts: `sudo rm`, `xargs rm` and
// `sh -c "rm x"` must ask, and asking about `echo rm` costs one question.
const DELETE_COMMANDS = [
  /(?<![\w.-])(rm|rmdir|unlink|shred|srm|trash|del|erase|rd|ri|remove-item|truncate|mkfs(\.\w+)?|clear-content|set-content|out-file)(?![\w.-])/i,
  // `tee` replaces its files unless told to append.
  /(?<![\w.-])tee(?![\w.-])(?![^;&|\n]*\s(-a|--append)(?![\w-]))/,
  /(?<![\w-])-delete(?![\w-])/,
  /--delete(-\w+)?(?![\w-])/,
  /\bgit\b[^;&|\n]*\s(clean|restore|reset\s+--hard|checkout\s+(--\s|\.))/,
  /\bdd\b[^;&|\n]*\bof=/,
  /\b(rmtree|rmSync|rmdirSync|unlinkSync|os\.remove)\b|\.(rm|unlink)\(/,
];

/** `> file` empties what was there; `>>`, `2>&1`, `=>` and `/dev/null` don't. */
const TRUNCATING_REDIRECT = /(?<![>=<-])>(?![>&=(])\|?\s*("[^"]*"|'[^']*'|[^\s;&|<>()]+)/g;

function expandHome(path: string): string {
  return path === "~" || path.startsWith("~/") ? homedir() + path.slice(1) : path;
}

function overwrites(path: string, base: string): boolean {
  return existsSync(resolve(base, expandHome(path)));
}

function commandDeletes(command: string, cwd: string): boolean {
  if (DELETE_COMMANDS.some((pattern) => pattern.test(command))) return true;
  for (const match of command.matchAll(TRUNCATING_REDIRECT)) {
    const target = match[1]!.replace(/^["']|["']$/g, "");
    if (target === "/dev/null" || target.toLowerCase() === "nul") continue;
    // A variable or substitution can name any file.
    if (/[$`%]/.test(target) || overwrites(target, cwd)) return true;
  }
  return false;
}

/**
 * Whether a tool call would delete a file, or replace what one holds. Best effort: a script or
 * program the command runs can delete without it showing in the text.
 */
export function deletesFiles(name: string, args: Record<string, unknown>, workspaceRoot?: string): boolean {
  // MCP servers spell names with `-`, `.` or camelCase as often as with `_`.
  if (DELETE_TOOL.test(name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[-.]/g, "_"))) return true;
  if (name === "run_command") {
    const cwd = typeof args.cwd === "string" && args.cwd ? args.cwd : process.cwd();
    return commandDeletes(String(args.command ?? ""), cwd);
  }
  if (name === "write_file" || name === "fs_write_file") {
    const path = typeof args.path === "string" ? args.path : "";
    // The two tools resolve a relative path differently: the process folder, or the project's.
    return !!path && (overwrites(path, process.cwd()) || (!!workspaceRoot && overwrites(path, workspaceRoot)));
  }
  return false;
}
