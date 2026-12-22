import { readdir, readFile, stat } from "node:fs/promises";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { extractPdfText } from "@yggdrasil/tool-documents";

export type PickedAttachment = { relativePath: string; type: "file" | "directory"; external?: true };

const toPosix = (path: string) => path.split(/[\\/]/).join("/");

/**
 * Turns picked or dropped paths into attachments. Inside the project they are
 * project-relative posix paths (read by the gateway); anything else keeps its
 * absolute path, is marked `external` and is read here in the main process.
 * `kindOf` says what a path is, or null when it no longer exists.
 */
export async function classifyPickedPaths(
  root: string,
  picked: string[],
  kindOf: (path: string) => Promise<"file" | "directory" | null>,
): Promise<PickedAttachment[]> {
  const base = resolve(root);
  const attachments: PickedAttachment[] = [];
  for (const path of picked) {
    const type = await kindOf(path);
    if (!type) continue;
    const rel = relative(base, resolve(path));
    const outside = !rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel);
    attachments.push(outside ? { relativePath: toPosix(resolve(path)), type, external: true } : { relativePath: toPosix(rel), type });
  }
  return attachments;
}

export async function kindOfPath(path: string): Promise<"file" | "directory" | null> {
  const info = await stat(path).catch(() => null);
  return info ? (info.isDirectory() ? "directory" : "file") : null;
}

// Same limits as the gateway's fs.readDocumentText, which only reads inside the project.
const MAX_CHARS = 50_000;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_ENTRIES = 500;
const BINARY_EXTS = new Set(
  "png jpg jpeg gif webp bmp ico mp3 mp4 mov wav zip tar gz exe dmg sqlite sqlite3 docx xlsx pptx".split(" "),
);

/** The block that goes with the message for a file or folder outside the project. */
export async function readExternalAttachment(path: string): Promise<string> {
  const header = `--- ${toPosix(path)}`;
  const info = await stat(path);
  if (info.isDirectory()) {
    const entries = await readdir(path, { withFileTypes: true });
    const listing = entries.slice(0, MAX_ENTRIES).map((e) => `- ${e.name}${e.isDirectory() ? "/" : ""}`);
    if (entries.length > MAX_ENTRIES) listing.push("[...truncated]");
    return `${header}/ (folder) ---\n${listing.join("\n") || "(empty)"}`;
  }

  // The path is in the header, so an agent with file tools can still open what isn't inlined.
  const notInlined = (why: string) => `${header} ---\n(${why}: ${basename(path)} was not inlined; open it from the path above)`;
  if (info.size > MAX_BYTES) return notInlined("too large");
  const ext = extname(path).slice(1).toLowerCase();
  if (BINARY_EXTS.has(ext)) return notInlined("not a text file");

  const bytes = await readFile(path);
  if (ext !== "pdf" && bytes.includes(0)) return notInlined("not a text file");
  const content = ext === "pdf" ? await extractPdfText(bytes) : bytes.toString("utf8");
  const suffix = content.length > MAX_CHARS ? "\n[...truncated]" : "";
  return `${header} ---\n${content.slice(0, MAX_CHARS)}${suffix}`;
}
