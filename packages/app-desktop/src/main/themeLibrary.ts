import { readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";

// The user's saved themes, and the one-theme file they can be exchanged as
// (notes/features/temas-compartidos.md). A theme is data only: four colors and a
// corner style. An imported file is untrusted, so only those fields are read.

export type SharedTheme = {
  bg: string;
  surface: string;
  text: string;
  accent: string;
  paneCorners: "rounded" | "square";
};

export type SavedTheme = { id: string; name: string; theme: SharedTheme };

export const THEME_FILE_EXTENSION = "yggtheme.json";
const MAX_FILE_BYTES = 16 * 1024;
const MAX_NAME = 60;
const MAX_THEMES = 100;

export class ThemeFileError extends Error {}

function cleanName(raw: unknown): string {
  // Control and direction characters would let a name disguise itself in a list.
  return typeof raw === "string" ? raw.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, MAX_NAME) : "";
}

export function themeId(name: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return slug || "tema";
}

/** `name`'s id, numbered until no theme has it. The number goes on the id: a long name would lose it when cut. */
function freeId(name: string, themes: SavedTheme[]): string {
  const base = themeId(name);
  let id = base;
  for (let n = 2; themes.some((t) => t.id === id); n++) id = `${base}-${n}`;
  return id;
}

/** Room for one more, without dropping one the user saved. */
function added(themes: SavedTheme[], entry: SavedTheme): SavedTheme[] {
  if (themes.length >= MAX_THEMES) throw new ThemeFileError("too many themes");
  return [...themes, entry];
}

function parseColors(raw: unknown): SharedTheme {
  const input = (raw ?? {}) as Record<string, unknown>;
  const color = (key: string): string => {
    const value = input[key];
    if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) throw new ThemeFileError(`bad color: ${key}`);
    return value.toLowerCase();
  };
  return {
    bg: color("bg"),
    surface: color("surface"),
    text: color("text"),
    accent: color("accent"),
    paneCorners: input.paneCorners === "square" ? "square" : "rounded",
  };
}

export function parseThemeFile(content: string): { name: string; theme: SharedTheme } {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new ThemeFileError("not JSON");
  }
  const file = (raw ?? {}) as { kind?: unknown; formatVersion?: unknown; name?: unknown; theme?: unknown };
  if (file.kind !== "theme" || file.formatVersion !== 1) throw new ThemeFileError("not a theme file");
  const name = cleanName(file.name);
  if (!name) throw new ThemeFileError("missing name");
  return { name, theme: parseColors(file.theme) };
}

export function themeFileContent(saved: SavedTheme): string {
  const file = { kind: "theme", formatVersion: 1, id: saved.id, name: saved.name, version: "1.0.0", theme: saved.theme };
  return `${JSON.stringify(file, null, 2)}\n`;
}

const libraryPath = (userDataDir: string) => path.join(userDataDir, "themes.json");

export async function listThemes(userDataDir: string): Promise<SavedTheme[]> {
  try {
    const raw = JSON.parse(await readFile(libraryPath(userDataDir), "utf8")) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item: Partial<SavedTheme>) => {
      const name = cleanName(item?.name);
      if (!name || typeof item.id !== "string") return [];
      try {
        return [{ id: item.id, name, theme: parseColors(item.theme) }];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

// One change at a time: two quick saves must not overwrite each other.
let queue: Promise<unknown> = Promise.resolve();

function change<T>(userDataDir: string, apply: (themes: SavedTheme[]) => { themes: SavedTheme[]; result: T }): Promise<T> {
  const run = queue.then(async () => {
    const { themes, result } = apply(await listThemes(userDataDir));
    const file = libraryPath(userDataDir);
    await writeFile(`${file}.tmp`, JSON.stringify(themes, null, 2), "utf8");
    await rename(`${file}.tmp`, file);
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

/** Saving under a name already used replaces that theme: it is how the user updates one. */
export function saveTheme(userDataDir: string, rawName: unknown, colors: unknown): Promise<SavedTheme> {
  const name = cleanName(rawName);
  if (!name) return Promise.reject(new ThemeFileError("missing name"));
  return change(userDataDir, (themes) => {
    // Same name, same theme: two different names may well make the same slug.
    const current = themes.find((t) => t.name === name);
    const entry = { id: current?.id ?? freeId(name, themes), name, theme: parseColors(colors) };
    return { themes: current ? themes.map((t) => (t === current ? entry : t)) : added(themes, entry), result: entry };
  });
}

/** An imported theme never replaces one of the user's: a taken name gets a number. */
export async function importTheme(userDataDir: string, filePath: string): Promise<SavedTheme> {
  if ((await stat(filePath)).size > MAX_FILE_BYTES) throw new ThemeFileError("file too large");
  return addTheme(userDataDir, parseThemeFile(await readFile(filePath, "utf8")));
}

/** Adds a theme that came from outside. Adding the same one again gives back the one already saved. */
export function addTheme(userDataDir: string, parsed: { name: string; theme: SharedTheme }): Promise<SavedTheme> {
  return change(userDataDir, (themes) => {
    // The one saved before may carry a number, when the user already had another theme with that name.
    const numbered = (name: string) => name === parsed.name || name.replace(/ \d+$/, "") === parsed.name.slice(0, MAX_NAME - 5);
    const same = themes.find((t) => numbered(t.name) && JSON.stringify(t.theme) === JSON.stringify(parsed.theme));
    if (same) return { themes, result: same };
    let name = parsed.name;
    for (let n = 2; themes.some((t) => t.name === name); n++) name = `${parsed.name.slice(0, MAX_NAME - 5)} ${n}`;
    const entry = { id: freeId(name, themes), name, theme: parsed.theme };
    return { themes: added(themes, entry), result: entry };
  });
}

export function deleteTheme(userDataDir: string, id: string): Promise<void> {
  return change(userDataDir, (themes) => ({ themes: themes.filter((t) => t.id !== id), result: undefined }));
}
