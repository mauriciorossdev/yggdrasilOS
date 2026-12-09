import { useState } from "react";
import { useI18n, type MessageKey } from "../i18n/index.js";
import type { PackageExportResult, PackagePlan } from "../types.js";
import { Button, Chip, Modal } from "../ui/index.js";

const STATUS: Record<PackagePlan["status"], MessageKey> = {
  new: "pkg.import.new",
  same: "pkg.import.same",
  different: "pkg.import.different",
};

/**
 * What a package would install. Installing is running someone else's code, so every file is shown and nothing is
 * written until the notice is ticked; a complemento that is already there is only replaced when the person says so.
 */
export function PackageImportReview({
  planId,
  plan,
  onClose,
  onInstalled,
}: {
  planId: string;
  plan: PackagePlan;
  onClose: () => void;
  onInstalled: (message: string) => void;
}) {
  const { t } = useI18n();
  const [accepted, setAccepted] = useState(false);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const blocked = !!plan.rejected || plan.needsProject || plan.status === "same";
  const canInstall = !blocked && accepted && (plan.status !== "different" || replace) && !busy;

  const install = async () => {
    setBusy(true);
    setError(null);
    const res = await window.yggdrasil.packages.install(planId, { accepted, replace });
    setBusy(false);
    if (!res.ok) {
      setError(res.error === "expired" ? t("pkg.import.expired") : res.error);
      return;
    }
    onInstalled(t("pkg.import.done", { name: plan.name }));
  };

  return (
    <Modal
      title={t("pkg.import.title")}
      className="dash-import"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("pkg.import.close")}
          </Button>
          <Button variant="primary" onClick={() => void install()} disabled={!canInstall}>
            {t("pkg.import.install")}
          </Button>
        </>
      }
    >
      <p className="catalog-note">{t("pkg.import.intro")}</p>
      <div className="dash-import-widget">
        <div className="dash-import-head">
          <strong>{plan.name}</strong> <small>v{plan.packageVersion}</small>
          <Chip tone={plan.rejected ? "danger" : plan.status === "same" ? "neutral" : "attention"}>
            {plan.rejected ? t("pkg.import.rejected") : t(STATUS[plan.status])}
          </Chip>
        </div>
        {plan.description && <p className="catalog-note">{plan.description}</p>}
        {plan.rejected && <p className="catalog-warning">{plan.rejected}</p>}
        {plan.needsProject && <p className="catalog-warning">{t("pkg.import.needsProject")}</p>}
        <p className="catalog-note">{plan.permissions.length > 0 ? t("pkg.import.permissions", { list: plan.permissions.join(", ") }) : t("pkg.import.noPermissions")}</p>
        {plan.warnings.map((w) => (
          <p key={w} className="catalog-warning">
            {w}
          </p>
        ))}
        {plan.findings.length > 0 && (
          <>
            <p className="catalog-warning">{t("pkg.import.findings", { count: plan.findings.length })}</p>
            <ul>
              {plan.findings.map((f, i) => (
                <li key={i}>
                  <code>
                    {f.path}:{f.line}
                  </code>{" "}
                  — {f.label}
                </li>
              ))}
            </ul>
          </>
        )}
        <details className="catalog-file">
          <summary>{t("catalog.files", { count: plan.files.length })}</summary>
          {plan.files.map((f) => (
            <details key={f.path} className="catalog-file">
              <summary>
                <code>{f.path}</code>
              </summary>
              {f.text === null ? <p className="catalog-note">{t("catalog.binary", { size: f.size })}</p> : <pre>{f.text}</pre>}
            </details>
          ))}
        </details>
      </div>

      {!blocked && (
        <>
          <p className="catalog-note">{t("pkg.import.draft")}</p>
          <div className="catalog-consent">
            {plan.status === "different" && (
              <label className="catalog-check">
                <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
                <span>{t("pkg.import.replace")}</span>
              </label>
            )}
            <label className="catalog-check">
              <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
              <span>{t("pkg.import.notice", { name: plan.name })}</span>
            </label>
          </div>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

/** Why a complemento was not exported: what the catalog rejects and what in its files should not leave the computer. */
export function PackageExportBlocked({ result, onClose }: { result: Extract<PackageExportResult, { ok: false; problems: string[] }>; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <Modal
      title={t("pkg.export.blockedTitle")}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          {t("pkg.import.close")}
        </Button>
      }
    >
      <p className="catalog-note">{t("pkg.export.blockedIntro")}</p>
      <ul>
        {result.problems.map((p) => (
          <li key={p}>{p}</li>
        ))}
        {result.findings.map((f, i) => (
          <li key={i}>
            <code>
              {f.path}:{f.line}
            </code>{" "}
            — {f.label}
          </li>
        ))}
      </ul>
    </Modal>
  );
}
