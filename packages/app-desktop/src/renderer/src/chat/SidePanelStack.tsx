import { DiffContentPanel } from "../files/DiffContentPanel.js";
import { FileContentPanel } from "../files/FileContentPanel.js";
import { PanelPinButton } from "../files/PanelPinButton.js";
import { PluginPanel } from "../plugins/PluginPanel.js";
import { sidePanelKey } from "../plugins/pluginTypes.js";
import type { usePlugins } from "../plugins/usePlugins.js";
import { requestFocusPane, type useTerminalPanes } from "../terminal/terminalPanesStore.js";
import { requestTab } from "./mainTabsBridge.js";
import type { MainTab } from "./MainTabs.js";
import { PanelTabs, type PanelTabInfo } from "./PanelTabs.js";
import { TerminalSidePanel } from "./TerminalSidePanel.js";
import type { SidePanelState } from "./useSidePanel.js";

type Props = {
  panel: SidePanelState;
  pluginsByKey: Map<string, ReturnType<typeof usePlugins>["plugins"][number]>;
  pluginsVersion: ReturnType<typeof usePlugins>["version"];
  terminalPanes: ReturnType<typeof useTerminalPanes>["panes"];
  onOpenFile: (relativePath: string) => void;
  extraClassName?: string;
};

/**
 * The aside: one shell per open tab, all mounted (the inactive ones just hidden) so switching tabs
 * never drops an unsaved edit or a running plugin's state. Every panel renders the same
 * `<aside className="file-content-panel ...">` with the tab strip on top, so ChatView's two
 * resizer/positioning blocks stay identical whichever tab is showing.
 */
export function SidePanelStack({ panel: side, pluginsByKey, pluginsVersion, terminalPanes, onOpenFile: openFile, extraClassName }: Props) {
  const { panelTabs, panelPhase, panelPinned, togglePanelPinned, sidePanel, panelWidth, dispatchPanel } = side;
  const panelTabInfos: PanelTabInfo[] = panelTabs.map((p) => {
    const key = sidePanelKey(p);
    switch (p.kind) {
      case "file":
        return { key, label: p.path.split("/").pop() ?? p.path, title: p.path };
      case "diff":
        return { key, label: `± ${p.path.split("/").pop() ?? p.path}`, title: p.path };
      case "plugin":
        return { key, label: pluginsByKey.get(p.key)?.manifest.name ?? p.key };
      case "terminal":
        return { key, label: terminalPanes.find((x) => x.id === p.id)?.title ?? "Terminal" };
    }
  });

  if (panelTabs.length === 0) return null;
  const motionClass = panelPhase === "open" ? "" : `file-content-panel--${panelPhase}`;
  const className = [extraClassName, motionClass].filter(Boolean).join(" ") || undefined;
  const headerActions = <PanelPinButton pinned={panelPinned} onToggle={togglePanelPinned} />;
  const activeKey = sidePanel ? sidePanelKey(sidePanel) : null;
  const tabStrip = (
    <PanelTabs
      tabs={panelTabInfos}
      activeKey={activeKey}
      onActivate={(key) => dispatchPanel({ type: "activate", key })}
      onClose={(key) => dispatchPanel({ type: "closeTab", key })}
      onCloseAll={() => dispatchPanel({ type: "close" })}
    />
  );
  return panelTabs.map((panel) => {
    const key = sidePanelKey(panel);
    const style = { width: panelWidth, ...(key === activeKey ? null : { display: "none" }) };
    const onClose = () => dispatchPanel({ type: "closeTab", key });
    const common = { headerActions, tabStrip, className, style, onClose };
    if (panel.kind === "file") return <FileContentPanel key={key} relativePath={panel.path} {...common} />;
    if (panel.kind === "diff") {
      return <DiffContentPanel key={key} path={panel.path} filePath={panel.filePath} onOpenFile={openFile} {...common} />;
    }
    if (panel.kind === "terminal") {
      return (
        <TerminalSidePanel
          key={key}
          paneId={panel.id}
          onGoToPane={() => {
            requestTab("terminal");
            requestFocusPane(panel.id);
          }}
          {...common}
        />
      );
    }
    const plugin = pluginsByKey.get(panel.key);
    if (!plugin) return null;
    return (
      <PluginPanel
        key={key}
        plugin={plugin}
        version={pluginsVersion}
        onOpenFile={openFile}
        onOpenTab={(tab) => requestTab(tab as MainTab)}
        {...common}
      />
    );
  });
}
