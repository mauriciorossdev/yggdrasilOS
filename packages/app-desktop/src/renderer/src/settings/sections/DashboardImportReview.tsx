import { useState } from "react";
import { useI18n, type MessageKey } from "../../i18n/index.js";
import type { DashboardImportChoices, DashboardImportPreview, DashboardImportStatus } from "../../types.js";
import { Button, Chip, Modal, Select } from "../../ui/index.js";
import { changesSomething, widgetsToInstall } from "./dashboardImport.js";

const STATUS: Record<DashboardImportStatus, MessageKey> = {
  new: "dash.import.new",
  same: "dash.import.same",
  different: "dash.import.different",
};

/**
 * What a settings file would put on the Dashboard. Importing a widget is installing code, so everything it brings is
 * shown and nothing is written without ticking the notice; what differs is kept unless the user picks the file's.
 */
export function DashboardImportReview({
  preview,
  onClose,
  onImported,
}: {
  preview: DashboardImportPreview;
  onClose: () => void;
  onImported: (summary: string) => void;
}) {
  const { t } = useI18n();
  const [choices, setChoices] = useState<DashboardImportChoices>({ accepted: false, plugins: {}, instances: {} });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const installing = widgetsToInstall(preview, choices);

  const pick = (kind: "plugins" | "instances", id: string, value: string, label: string) => (
    <Select
      aria-label={label}
      value={value}
      onChange={(e) => setChoices((c) => ({ ...c, accepted: false, [kind]: { ...c[kind], [id]: e.target.value as "mine" | "theirs" } }))}
    >
      <option value="mine">{t("dash.import.keepMine")}</option>
      <option value="theirs">{t("dash.import.useTheirs")}</option>
    </Select>
  );

  const apply = async () => {
    setBusy(true);
    setError(null);
    const res = await window.yggdrasil.settingsTransfer.applyDashboard(preview.planId, choices);
    setBusy(false);
    if (!res.ok) {
      setError(res.error === "expired" ? t("dash.import.expired") : res.error);
      return;
    }
    const r = res.result;
    onImported(t("dash.import.done", { cards: r.addedCards + r.replacedCards, widgets: r.addedWidgets.length + r.replacedWidgets.length }));
  };

  return (
    <Modal
      title={t("dash.import.title")}
      className="dash-import"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("dash.import.skip")}
          </Button>
          <Button
            variant="primary"
            onClick={() => void apply()}
            disabled={busy || !changesSomething(preview, choices) || (installing.length > 0 && !choices.accepted)}
          >
            {t("dash.import.apply")}
          </Button>
        </>
      }
    >
      <p className="catalog-note">{t("dash.import.intro")}</p>

      {preview.plugins.map((p) => (
        <div key={p.id} className="dash-import-widget">
          <div className="dash-import-head">
            <strong>{p.name}</strong>
            <Chip tone={p.rejected ? "danger" : p.status === "same" ? "neutral" : "attention"}>
              {p.rejected ? t("dash.import.rejected") : t(STATUS[p.status])}
            </Chip>
            {!p.rejected && p.status === "different" && pick("plugins", p.id, choices.plugins[p.id] ?? "mine", p.name)}
          </div>
          {p.rejected && <p className="catalog-warning">{p.rejected}</p>}
          {p.permissions.length > 0 && <p className="catalog-note">{t("dash.import.permissions", { list: p.permissions.join(", ") })}</p>}
          {p.tools.length > 0 && <p className="catalog-warning">{t("dash.import.tools", { list: p.tools.join(", ") })}</p>}
          <details className="catalog-file">
            <summary>{t("catalog.files", { count: p.files.length })}</summary>
            {p.files.map((f) => (
              <details key={f.path} className="catalog-file">
                <summary>
                  <code>{f.path}</code>
                </summary>
                {f.text === null ? <p className="catalog-note">{t("catalog.binary", { size: f.size })}</p> : <pre>{f.text}</pre>}
              </details>
            ))}
          </details>
        </div>
      ))}

      <h4 className="dash-import-cards-title">{t("dash.import.cards", { count: preview.instances.length })}</h4>
      <ul className="dash-import-cards">
        {preview.instances.map((i) => (
          <li key={i.instanceId}>
            <span>
              {i.title || i.pluginId} <small>{i.pluginId}</small>
            </span>
            <Chip tone={i.missingPlugin ? "danger" : i.status === "same" ? "neutral" : "attention"}>
              {i.missingPlugin ? t("dash.import.missing") : t(STATUS[i.status])}
            </Chip>
            {!i.missingPlugin && i.status === "different" && pick("instances", i.instanceId, choices.instances[i.instanceId] ?? "mine", i.title || i.pluginId)}
          </li>
        ))}
      </ul>

      {installing.length > 0 && (
        <div className="catalog-consent">
          <label className="catalog-check">
            <input type="checkbox" checked={choices.accepted} onChange={(e) => setChoices((c) => ({ ...c, accepted: e.target.checked }))} />
            <span>{t("dash.import.notice", { list: installing.join(", ") })}</span>
          </label>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
