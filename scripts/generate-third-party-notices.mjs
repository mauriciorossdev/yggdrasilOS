#!/usr/bin/env node
// Generates an app's third-party notices from what actually ships in its
// installer: its production dependencies plus every package its source
// imports (the renderer is bundled by Vite from devDependencies, so
// those end up in the app too). Run `pnpm notices`; the release workflow runs
// it right before packaging so the file in the installer is never stale.
//
//   --app X    app-desktop (default) or app-avatar; see APPS
//   --check    exit 1 if the committed file differs from a fresh generation
//   --strict   exit 1 if any package has no declared license
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APPS, collectClosure, extractImportedPackages, reconstructLicenseText, renderNotices } from "./lib/notices.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const args = new Set(argv);
const appName = args.has("--app") ? argv[argv.indexOf("--app") + 1] : "app-desktop";
const app = APPS[appName];
if (!app) throw new Error(`unknown app: ${appName}. One of: ${Object.keys(APPS).join(", ")}`);
const appDir = path.join(repoRoot, "packages", appName);
const outFile = path.join(repoRoot, app.outFile);

function listSourceFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listSourceFiles(full));
    else if (/\.(ts|tsx|mjs|cjs|js)$/.test(entry.name) && !/\.test\.[tj]sx?$/.test(entry.name)) files.push(full);
  }
  return files;
}

const appPkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8"));
const declared = new Set([...Object.keys(appPkg.dependencies ?? {}), ...Object.keys(appPkg.devDependencies ?? {})]);

const sources = listSourceFiles(path.join(appDir, "src")).map((f) => fs.readFileSync(f, "utf8"));
// `electron` is imported as a built-in module; its runtime ships with its own
// notices (LICENSE.electron.txt, LICENSES.chromium.html), not as an npm package.
const PROVIDED_BY_RUNTIME = new Set(["electron"]);
const imported = extractImportedPackages(sources, (name) => declared.has(name) && !PROVIDED_BY_RUNTIME.has(name));
const roots = [...new Set([...Object.keys(appPkg.dependencies ?? {}), ...imported])].sort();

const { entries, missing } = collectClosure({ rootDir: appDir, roots, appName });
const content = renderNotices(entries, app) + "\n";

const unknown = entries.filter((e) => e.license === "UNKNOWN");
const noText = entries.filter((e) => !e.text && !reconstructLicenseText(e));
console.log(`${entries.length} packages (${roots.length} roots, ${imported.size} from source imports)`);
if (missing.length) console.warn(`not installed, skipped: ${missing.join("; ")}`);
if (noText.length) console.warn(`no license text and no template: ${noText.map((e) => `${e.name}@${e.version}`).join(", ")}`);
if (unknown.length) console.warn(`UNKNOWN license: ${unknown.map((e) => `${e.name}@${e.version}`).join(", ")}`);

if (args.has("--check")) {
  const current = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8").replace(/\r\n/g, "\n") : "";
  if (current !== content) {
    console.error(`${app.outFile} is out of date — run \`pnpm notices\`.`);
    process.exit(1);
  }
  console.log(`${app.outFile} is up to date.`);
} else {
  fs.writeFileSync(outFile, content, "utf8");
  console.log(`wrote ${path.relative(repoRoot, outFile)}`);
}

if (args.has("--strict") && unknown.length) process.exit(1);
