// Values for the `${VARIABLE}` references of a project's MCP servers. The user may keep a value in the app (encrypted
// with the system keychain, outside the project) or define it themselves; a saved value wins over theirs.

import { CatalogError } from "./errors.js";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";

export type Cipher = {
  /** False where there is no real keychain: nothing is stored then. */
  available: () => boolean;
  encrypt: (value: string) => string;
  decrypt: (data: string) => string;
};

export type CatalogVariable = {
  name: string;
  saved: boolean;
  inEnvironment: boolean;
  /** Whether `.mcp.json` still refers to it. */
  used: boolean;
  /** False for names that change how the pane itself works; those are only defined by the user. */
  storable: boolean;
};

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
// A third-party component names its own variables: it must not get the user to set these through the app.
const RESERVED_RE = /^(PATH|HOME|SHELL|USER|TMPDIR|IFS|ENV|BASH_ENV|ZDOTDIR|COMSPEC|PATHEXT|SYSTEMROOT|APPDATA|USERPROFILE|(NODE|LD|DYLD|ANTHROPIC|CLAUDE|YGG|YGGDRASIL|PANE_CONTROL|ELECTRON|GIT|NPM_CONFIG)_.*|(HTTP|HTTPS|ALL|NO)_PROXY)$/i;

export const isStorableName = (name: string): boolean => NAME_RE.test(name) && !RESERVED_RE.test(name);

/** Names referred to as `${NAME}` without a default. */
export function referencedVariables(text: string): string[] {
  return [...new Set([...text.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]!))];
}

export function createVariableStore(opts: { file: string; cipher: Cipher; env?: NodeJS.ProcessEnv }) {
  type Stored = Record<string, Record<string, string>>;
  const env = opts.env ?? process.env;
  const key = (projectPath: string): string => createHash("sha256").update(projectPath).digest("hex").slice(0, 24);

  // Synchronous on purpose: panes are created synchronously.
  const read = (): Stored => {
    try {
      return JSON.parse(readFileSync(opts.file, "utf8")) as Stored;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw err;
    }
  };
  const write = (stored: Stored): void => {
    mkdirSync(dirname(opts.file), { recursive: true });
    writeFileSync(`${opts.file}.tmp`, `${JSON.stringify(stored, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    renameSync(`${opts.file}.tmp`, opts.file);
  };

  return {
    list(projectPath: string): CatalogVariable[] {
      let config = "";
      try {
        config = readFileSync(join(projectPath, ".mcp.json"), "utf8");
      } catch {
        // no MCP servers in this project
      }
      const used = referencedVariables(config);
      const saved = Object.keys(read()[key(projectPath)] ?? {});
      return [...new Set([...used, ...saved])].sort().map((name) => ({
        name,
        saved: saved.includes(name),
        inEnvironment: env[name] !== undefined,
        used: used.includes(name),
        storable: isStorableName(name),
      }));
    },

    /** An empty value deletes the saved one. The value never goes back out except into the project's panes. */
    set(projectPath: string, name: string, value: string): void {
      const stored = read();
      const mine = { ...stored[key(projectPath)] };
      if (value === "") delete mine[name];
      else {
        if (!isStorableName(name)) throw new CatalogError("notStorable", `${name} can't be saved in the app; define it in your environment`, { name });
        if (!opts.cipher.available()) throw new CatalogError("noKeychain", "There is no system keychain here; define the variable in your environment");
        mine[name] = opts.cipher.encrypt(value);
      }
      if (Object.keys(mine).length > 0) stored[key(projectPath)] = mine;
      else delete stored[key(projectPath)];
      write(stored);
    },

    /** What a pane of this project gets on top of the user's environment. Never throws: a pane must still open. */
    envFor(projectPath: string): Record<string, string> {
      const out: Record<string, string> = {};
      try {
        for (const [name, data] of Object.entries(read()[key(projectPath)] ?? {})) {
          if (!isStorableName(name)) continue;
          try {
            out[name] = opts.cipher.decrypt(data);
          } catch {
            // encrypted under another keychain: the user's own variable, if any, applies
          }
        }
      } catch {
        // unreadable file
      }
      return out;
    },
  };
}
