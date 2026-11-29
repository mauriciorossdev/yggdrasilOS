import { useEffect, useState } from "react";
import { Button } from "@yggdrasil/ui-kit";
import { useI18n } from "../i18n/index.js";

type Update = NonNullable<Awaited<ReturnType<typeof window.yggdrasil.update.get>>>;

/**
 * Floating "Version X is available" card (bottom-left corner). Where the app can
 * update itself it downloads and installs from here; elsewhere the button opens
 * the release page (main/updateCheck.ts decides).
 */
export function UpdateBanner() {
  const { t } = useI18n();
  const [update, setUpdate] = useState<Update | null>(null);

  useEffect(() => {
    // Subscribe first, then ask: a check that finished before this window
    // existed only shows up through `get`.
    const off = window.yggdrasil.update.onChange(setUpdate);
    void window.yggdrasil.update.get().then((current) => {
      if (current) setUpdate(current);
    });
    return off;
  }, []);

  if (!update) return null;

  const { phase, version } = update;
  const message = {
    manual: t("update.available", { version }),
    offer: t("update.available", { version }),
    downloading: t("update.downloading", { version, percent: String(update.percent ?? 0) }),
    ready: t("update.ready", { version }),
    failed: t("update.failed", { version }),
  }[phase];
  const action = {
    manual: { label: t("update.view"), run: window.yggdrasil.update.openRelease },
    offer: { label: t("update.install"), run: window.yggdrasil.update.download },
    downloading: null,
    ready: { label: t("update.restart"), run: window.yggdrasil.update.install },
    failed: { label: t("update.view"), run: window.yggdrasil.update.openRelease },
  }[phase];

  return (
    <div className="update-toast" role="status">
      <div className="update-toast-text">
        <strong>{t("update.title")}</strong>
        <span>{message}</span>
      </div>
      <div className="update-toast-actions">
        <Button variant="ghost" size="sm" onClick={() => void window.yggdrasil.update.dismiss()}>
          {t("update.later")}
        </Button>
        {action && (
          <Button variant="primary" size="sm" onClick={() => void action.run()}>
            {action.label}
          </Button>
        )}
      </div>
    </div>
  );
}
