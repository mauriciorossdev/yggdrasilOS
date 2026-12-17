import { t, useI18n } from "../../i18n/index.js";
import type { VoiceSettings } from "../../types.js";
import { SUGGESTED_NAMES } from "../../voice/names.js";

type Props = {
  settings: VoiceSettings;
  setSettings: (settings: VoiceSettings) => void;
};

/** Names the recognizer gets right, one click from being the wake phrase. */
export function NameSuggestions({ settings, setSettings }: Props) {
  const { language } = useI18n();
  return (
    <div className="name-suggestions">
      <span className="muted">{t("names.suggested")}</span>
      {SUGGESTED_NAMES[language].map((name) => (
        <button
          key={name}
          type="button"
          aria-pressed={settings.wakePhrase === name}
          onClick={() => settings.wakePhrase !== name && setSettings({ ...settings, wakePhrase: name, wakeVariants: [] })}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
