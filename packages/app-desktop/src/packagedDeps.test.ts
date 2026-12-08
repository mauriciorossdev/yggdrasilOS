import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Everything in `dependencies` is copied into the installer. Vite compiles what
// the renderer imports into dist/renderer, so a library used only there must be a
// devDependency, or it ships twice (thousands of files the installer writes).
const root = join(__dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies: Record<string, string> };

function imports(dir: string): Set<string> {
  const found = new Set<string>();
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) continue;
    const text = readFileSync(join(entry.parentPath, entry.name), "utf8");
    for (const [, spec] of text.matchAll(/(?:from\s+|import\s+|import\(|require(?:\.resolve)?\()\s*["']([^"'./][^"']*)["']/g)) {
      const parts = spec!.split("/");
      found.add(spec!.startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0]!);
    }
  }
  return found;
}

describe("packaged dependencies", () => {
  it("leaves out libraries only the renderer imports", () => {
    const node = new Set([...imports(join(root, "src/main")), ...imports(join(root, "src/preload"))]);
    const rendererOnly = [...imports(join(root, "src/renderer"))].filter((name) => !node.has(name) && name in pkg.dependencies);
    expect(rendererOnly).toEqual([]);
  });
});
