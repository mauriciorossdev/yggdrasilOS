import { LANGUAGES } from "@yggdrasil/ui-kit";
import { t } from "../../i18n/index.js";
import type { VoiceSettings } from "../../types.js";

type Props = {
  settings: VoiceSettings;
  setSettings: (settings: VoiceSettings) => void;
  onSetup: () => void;
};

export function GeneralSection({ settings, setSettings, onSetup }: Props) {
  return (
    <section className="settings-section">
      <h3>{t("settings.general")}</h3>
      <label>
        {t("common.language")}
        <select value={settings.language} onChange={(e) => setSettings({ ...settings, language: e.target.value as VoiceSettings["language"] })}>
          <option value="">{t("general.system")}</option>
          {LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">{t("general.help")}</p>
      <label>
        {t("profile.name")}
        <input value={settings.userName} maxLength={40} onChange={(e) => setSettings({ ...settings, userName: e.target.value })} />
      </label>
      <label>
        {t("profile.email")}
        <input type="email" value={settings.userEmail} onChange={(e) => setSettings({ ...settings, userEmail: e.target.value })} />
      </label>
      <p className="muted">{t("profile.sent")}</p>
      <button type="button" onClick={onSetup}>
        {t("general.runSetup")}
      </button>
    </section>
  );
}
