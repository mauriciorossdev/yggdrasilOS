import { t } from "../../i18n/index.js";
import type { BrowserSettings } from "../../types.js";

type Props = {
  settings: BrowserSettings;
  setSettings: (settings: BrowserSettings) => void;
};

export function BrowserSection({ settings, setSettings }: Props) {
  return (
    <section className="settings-section">
      <h3>{t("settings.browser")}</h3>
      <label>
        <input type="checkbox" checked={settings.sideBySide} onChange={(e) => setSettings({ ...settings, sideBySide: e.target.checked })} /> {t("browser.beside")}
      </label>
      <p className="muted">
        {t("browser.help")}
      </p>
    </section>
  );
}
