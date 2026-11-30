import { useI18n } from "../i18n/index.js";
import type { PingPayload } from "../../../main/telemetryCore.js";

/** The exact message the app would send, built by the same code that sends it. */
export function SentData({ preview }: { preview: PingPayload | null }) {
  const { t } = useI18n();
  if (!preview) return null;
  return (
    <details>
      <summary>{t("telemetry.show")}</summary>
      <pre>{JSON.stringify(preview, null, 2)}</pre>
      <p>{t("telemetry.sentNote")}</p>
    </details>
  );
}
