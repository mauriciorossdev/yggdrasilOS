import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// A `call("chat.…")` that names no gateway method fails only when someone clicks it: the Stop button
// called `chat.stop` and did nothing.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [readFileSync(path, "utf8")] : [];
  });
const matches = (texts: string[], pattern: RegExp) => new Set(texts.flatMap((t) => [...t.matchAll(pattern)].map((m) => m[1]!)));

describe("gateway method names used by the apps", () => {
  const registered = matches(sources(join(root, "packages/gateway/src")), /\b(?:registerCoreMethod|register)\(\s*"(chat\.[a-zA-Z]+)"/g);

  it.each(["packages/app-desktop/src/renderer", "packages/ui-kit/src"])("every chat.* call in %s exists", (dir) => {
    const called = matches(sources(join(root, dir)), /\bcall(?:<[^()]*>)?\(\s*"(chat\.[a-zA-Z]+)"/g);
    expect([...called].filter((name) => !registered.has(name))).toEqual([]);
  });
});
