import { t } from "../../i18n/index.js";
import { useSpeechModel } from "../../mic/useSpeechModel.js";
import type { VoiceSettings } from "../../types.js";
import { NameSuggestions } from "./NameSuggestions.js";
import { ApprovalSelect } from "./ApprovalSelect.js";
import { WakeTraining } from "./WakeTraining.js";

type Props = {
  settings: VoiceSettings;
  setSettings: (settings: VoiceSettings) => void;
  onTraining: (training: boolean) => void;
};

export function HandsFreeSection({ settings, setSettings, onTraining }: Props) {
  const { ready, progress, error, download } = useSpeechModel();

  return (
    <section className="settings-section">
      <h3>{t("handsfree.name")}</h3>

      <p className="muted">
        {t("handsfree.help")}
      </p>
      {ready === false && progress === null && (
        <button type="button" onClick={() => void download()}>
          {t("handsfree.download")}
        </button>
      )}
      {progress !== null && <p className="muted">{t("common.downloading", { percent: Math.round(progress * 100) })}</p>}
      {ready && <p className="muted">{t("handsfree.installed")}</p>}
      {error && <p className="error">⚠ {error}</p>}

      <label>
        {t("handsfree.wakePhrase")}
        <input
          type="text"
          value={settings.wakePhrase}
          onChange={(e) => setSettings({ ...settings, wakePhrase: e.target.value, wakeVariants: [] })}
          placeholder={t("handsfree.wakeEmpty")}
        />
      </label>

      <NameSuggestions settings={settings} setSettings={setSettings} />

      <WakeTraining
        settings={settings}
        setSettings={setSettings}
        modelReady={ready === true}
        onTraining={onTraining}
      />

      <ApprovalSelect value={settings.approvalLevel} onChange={(approvalLevel) => setSettings({ ...settings, approvalLevel })} />
    </section>
  );
}
