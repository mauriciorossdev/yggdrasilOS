// Keeps credentials away from the model and from leaving the computer. Tool output is masked before the model, the
// history or any screen sees it; a call that carries a secret out asks first; existing .env files are never changed.
// What it can't do is listed in notes/features/guardrail-secretos.md.

import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isEnvFile } from "@yggdrasil/tools-sdk";

export type SecretGuard = {
  /** The text with every secret replaced by `[hidden: NAME]`. */
  redact(text: string): string;
  /** Names of the secrets found in a call's arguments. */
  find(args: Record<string, unknown>): string[];
  redactArgs(args: Record<string, unknown>): Record<string, unknown>;
  /** Why this call must not run at all, or null. */
  refuse(tool: string, readOnly: boolean, args: Record<string, unknown>, workspaceRoot?: string): string | null;
};

const SECRET_WORDS = new Set(["KEY", "APIKEY", "TOKEN", "SECRET", "PASSWORD", "PASSWD", "PASS", "CREDENTIAL", "CREDENTIALS", "AUTH", "PAT", "DSN"]);
const NOT_A_VALUE = /_(SOCK|PATH|FILE|DIR)$/i;

const isSecretName = (name: string): boolean =>
  !NOT_A_VALUE.test(name) && name.split("_").some((word) => SECRET_WORDS.has(word.toUpperCase()));

/** Short values, numbers and switches are settings, and hiding them would blank ordinary text. */
const isSecretValue = (value: string): boolean => value.length >= 8 && !/^(\d+|true|false)$/i.test(value);

// Where a name or token may start. Tool output is usually JSON, where a line break is the two characters \n: without
// the second half, that "n" would look like part of the word.
const START = String.raw`(?:(?<![A-Za-z0-9_])|(?<=\\[nrt]))`;
const format = (body: string): RegExp => new RegExp(START + body, "g");

const FORMATS: Array<[string, RegExp]> = [
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g],
  ["Anthropic key", format("sk-ant-[A-Za-z0-9_-]{16,}")],
  ["API key", format("sk-(?!ant-)(?:proj-)?[A-Za-z0-9_-]{20,}")],
  ["GitHub token", format("(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})")],
  ["AWS key", format("AKIA[0-9A-Z]{16}")],
  ["Slack token", format("xox[abp]-[A-Za-z0-9-]{10,}")],
  ["npm token", format("npm_[A-Za-z0-9]{36}")],
];

// `NAME=value` as env files write it: no spaces, so source code like `API_KEY = load()` is left alone.
const ASSIGNMENT = new RegExp(START + String.raw`([A-Z][A-Z0-9_]*)=(\\?["'])?([^\s"'\\]{8,})`, "g");
/** `$OTHER`, `load()` and an earlier mark are references to a value, not the value. */
const isReference = (value: string): boolean => /^(\$[A-Za-z_{(]|\[hidden|<|[A-Za-z_][\w.]*\()/.test(value);
/** What example files and READMEs put where a value goes. Hiding it would stop the model from editing them. */
const isPlaceholder = (value: string): boolean => /your|example|change[-_]?me|placeholder|replace|xxx|\.\.\.|^(.)\1+$/i.test(value);
const URL_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^\s:/@"'\\]+:)([^\s@/"'\\[\]]{6,})(?=@)/gi;

/** Values seen in tool output, remembered while the process runs. */
const learned = new Map<string, string>();
/** Names used in a placeholder, so one written back can be told from text that only looks like it. */
const issued = new Set<string>();

const mask = (name: string): string => {
  const clean = name.replace(/[^A-Za-z0-9_. -]/g, "");
  issued.add(clean);
  return `[hidden: ${clean}]`;
};

/** How a value can show up: as is, inside JSON, in base64 or in an address. */
const forms = (value: string): string[] => [
  value,
  JSON.stringify(value).slice(1, -1),
  Buffer.from(value).toString("base64").replace(/=+$/, ""),
  encodeURIComponent(value),
];

function configuredSecrets(config: unknown, out: Map<string, string>, path = "", depth = 0): void {
  if (depth > 6 || !config || typeof config !== "object") return;
  for (const [key, value] of Object.entries(config as Record<string, unknown>)) {
    if (typeof value === "string") {
      if (/^(key|apiKey|.*token|.*secret|password)$/i.test(key) && isSecretValue(value)) out.set(value, `${path}${key}`);
    } else configuredSecrets(value, out, `${path}${key}.`, depth + 1);
  }
}

const WRITES = /write|edit|patch|append|create|save|move|rename|delete|remove|copy/i;
/** These take a whole folder with them, env files included. */
const TAKES_FOLDERS = /move|rename|delete|remove/i;
const PATH_ARGS = ["path", "from", "to", "target", "file", "filePath", "destination", "source"];

const isEnvTarget = (full: string): boolean => isEnvFile(full) || isEnvFile(realpathSync(full)); // a link counts

/** Whether a folder holds an env file, a few levels down. Installed packages and git's own files are not the user's. */
function holdsEnvFile(folder: string, depth = 4): boolean {
  try {
    return readdirSync(folder, { withFileTypes: true }).some((entry) =>
      entry.isDirectory()
        ? depth > 0 && entry.name !== "node_modules" && entry.name !== ".git" && holdsEnvFile(join(folder, entry.name), depth - 1)
        : isEnvFile(entry.name),
    );
  } catch {
    return false;
  }
}

type Target = { path: string; folder: boolean };

/** An env file that already exists, named directly or (with `folder`) inside something that goes away. */
function touchesEnvFile({ path, folder }: Target, bases: string[]): boolean {
  return bases.some((base) => {
    // `.env*` and the like: whatever env files sit where the pattern points.
    if (path.includes("*") && basename(path).startsWith(".env")) return holdsEnvFile(resolve(base, dirname(path)), 0);
    const full = resolve(base, path);
    if (!existsSync(full)) return false;
    if (statSync(full).isDirectory()) return folder && holdsEnvFile(full);
    return isEnvTarget(full);
  });
}

/** The obvious ways a shell command changes a file. A help, not a guarantee. */
function shellTargets(command: string): Target[] {
  const targets: Target[] = [];
  const add = (paths: string[], folder = false) => targets.push(...paths.map((path) => ({ path, folder })));
  const unquote = (word: string) => word.replace(/^["']|["']$/g, "");
  for (const match of command.matchAll(/>{1,2}\|?\s*("[^"]*"|'[^']*'|[^\s;|&<>]+)/g)) add([unquote(match[1]!)]);
  for (const segment of command.split(/[;|&\n]+/)) {
    const [program = "", ...rest] = (segment.match(/"[^"]*"|'[^']*'|[^\s"']+/g) ?? []).map(unquote);
    const operands = rest.filter((w) => !w.startsWith("-") && !/^\/[a-z]$/i.test(w));
    if (/^(rm|del|erase|rmdir)$/i.test(program)) add(operands, true);
    else if (/^(mv|move|ren)$/i.test(program)) {
      add(operands.slice(0, -1), true);
      add(operands.slice(-1));
    } else if (/^(tee|truncate|shred)$/i.test(program)) add(operands);
    else if (/^(cp|copy|ln|install)$/i.test(program)) add(operands.slice(-1));
    else if (program === "sed" && rest.some((w) => /^(-[a-zA-Z]*i|--in-place)/.test(w))) add(operands);
    else if (program === "git") {
      const [action, ...files] = operands;
      if (/^(checkout|restore|rm|mv)$/.test(action ?? "")) add(files);
      // `git clean -x` removes ignored files, which is what env files usually are.
      if (action === "clean" && rest.some((w) => /^-[a-zA-Z]*[xX]/.test(w))) add(["."], true);
    }
  }
  return targets;
}

export function createSecretGuard(options: { env?: NodeJS.ProcessEnv; config?: unknown } = {}): SecretGuard {
  const known = new Map<string, string>();
  for (const [name, value] of Object.entries(options.env ?? process.env)) {
    if (value && isSecretName(name) && isSecretValue(value)) known.set(value, name);
  }
  configuredSecrets(options.config, known);

  /** Longest first, so a value that contains another is hidden whole. */
  const all = (): Array<[string, string]> =>
    [...known, ...learned].flatMap(([value, name]) => forms(value).map((form): [string, string] => [form, name]))
      .filter(([form]) => form.length >= 8)
      .sort((a, b) => b[0].length - a[0].length);

  const learn = (value: string, name: string): string => {
    if (!known.has(value) && learned.size < 500) learned.set(value, name);
    return mask(name);
  };

  const redact = (text: string): string => {
    let out = text;
    for (const [form, name] of all()) if (out.includes(form)) out = out.split(form).join(mask(name));
    out = out.replace(ASSIGNMENT, (whole, name: string, quote: string | undefined, value: string) =>
      isSecretName(name) && isSecretValue(value) && !isReference(value) && !isPlaceholder(value) ? `${name}=${quote ?? ""}${learn(value, name)}` : whole,
    );
    out = out.replace(URL_PASSWORD, (_whole, start: string, value: string) => `${start}${learn(value, "URL password")}`);
    for (const [name, format] of FORMATS) out = out.replace(format, (value) => learn(value, name));
    return out;
  };

  const find = (args: Record<string, unknown>): string[] => {
    const text = JSON.stringify(args);
    const names = new Set<string>();
    for (const [form, name] of all()) if (text.includes(form)) names.add(name);
    for (const [name, format] of FORMATS) if (text.search(format) >= 0) names.add(name);
    return [...names];
  };

  return {
    redact,
    find,
    redactArgs: (args) => {
      try {
        return JSON.parse(redact(JSON.stringify(args))) as Record<string, unknown>;
      } catch {
        return { hidden: "arguments contain a secret" };
      }
    },
    refuse(tool, readOnly, args, workspaceRoot) {
      if (readOnly) return null;
      const text = JSON.stringify(args);
      if ([...issued].some((name) => text.includes(`[hidden: ${name}]`))) {
        return "this contains a [hidden: …] mark standing in for a secret, and writing it would destroy the real value. Ask the user to make this change themselves.";
      }
      const bases = [workspaceRoot ?? process.cwd(), process.cwd()];
      if (typeof args.cwd === "string") bases.unshift(resolve(bases[0]!, args.cwd));
      const named: Target[] =
        typeof args.command === "string"
          ? shellTargets(args.command)
          : WRITES.test(tool)
            ? PATH_ARGS.flatMap((key) => {
                const path = args[key];
                if (typeof path !== "string") return [];
                // The destination of a move is not taken away.
                return [{ path, folder: TAKES_FOLDERS.test(tool) && key !== "to" && key !== "destination" }];
              })
            : [];
      return named.some((target) => touchesEnvFile(target, bases))
        ? "an existing .env file is never changed by the assistant. Tell the user which line to add or change, so they can do it."
        : null;
    },
  };
}
