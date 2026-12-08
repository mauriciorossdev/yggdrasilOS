#!/usr/bin/env node
// Builds the one npm package people install, `yggdrasil-os`: the CLI and TUI with the plugins they need, as bundled
// dependencies. The code is not merged into one file, because several packages read files next to their own.
// Design: notes/features/tui-instalable.md
//
//   pnpm build && node scripts/pack-cli.mjs [output folder]     (default: dist-cli/)
import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const out = resolve(process.argv[2] ?? join(root, "dist-cli"));

/** The CLI, plus what it needs to answer and act. Their internal dependencies are added below. */
const ROOTS = [
  "cli",
  "harness-llm", "provider-anthropic", "provider-ollama", "provider-openai-compat",
  "context-prompt-files", "context-system-docs",
  "tool-fs", "tool-shell", "tool-fetch", "tool-search", "tool-datetime",
].map((name) => `@yggdrasil/${name}`);

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const workspace = new Map();
for (const base of ["packages", "extensions"]) {
  for (const dir of readdirSync(join(root, base))) {
    const file = join(root, base, dir, "package.json");
    if (existsSync(file)) {
      const pkg = readJson(file);
      workspace.set(pkg.name, { pkg, dir: join(root, base, dir) });
    }
  }
}

const internal = new Set();
const external = new Map();
const visit = (name) => {
  if (internal.has(name)) return;
  internal.add(name);
  const { pkg } = workspace.get(name);
  for (const [dep, range] of Object.entries({ ...pkg.dependencies, ...pkg.peerDependencies })) {
    if (workspace.has(dep)) visit(dep);
    else if (external.has(dep) && external.get(dep) !== range) throw new Error(`${dep}: both ${external.get(dep)} and ${range}`);
    else external.set(dep, range);
  }
};
ROOTS.forEach(visit);

const stage = mkdtempSync(join(tmpdir(), "ygg-cli-"));
const tarballs = join(stage, "tarballs");
const pkgDir = join(stage, "package");
mkdirSync(tarballs);
const bundled = {};
for (const name of internal) {
  const { dir } = workspace.get(name);
  if (!existsSync(join(dir, "dist"))) throw new Error(`${name} is not built: run pnpm build first`);
  // pnpm pack applies each package's `files` list and turns workspace:* into real versions.
  const before = new Set(readdirSync(tarballs));
  execSync(`pnpm pack --pack-destination "${tarballs}"`, { cwd: dir, stdio: "pipe" });
  const file = readdirSync(tarballs).find((f) => !before.has(f));
  const target = join(pkgDir, "node_modules", ...name.split("/"));
  mkdirSync(target, { recursive: true });
  execSync(`tar -xzf "${join(tarballs, file)}" --strip-components=1 -C "${target}"`, { stdio: "pipe" });
  // Several `files` lists leave the plugin manifest out, and without it the plugin is never found.
  const manifest = join(dir, "yggdrasil.plugin.json");
  if (existsSync(manifest)) copyFileSync(manifest, join(target, "yggdrasil.plugin.json"));
  for (const entry of readdirSync(target, { recursive: true })) {
    if (/\.test\.|\.map$/.test(entry)) rmSync(join(target, entry), { force: true });
  }
  // The package that goes out declares every dependency itself. Left here, npm takes a bundled package's third-party
  // dependencies to be bundled too and never installs them; and `files` would drop the manifest again.
  const { dependencies, peerDependencies, devDependencies, scripts, files, ...own } = readJson(join(target, "package.json"));
  writeFileSync(join(target, "package.json"), JSON.stringify(own, null, 2) + "\n");
  bundled[name] = own.version;
}

const { version } = workspace.get("@yggdrasil/cli").pkg;
writeFileSync(
  join(pkgDir, "package.json"),
  JSON.stringify(
    {
      name: "yggdrasil-os",
      version,
      description: "Yggdrasil agent platform: terminal interface and headless gateway",
      license: "MIT",
      type: "module",
      repository: { type: "git", url: "git+https://github.com/mauriciorossdev/yggdrasilOS.git" },
      engines: { node: ">=22" },
      bin: { yggdrasil: "bin.js" },
      files: ["bin.js"],
      // Only our own packages travel inside. Third-party ones are installed by npm, which picks the right binaries
      // for each system.
      dependencies: Object.fromEntries([...Object.entries(bundled), ...external].sort()),
      bundleDependencies: Object.keys(bundled).sort(),
    },
    null,
    2,
  ) + "\n",
);
writeFileSync(
  join(pkgDir, "bin.js"),
  `#!/usr/bin/env node
import { dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Where this package's own plugins are, wherever npm put them: the folder that holds harness-llm/dist/index.js.
const harness = fileURLToPath(import.meta.resolve("@yggdrasil/harness-llm"));
process.env.YGGDRASIL_BUNDLED_PLUGINS = dirname(dirname(dirname(harness))) + sep;
await import("@yggdrasil/cli");
`,
);
copyFileSync(join(root, "LICENSE"), join(pkgDir, "LICENSE"));
writeFileSync(
  join(pkgDir, "README.md"),
  `# yggdrasil-os

Terminal interface and headless gateway of [Yggdrasil](https://github.com/mauriciorossdev/yggdrasilOS). Needs Node 22 or later.

\`\`\`bash
npm install -g yggdrasil-os
cd your-project
yggdrasil init   # finds an Anthropic key, a local Ollama or an OpenAI key
yggdrasil tui
\`\`\`
`,
);

mkdirSync(out, { recursive: true });
execSync(`npm pack --pack-destination "${out}"`, { cwd: pkgDir, stdio: "pipe" });
rmSync(stage, { recursive: true, force: true });
console.log(`${join(out, `yggdrasil-os-${version}.tgz`)} (${internal.size} bundled packages, ${external.size} dependencies)`);
