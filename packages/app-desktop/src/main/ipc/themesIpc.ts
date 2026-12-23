import { writeFile } from "node:fs/promises";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import {
  deleteTheme,
  importTheme,
  listThemes,
  saveTheme,
  THEME_FILE_EXTENSION,
  themeFileContent,
  type SavedTheme,
} from "../themeLibrary.js";

/** Saved themes and their files. The paths only ever come from the system dialogs, never from the renderer. */
export function installThemesIpc(): void {
  const dir = () => app.getPath("userData");
  const filters = [{ name: "Yggdrasil theme", extensions: ["json"] }];

  ipcMain.handle("themes:list", () => listThemes(dir()));
  ipcMain.handle("themes:save", (_event, name: string, theme: unknown) => saveTheme(dir(), name, theme));
  ipcMain.handle("themes:delete", (_event, id: string) => deleteTheme(dir(), id));

  ipcMain.handle("themes:export", async (event, id: string): Promise<boolean> => {
    const saved = (await listThemes(dir())).find((t) => t.id === id);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!saved || !win) return false;
    const target = await dialog.showSaveDialog(win, { defaultPath: `${saved.id}.${THEME_FILE_EXTENSION}`, filters });
    if (target.canceled || !target.filePath) return false;
    await writeFile(target.filePath, themeFileContent(saved), "utf8");
    return true;
  });

  // null: the dialog was closed; "invalid": the file is not a theme.
  ipcMain.handle("themes:import", async (event): Promise<SavedTheme | "invalid" | null> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    const picked = await dialog.showOpenDialog(win, { properties: ["openFile"], filters });
    if (picked.canceled || !picked.filePaths[0]) return null;
    try {
      return await importTheme(dir(), picked.filePaths[0]);
    } catch {
      return "invalid";
    }
  });
}
