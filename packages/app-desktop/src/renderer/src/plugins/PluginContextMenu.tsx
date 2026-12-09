import { useRef } from "react";
import type { PluginRecord } from "../types.js";
import { useDismiss } from "@yggdrasil/ui-kit";
import { useI18n } from "../i18n/index.js";

type Props = {
  plugin: PluginRecord;
  x: number;
  y: number;
  onClose: () => void;
  onOpenTab: () => void;
  onOpenPanel: () => void;
  onReload: () => void;
  onReveal: () => void;
  onShare?: () => void;
  onExport?: () => void;
  /** Set when this complemento came from a package. */
  onUninstall?: () => void;
};

/** Same outside-click/Escape-to-close shell as SessionContextMenu.tsx, no rename/delete — a complemento's identity lives in its own manifest.json, not something this menu edits. */
export function PluginContextMenu({ plugin, x, y, onClose, onOpenTab, onOpenPanel, onReload, onReveal, onShare, onExport, onUninstall }: Props) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);

  useDismiss(ref, onClose);

  const views = plugin.manifest.views ?? [];

  return (
    <div className="context-menu" ref={ref} style={{ left: x, top: y }}>
      <button
        type="button"
        className="context-menu-item"
        disabled={!views.includes("tab")}
        onClick={() => {
          onOpenTab();
          onClose();
        }}
      >
        {t("plugins.menu.openTab")}
      </button>
      <button
        type="button"
        className="context-menu-item"
        disabled={!views.includes("panel")}
        onClick={() => {
          onOpenPanel();
          onClose();
        }}
      >
        {t("plugins.menu.openPanel")}
      </button>
      <button
        type="button"
        className="context-menu-item"
        onClick={() => {
          onReload();
          onClose();
        }}
      >
        {t("plugins.menu.reload")}
      </button>
      <button
        type="button"
        className="context-menu-item"
        onClick={() => {
          onReveal();
          onClose();
        }}
      >
        {t("plugins.menu.reveal")}
      </button>
      {onShare && (
        <button
          type="button"
          className="context-menu-item"
          onClick={() => {
            onShare();
            onClose();
          }}
        >
          {t("plugins.menu.shareBoard")}
        </button>
      )}
      {onExport && (
        <button
          type="button"
          className="context-menu-item"
          onClick={() => {
            onExport();
            onClose();
          }}
        >
          {t("plugins.menu.export")}
        </button>
      )}
      {onUninstall && (
        <button
          type="button"
          className="context-menu-item"
          onClick={() => {
            onUninstall();
            onClose();
          }}
        >
          {t("plugins.menu.uninstall")}
        </button>
      )}
    </div>
  );
}
