import type { ConfigShape } from "../../types.js";
import { LANGUAGES, useI18n } from "../../i18n/index.js";
import { saveOnboarding, useOnboarding } from "../../onboarding/store.js";
import { Input, Select } from "../../ui/index.js";
import { SentData } from "../../telemetry/SentData.js";
import { useTelemetry } from "../../telemetry/useTelemetry.js";
import { SettingRow, SettingsGroup, Switch } from "../layout.js";
import { setScriptsInApp, setShowRamBar, setShowWorkflows, useScriptsInApp, useShowRamBar, useShowWorkflows } from "../../ui/sidebarStore.js";

type Props = {
  config: ConfigShape;
  setConfig: (config: ConfigShape) => void;
};

export function GeneralSection({ config, setConfig }: Props) {
  const { t } = useI18n();
  const showWorkflows = useShowWorkflows();
  const showRamBar = useShowRamBar();
  const scriptsInApp = useScriptsInApp();
  const onboarding = useOnboarding();
  const telemetry = useTelemetry();
  return (
    <>
      <SettingsGroup title={t("set.general.groupLanguage")}>
        <SettingRow label={t("set.general.uiLanguage")} hint={t("set.general.uiLanguageHelp")}>
          {(ids) => (
            <Select
              {...ids}
              value={onboarding.settings?.language ?? ""}
              disabled={!onboarding.settings}
              onChange={(e) => {
                // Applies right away (and tells the main process for native dialogs/menus); not part of "Save settings".
                if (onboarding.settings) void saveOnboarding({ ...onboarding.settings, language: e.target.value || null });
              }}
            >
              <option value="">{t("set.general.uiLanguageSystem")}</option>
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </Select>
          )}
        </SettingRow>
        <SettingRow label={t("set.general.language")} hint={t("set.general.languageHelp")}>
          {(ids) => (
            <Input
              {...ids}
              type="text"
              value={config.language ?? ""}
              onChange={(e) => setConfig({ ...config, language: e.target.value })}
              placeholder={t("set.general.languagePlaceholder")}
            />
          )}
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t("set.general.groupApp")}>
        <SettingRow label={t("set.general.showWorkflows")} hint={t("set.general.showWorkflowsHelp")}>
          {(ids) => <Switch {...ids} checked={showWorkflows} onChange={setShowWorkflows} />}
        </SettingRow>
        <SettingRow label={t("set.general.showRamBar")} hint={t("set.general.showRamBarHelp")}>
          {(ids) => <Switch {...ids} checked={showRamBar} onChange={setShowRamBar} />}
        </SettingRow>
        <SettingRow label={t("set.general.scriptsOpenIn")} hint={t("set.general.scriptsOpenInHelp")}>
          {(ids) => (
            <Select {...ids} value={scriptsInApp ? "app" : "system"} onChange={(e) => setScriptsInApp(e.target.value === "app")}>
              <option value="app">{t("set.general.scriptsInApp")}</option>
              <option value="system">{t("set.general.scriptsInSystem")}</option>
            </Select>
          )}
        </SettingRow>
      </SettingsGroup>

      {telemetry && (
        <SettingsGroup title={t("set.general.groupPrivacy")}>
          <SettingRow
            label={t("set.general.telemetry")}
            hint={telemetry.available ? t("set.general.telemetryHelp") : t("set.general.telemetryUnavailable")}
          >
            {(ids) => (
              // Applies right away, like the language; not part of "Save settings".
              <Switch
                {...ids}
                checked={telemetry.available && telemetry.enabled}
                onChange={(next) => {
                  if (telemetry.available) void window.yggdrasil.telemetry.setEnabled(next);
                }}
              />
            )}
          </SettingRow>
          <SentData preview={telemetry.preview} />
        </SettingsGroup>
      )}
    </>
  );
}
