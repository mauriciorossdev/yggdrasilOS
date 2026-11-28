import { useCallback, useEffect, useMemo, useState } from "react";
import { PluginFrame } from "../plugins/PluginFrame.js";
import type { usePlugins } from "../plugins/usePlugins.js";
import { requestTab } from "./mainTabsBridge.js";
import type { ExtraTab, MainTab } from "./MainTabs.js";

type Params = {
  plugins: ReturnType<typeof usePlugins>["plugins"];
  pluginsVersion: ReturnType<typeof usePlugins>["version"];
  activeMainTab: MainTab;
  openFile: (relativePath: string) => void;
  openPluginPanel: (key: string) => void;
};

/** Complementos open as main tabs (remembered between sessions), and how a complemento gets opened. */
export function usePluginTabs({ plugins, pluginsVersion, activeMainTab, openFile, openPluginPanel }: Params) {
  const [openPluginTabs, setOpenPluginTabs] = useState<string[]>([]);
  const pluginsByKey = useMemo(() => new Map(plugins.map((p) => [p.key, p])), [plugins]);

  // A plugin's folder can vanish (deleted, or a broken rescan) out from under
  // an already-open tab — drop it instead of leaving a dead entry that
  // MainTabs would otherwise fall back off of anyway (see its own active-tab
  // effect), so the two stay in sync.
  useEffect(() => {
    setOpenPluginTabs((prev) => prev.filter((key) => pluginsByKey.has(key)));
  }, [pluginsByKey]);

  // Restores which complemento pestañas were open last session — the prune
  // effect above (dep: pluginsByKey) naturally filters this down once the
  // real plugin list has loaded, so a since-deleted plugin's stale key never
  // sticks around.
  useEffect(() => {
    let cancelled = false;
    void window.yggdrasil.plugins.getLayout().then((layout) => {
      if (!cancelled) setOpenPluginTabs(layout.openKeys);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced so rapid open/close churn (or the prune effect settling right
  // after plugins load) doesn't hit disk on every single change.
  useEffect(() => {
    const timer = setTimeout(() => {
      void window.yggdrasil.plugins.saveLayout({ openKeys: openPluginTabs });
    }, 400);
    return () => clearTimeout(timer);
  }, [openPluginTabs]);

  const closePluginTab = useCallback((key: string) => {
    setOpenPluginTabs((prev) => prev.filter((k) => k !== key));
  }, []);

  const openPluginTab = useCallback((key: string) => {
    setOpenPluginTabs((prev) => (prev.includes(key) ? prev : [...prev, key]));
    requestTab(`plugin:${key}` as MainTab);
  }, []);

  /** The sidebar's click handler — opens a complemento in whichever view its manifest prefers (defaultView, else its first declared view). */
  const openPlugin = useCallback(
    (key: string) => {
      const manifest = pluginsByKey.get(key)?.manifest;
      const view = manifest?.defaultView ?? manifest?.views.find((v) => v === "tab" || v === "panel") ?? manifest?.views[0] ?? "tab";
      if (view === "panel") openPluginPanel(key);
      // A widget-only complement lives on the Dashboard.
      else if (view === "widget") requestTab("dashboard");
      else openPluginTab(key);
    },
    [pluginsByKey, openPluginPanel, openPluginTab],
  );

  // open_plugin (an agent, via the plugins MCP tool) wants this window to
  // show a complemento — see paneControl/pluginRoutes.ts's POST /plugins/:scope/:id/open.
  useEffect(
    () =>
      window.yggdrasil.plugins.onOpenRequest(({ key, view }) => {
        if (view === "panel") openPluginPanel(key);
        else if (view === "tab") openPluginTab(key);
        else openPlugin(key);
      }),
    [openPlugin, openPluginPanel, openPluginTab],
  );

  const extraTabs: ExtraTab[] = useMemo(
    () =>
      openPluginTabs.flatMap((key) => {
        const plugin = pluginsByKey.get(key);
        if (!plugin) return [];
        const tabId = `plugin:${key}` as MainTab;
        return [
          {
            id: tabId,
            label: plugin.manifest.name,
            icon:
              plugin.manifest.icon && !plugin.manifest.icon.includes(".") ? (
                <span className="main-tab-plugin-icon">{plugin.manifest.icon}</span>
              ) : undefined,
            content: (
              <PluginFrame
                plugin={plugin}
                version={pluginsVersion}
                visible={activeMainTab === tabId}
                onOpenFile={openFile}
                onOpenTab={(tab) => requestTab(tab as MainTab)}
              />
            ),
            onClose: () => closePluginTab(key),
          },
        ];
      }),
    [openPluginTabs, pluginsByKey, pluginsVersion, activeMainTab, openFile, closePluginTab],
  );

  return { pluginsByKey, openPlugin, openPluginTab, extraTabs };
}
