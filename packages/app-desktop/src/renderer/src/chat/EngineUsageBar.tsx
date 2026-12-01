import { useState } from "react";
import type { EngineUsagePayload } from "../types.js";
import { setUsesClaudeUserSettings, usesClaudeUserSettings } from "./engineSettings.js";
import { useI18n } from "../i18n/index.js";

type Window = { usedPercentage: number; resetsAt: number };

function Meter({ label, percent, title }: { label: string; percent: number; title?: string }) {
  return (
    <span className="claude-usage-meter" title={title}>
      {label}
      <span className="claude-usage-bar" aria-hidden>
        <span className="claude-usage-fill" style={{ width: `${percent}%` }} />
      </span>
      {percent}%
    </span>
  );
}

/** What the engine's last turn reported: how it's paid, context, and the plan's two windows. */
export function EngineUsageBar({ usage }: { usage: EngineUsagePayload | null }) {
  const { t } = useI18n();
  const [own, setOwn] = useState(usesClaudeUserSettings);
  const resets = (w: Window) =>
    t("chat.engine.resets", {
      time: new Date(w.resetsAt * 1000).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }),
    });
  const source = usage?.apiKeySource;
  return (
    <div className="engine-usage">
      <span>
        {!source
          ? t("chat.engine.waiting")
          : source === "none"
            ? t("chat.engine.subscription")
            : t("chat.engine.apiKey", { source })}
      </span>
      <label className="engine-own-settings" title={t("chat.engine.ownSettingsHint")}>
        <input
          type="checkbox"
          checked={own}
          onChange={(e) => {
            setOwn(e.target.checked);
            setUsesClaudeUserSettings(e.target.checked);
          }}
        />
        {t("chat.engine.ownSettings")}
      </label>
      <span className="claude-usage">
        {usage?.contextPercent !== undefined && <Meter label={t("chat.engine.context")} percent={usage.contextPercent} />}
        {usage?.fiveHour && <Meter label="5h" percent={usage.fiveHour.usedPercentage} title={resets(usage.fiveHour)} />}
        {usage?.sevenDay && <Meter label="7d" percent={usage.sevenDay.usedPercentage} title={resets(usage.sevenDay)} />}
      </span>
    </div>
  );
}
