import { Button } from "../../ui/index.js";
import { useI18n } from "../../i18n/index.js";
import { SettingRow, SettingsGroup, Switch } from "../layout.js";
import { openWizard, saveOnboarding, useOnboarding } from "../../onboarding/store.js";

/** Settings → Setup: reopen the first-run wizard and control whether menus filter CLIs. */
export function OnboardingSection() {
  const { t } = useI18n();
  const { settings } = useOnboarding();
  const hasChoice = settings?.enabledHarnesses != null;

  return (
    <SettingsGroup title={t("ob.settings.group")} intro={t("ob.settings.desc")}>
      <div className="set-block">
        <Button onClick={openWizard}>{t("ob.settings.open")}</Button>
      </div>
      {hasChoice && settings && (
        <SettingRow label={t("ob.settings.showAll")}>
          {(ids) => <Switch {...ids} checked={settings.showAllClis} onChange={(showAllClis) => void saveOnboarding({ ...settings, showAllClis })} />}
        </SettingRow>
      )}
    </SettingsGroup>
  );
}
