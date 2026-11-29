// On Windows a node's system instructions don't travel on the command line: they go into a file and the CLI gets its
// path. There a CLI installed as `.cmd` runs through cmd.exe, which cuts the command at the first line break, has a
// limit of about 8,000 characters and doesn't understand the way quotes are escaped, so text with `"` and `&` could
// run commands. Roles from the component catalogue are third-party text.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FLAG = "--append-system-prompt";
/** How each CLI that takes system instructions reads them from a file. */
const FILE_FLAG: Record<string, string> = {
  claude: `${FLAG}-file`,
  // omp reads the file when the value is a path.
  omp: FLAG,
};

/** Other systems start the CLI without a shell, so their arguments arrive as they are. */
export function promptToFile(command: string | undefined, args: string[], dir: string, platform = process.platform): string[] {
  if (platform !== "win32") return args;
  const name = command?.split(/[\\/]/).pop()?.toLowerCase().replace(/\.(exe|cmd|bat)$/, "") ?? "";
  const fileFlag = FILE_FLAG[name];
  const at = args.indexOf(FLAG);
  const text = args[at + 1];
  if (!fileFlag || at === -1 || text === undefined) return args;

  const file = join(dir, `${createHash("sha256").update(text).digest("hex").slice(0, 16)}.md`);
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text, { encoding: "utf8", mode: 0o600 });
  }
  return [...args.slice(0, at), fileFlag, file, ...args.slice(at + 2)];
}
