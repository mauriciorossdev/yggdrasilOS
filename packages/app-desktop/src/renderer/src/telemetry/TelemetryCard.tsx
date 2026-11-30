import { useEffect, useState } from "react";
import { Button } from "@yggdrasil/ui-kit";
import { useI18n } from "../i18n/index.js";
import { useOnboarding } from "../onboarding/store.js";
import { OPEN_SETTINGS_EVENT } from "./openSettings.js";
import { SentData } from "./SentData.js";
import { useTelemetry } from "./useTelemetry.js";

/**
 * Two uses of the same card: the one-time notice that usage data is shared, and,
 * for someone who switched it off, the question after each update of the app.
 * Waits for the setup wizard to close and for the update notice, which uses the
 * same corner.
 */
export function TelemetryCard() {
  const { t } = useI18n();
  const telemetry = useTelemetry();
  const onboarding = useOnboarding();
  const [updateShown, setUpdateShown] = useState(false);

  useEffect(() => {
    const off = window.yggdrasil.update.onChange((update) => setUpdateShown(update !== null));
    void window.yggdrasil.update.get().then((update) => setUpdateShown(update !== null));
    return off;
  }, []);

  const free = onboarding.loaded && !onboarding.open && !updateShown && telemetry?.available;
  const kind = !free ? null : telemetry.notice ? "notice" : telemetry.askAgain ? "ask" : null;

  if (!kind || !telemetry) return null;

  const title = t(kind === "notice" ? "telemetry.noticeTitle" : "telemetry.askTitle");
  const answer = (enabled: boolean) => void window.yggdrasil.telemetry.setEnabled(enabled);
  return (
    <div className="update-toast" role="region" aria-label={title}>
      <div className="update-toast-text">
        <strong>{title}</strong>
        <span>{t(kind === "notice" ? "telemetry.noticeText" : "telemetry.askText")}</span>
      </div>
      <SentData preview={telemetry.preview} />
      <div className="update-toast-actions">
        {kind === "notice" ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
                void window.yggdrasil.telemetry.closeNotice();
              }}
            >
              {t("telemetry.openSettings")}
            </Button>
            <Button variant="primary" size="sm" onClick={() => void window.yggdrasil.telemetry.closeNotice()}>
              {t("telemetry.ok")}
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" size="sm" onClick={() => answer(false)}>
              {t("telemetry.no")}
            </Button>
            <Button variant="primary" size="sm" onClick={() => answer(true)}>
              {t("telemetry.yes")}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
