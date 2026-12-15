#!/usr/bin/env node
// Each macOS runner builds one architecture and writes its own latest-mac.yml.
// This joins the two into the one the release publishes:
//
//   node scripts/merge-mac-feed.mjs <arm64.yml> <x64.yml> <out.yml>
//
// The arm64 files stay first, and `path`/`sha512` stay arm64: copies of
// install.sh and update-mac.sh from before the Intel build take the first
// `-mac.zip` listed.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The shape electron-builder writes: `files:` followed by indented entries.
function parse(text, name) {
  const lines = text.split("\n");
  const start = lines.indexOf("files:");
  let end = start + 1;
  while (end < lines.length && lines[end].startsWith(" ")) end++;
  const version = lines.find((line) => line.startsWith("version: "));
  const files = lines.slice(start + 1, end);
  if (start < 0 || !version || files.length === 0) throw new Error(`${name} isn't an update feed`);
  return { lines, end, version, files };
}

export function mergeMacFeeds(arm64, x64) {
  const a = parse(arm64, "the arm64 feed");
  const b = parse(x64, "the x64 feed");
  if (a.version !== b.version) throw new Error(`versions differ: ${a.version} / ${b.version}`);
  if (!a.files.some((line) => /-arm64-mac\.zip$/.test(line))) throw new Error("the arm64 feed has no arm64 zip");
  if (!b.files.some((line) => /-x64-mac\.zip$/.test(line))) throw new Error("the x64 feed has no x64 zip");
  return [...a.lines.slice(0, a.end), ...b.files, ...a.lines.slice(a.end)].join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [arm64, x64, out] = process.argv.slice(2);
  writeFileSync(out, mergeMacFeeds(readFileSync(arm64, "utf8"), readFileSync(x64, "utf8")));
}
