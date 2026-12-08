import { join } from "node:path";
import { app, ipcMain, safeStorage } from "electron";
import { createVariableStore } from "../catalog/variables.js";
import { saveCatalogRole } from "../flowTemplates.js";
import { canStoreSecrets } from "../dashboardStore.js";
import { projectRootFor, setPaneVariables } from "../terminals.js";
import { CatalogError } from "../catalog/errors.js";
import { createCatalogService } from "../catalog/service.js";
import type { ComponentType } from "../catalog/source.js";
import { getProject } from "../projects.js";

/** Errors come back as values, so the window can show the reason instead of Electron's wrapper around it. */
export function registerCatalogIpc(): void {
  let service: ReturnType<typeof createCatalogService> | null = null;
  const catalog = () => (service ??= createCatalogService({ dataDir: app.getPath("userData") }));

  let store: ReturnType<typeof createVariableStore> | null = null;
  const variables = () =>
    (store ??= createVariableStore({
      file: join(app.getPath("userData"), "catalog-variables.json"),
      cipher: {
        available: canStoreSecrets,
        encrypt: (value) => safeStorage.encryptString(value).toString("base64"),
        decrypt: (data) => safeStorage.decryptString(Buffer.from(data, "base64")),
      },
    }));
  setPaneVariables((projectId) => {
    const root = projectRootFor(projectId);
    return root ? variables().envFor(root) : {};
  });

  type Failure = { ok: false; error: string; code?: string; params?: Record<string, string | number> };
  const answer = async <T>(run: () => Promise<T>): Promise<{ ok: true; value: T } | Failure> => {
    try {
      return { ok: true, value: await run() };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      if (err instanceof CatalogError) return { ok: false, error, code: err.code, params: err.params };
      // A request that never got through: no network, a proxy or a timeout.
      const offline = err instanceof Error && (err.name === "TimeoutError" || /fetch failed/i.test(err.message));
      return { ok: false, error, ...(offline ? { code: "offline" } : {}) };
    }
  };
  const inProject = <T>(projectId: string, run: (path: string) => Promise<T>) =>
    answer(async () => {
      const project = await getProject(projectId);
      if (!project) throw new CatalogError("noProject", "Project not found.");
      return run(project.path);
    });

  ipcMain.handle("catalog:list", (_event, type: ComponentType) => answer(() => catalog().list(type)));
  ipcMain.handle("catalog:preview", (_event, projectId: string, type: ComponentType, id: string) =>
    inProject(projectId, (path) => catalog().preview(path, type, String(id))),
  );
  ipcMain.handle("catalog:probe", (_event, projectId: string, planId: string) =>
    inProject(projectId, (path) => catalog().probe(path, String(planId))),
  );
  ipcMain.handle("catalog:install", (_event, projectId: string, planId: string, accepted: boolean, replaceExisting: boolean) =>
    inProject(projectId, (path) => catalog().install(path, String(planId), { accepted, replaceExisting })),
  );
  ipcMain.handle("catalog:saveRole", (_event, projectId: string, planId: string, accepted: boolean) =>
    inProject(projectId, async (path) => {
      await saveCatalogRole(app.getPath("userData"), catalog().role(path, String(planId), accepted));
    }),
  );
  ipcMain.handle("catalog:variables", (_event, projectId: string) =>
    // Asking about the keychain can open a system dialog and blocks while it is up, so listing doesn't: only Linux
    // can lack one, and saving checks for real.
    inProject(projectId, async (path) => ({ canStore: process.platform !== "linux" || canStoreSecrets(), variables: variables().list(path) })),
  );
  ipcMain.handle("catalog:setVariable", (_event, projectId: string, name: string, value: string) =>
    inProject(projectId, async (path) => variables().set(path, String(name), String(value))),
  );
  ipcMain.handle("catalog:installed", (_event, projectId: string) => inProject(projectId, (path) => catalog().installed(path)));
  ipcMain.handle("catalog:remove", (_event, projectId: string, type: ComponentType, id: string) =>
    inProject(projectId, (path) => catalog().remove(path, type, String(id))),
  );
}
