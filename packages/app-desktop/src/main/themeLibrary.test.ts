import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deleteTheme, importTheme, listThemes, parseThemeFile, saveTheme, themeFileContent } from "./themeLibrary.js";

const colors = { bg: "#FFF0F5", surface: "#ffffff", text: "#4a2a3a", accent: "#d6336c" };
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "themes-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const fileWith = async (content: string) => {
  const file = path.join(dir, "in.yggtheme.json");
  await writeFile(file, content, "utf8");
  return file;
};

describe("theme library", () => {
  it("saves, replaces by name and deletes", async () => {
    await saveTheme(dir, "Rosa pastel", colors);
    await saveTheme(dir, "Rosa pastel", { ...colors, accent: "#000000", paneCorners: "square" });
    expect(await listThemes(dir)).toEqual([
      { id: "rosa-pastel", name: "Rosa pastel", theme: { ...colors, bg: "#fff0f5", accent: "#000000", paneCorners: "square" } },
    ]);
    await deleteTheme(dir, "rosa-pastel");
    expect(await listThemes(dir)).toEqual([]);
  });

  it("reads back what it exports, without replacing a theme of the same name", async () => {
    const mine = await saveTheme(dir, "Rosa", colors);
    const file = await fileWith(themeFileContent(mine));
    expect((await importTheme(dir, file)).id).toBe("rosa");
    await saveTheme(dir, "Rosa", { ...colors, bg: "#000000" });
    expect(await importTheme(dir, file)).toMatchObject({ id: "rosa-2", name: "Rosa 2" });
    expect(await listThemes(dir)).toHaveLength(2);
  });

  it("numbers a long name instead of looping on the cut id", async () => {
    const long = "a".repeat(50);
    await saveTheme(dir, long, colors);
    const file = await fileWith(themeFileContent({ id: "x", name: long, theme: { ...colors, bg: "#000000", paneCorners: "rounded" } }));
    const imported = await importTheme(dir, file);
    expect(imported.name).toBe(`${long} 2`);
    expect(new Set((await listThemes(dir)).map((t) => t.id)).size).toBe(2);
  });

  it("never lets one name's theme replace another with the same slug", async () => {
    for (const name of ["\u{1F338}", "\u{1F380}", "Rosa", "Rosa!"]) await saveTheme(dir, name, colors);
    expect((await listThemes(dir)).map((t) => t.id)).toEqual(["tema", "tema-2", "rosa", "rosa-2"]);
  });

  it("keeps only the fields of a theme", () => {
    const parsed = parseThemeFile(
      JSON.stringify({ kind: "theme", formatVersion: 1, name: "A\u202eB", script: "x", theme: { ...colors, css: "url(x)" } }),
    );
    expect(parsed.name).toBe("AB");
    expect(Object.keys(parsed.theme)).toEqual(["bg", "surface", "text", "accent", "paneCorners"]);
  });

  it("rejects anything else", async () => {
    for (const bad of [
      "{",
      "{}",
      JSON.stringify({ kind: "complemento", formatVersion: 1, name: "a", theme: colors }),
      JSON.stringify({ kind: "theme", formatVersion: 1, name: "a", theme: { ...colors, bg: "red; }" } }),
      JSON.stringify({ kind: "theme", formatVersion: 1, name: " ", theme: colors }),
    ]) {
      expect(() => parseThemeFile(bad), bad).toThrow();
    }
    await expect(importTheme(dir, await fileWith(" ".repeat(20_000)))).rejects.toThrow("too large");
  });
});
