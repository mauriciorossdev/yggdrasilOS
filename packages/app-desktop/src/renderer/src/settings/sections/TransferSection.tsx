import { useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "../../i18n/index.js";
import { Button } from "../../ui/index.js";
import { SettingRow, SettingsGroup, Switch } from "../layout.js";
import type { ConfigGetResult, DashboardImportPreview } from "../../types.js";
import { DashboardImportReview } from "./DashboardImportReview.js";

/**
 * Export/import of every setting as one Markdown file (see main/settingsTransfer.ts).
 * Desktop-local settings are merged in main; the gateway part goes through
 * config.patch so it hot-reloads and merges per provider/agent.
 */
type Props = {
  /** Writes pending edits, which reloading after an import would lose. False stops the import. */
  beforeImport: () => Promise<boolean>;
  onImported: () => Promise<void>;
};

export function TransferSection({ beforeImport, onImported }: Props) {
  const { t } = useI18n();
  const { call } = useGateway();
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [includeDashboard, setIncludeDashboard] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardImportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (task: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await task());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const exportSettings = () =>
    run(async () => {
      const cfg = await call<ConfigGetResult>("config.get");
      const res = await window.yggdrasil.settingsTransfer.exportSettings(cfg.workspaceRoot, includeSecrets, includeDashboard);
      return res ? t("set.transfer.exported", { path: res.path }) : null;
    });

  const importSettings = () =>
    run(async () => {
      if (!(await beforeImport())) return null;
      const res = await window.yggdrasil.settingsTransfer.importSettings();
      if (!res) return null;
      setDashboard(res.dashboard);
      let gatewayKeys: string[] = [];
      try {
        if (res.gateway && Object.keys(res.gateway).length > 0) {
          await call("config.patch", res.gateway);
          gatewayKeys = Object.keys(res.gateway);
        }
      } finally {
        // The desktop half is already on disk, even if the gateway rejected its half.
        await onImported();
      }
      const parts = [
        res.desktopKeys.length ? t("set.transfer.desktop", { keys: res.desktopKeys.join(", ") }) : null,
        gatewayKeys.length ? t("set.transfer.gateway", { keys: gatewayKeys.join(", ") }) : null,
      ].filter(Boolean);
      const applied = parts.length ? t("set.transfer.imported", { parts: parts.join(" · ") }) : t("set.transfer.nothing");
      return res.warnings.length ? t("set.transfer.warnings", { applied, warnings: res.warnings.join("; ") }) : applied;
    });

  return (
    <SettingsGroup title={t("set.transfer.group")} intro={t("set.transfer.intro")}>
      <SettingRow label={t("set.transfer.secrets")} hint={includeSecrets ? t("set.transfer.secretsWarn") : undefined}>
        {(ids) => <Switch {...ids} checked={includeSecrets} onChange={(include) => !busy && setIncludeSecrets(include)} />}
      </SettingRow>
      <SettingRow label={t("set.transfer.dashboard")} hint={t("set.transfer.dashboardHint")}>
        {(ids) => <Switch {...ids} checked={includeDashboard} onChange={(include) => !busy && setIncludeDashboard(include)} />}
      </SettingRow>
      <div className="set-block set-line">
        <Button disabled={busy} onClick={() => void exportSettings()}>
          {t("set.transfer.export")}
        </Button>
        <Button disabled={busy} onClick={() => void importSettings()}>
          {t("set.transfer.import")}
        </Button>
      </div>
      {message && <p className="set-block muted set-pre">{message}</p>}
      {error && <p className="set-block error">{error}</p>}
      {dashboard && (
        <DashboardImportReview
          preview={dashboard}
          onClose={() => setDashboard(null)}
          onImported={(summary) => {
            setDashboard(null);
            setMessage((m) => (m ? `${m}\n${summary}` : summary));
          }}
        />
      )}
    </SettingsGroup>
  );
}
