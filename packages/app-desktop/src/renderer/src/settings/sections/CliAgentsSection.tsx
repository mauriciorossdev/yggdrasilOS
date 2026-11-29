import { useEffect, useState } from "react";
import type { ClaudePaneSettings, UserMcpServer } from "../../types.js";
import { UserMcpPicker } from "../UserMcpPicker.js";
import { Input, Select, Textarea } from "../../ui/index.js";
import { SettingRow, SettingsGroup, Switch } from "../layout.js";
import { useI18n } from "../../i18n/index.js";

/**
 * Settings -> Agent CLIs: how every `claude` pane the app opens starts
 * (main/claudePaneSettings.ts). Like Appearance/Editor these save right away
 * and aren't part of "Save settings"; they apply to panes opened afterwards.
 */
export function CliAgentsSection() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<ClaudePaneSettings | null>(null);
  const [cavemanInstalled, setCavemanInstalled] = useState(false);
  const [userMcpServers, setUserMcpServers] = useState<UserMcpServer[]>([]);
  const [extraDraft, setExtraDraft] = useState("");
  const [modelDraft, setModelDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void window.yggdrasil.claudePaneSettings.get().then((r) => {
      setSettings(r.settings);
      setCavemanInstalled(r.cavemanInstalled);
      setUserMcpServers(r.userMcpServers);
      setExtraDraft(r.settings.extraSettings);
      setModelDraft(r.settings.advisorModel);
    });
  }, []);

  if (!settings) return <section className="settings-section" />;

  const save = async (patch: Partial<ClaudePaneSettings>) => {
    const next = { ...settings, ...patch };
    try {
      const result = await window.yggdrasil.claudePaneSettings.set(next);
      setSettings(result);
      setError(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    } catch (e) {
      // Electron prefixes the main-process message ("Error invoking remote method ...: Error: <msg>").
      const message = e instanceof Error ? e.message : String(e);
      setError(message.replace(/^.*?Error: /, ""));
    }
  };

  return (
    <>
      <SettingsGroup title="Claude Code" intro={t("set.cliAgents.intro")}>
        {cavemanInstalled ? (
          <SettingRow label={t("set.cliAgents.caveman")} hint={t("set.cliAgents.cavemanHelp")}>
            {(ids) => (
              <Select {...ids} value={settings.caveman} onChange={(e) => void save({ caveman: e.target.value as ClaudePaneSettings["caveman"] })}>
                <option value="inherit">{t("set.cliAgents.inherit")}</option>
                <option value="full">full</option>
                <option value="lite">lite</option>
                <option value="ultra">ultra</option>
                <option value="off">{t("set.cliAgents.off")}</option>
              </Select>
            )}
          </SettingRow>
        ) : (
          <p className="set-block muted">{t("set.cliAgents.cavemanMissing")}</p>
        )}
        <SettingRow label={t("set.cliAgents.advisor")}>
          {(ids) => (
            <Select
              {...ids}
              value={settings.advisor}
              onChange={(e) => {
                const advisor = e.target.value as ClaudePaneSettings["advisor"];
                // "model" with no model yet stays local until one is typed (main would reset it to inherit).
                if (advisor === "model" && !modelDraft.trim()) setSettings({ ...settings, advisor });
                else void save({ advisor, advisorModel: modelDraft.trim() });
              }}
            >
              <option value="inherit">{t("set.cliAgents.inherit")}</option>
              <option value="off">{t("set.cliAgents.advisorOff")}</option>
              <option value="model">{t("set.cliAgents.advisorModel")}</option>
            </Select>
          )}
        </SettingRow>
        {settings.advisor === "model" && (
          <SettingRow label={t("set.cliAgents.advisorModelName")}>
            {(ids) => (
              <Input
                {...ids}
                type="text"
                value={modelDraft}
                placeholder="opus"
                onChange={(e) => setModelDraft(e.target.value)}
                onBlur={() => {
                  if (modelDraft.trim()) void save({ advisor: "model", advisorModel: modelDraft.trim() });
                }}
              />
            )}
          </SettingRow>
        )}
        <SettingRow label={t("set.cliAgents.promptSuggestions")}>
          {(ids) => (
            <Select
              {...ids}
              value={settings.promptSuggestions}
              onChange={(e) => void save({ promptSuggestions: e.target.value as ClaudePaneSettings["promptSuggestions"] })}
            >
              <option value="inherit">{t("set.cliAgents.inherit")}</option>
              <option value="on">{t("set.cliAgents.on")}</option>
              <option value="off">{t("set.cliAgents.off")}</option>
            </Select>
          )}
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t("set.cliAgents.groupAttention")}>
        <SettingRow label={t("set.cliAgents.attention")} hint={t("set.cliAgents.attentionHelp")}>
          {(ids) => (
            <Switch {...ids} checked={settings.attention.enabled} onChange={(enabled) => void save({ attention: { ...settings.attention, enabled } })} />
          )}
        </SettingRow>
        {settings.attention.enabled && (
          <>
        <SettingRow label={t("set.cliAgents.notifyWaiting")} hint={t("set.cliAgents.notifyHelp")}>
          {(ids) => (
            <Switch {...ids} checked={settings.attention.notifyWaiting} onChange={(notifyWaiting) => void save({ attention: { ...settings.attention, notifyWaiting } })} />
          )}
        </SettingRow>
        <SettingRow label={t("set.cliAgents.notifyDone")}>
          {(ids) => (
            <Switch {...ids} checked={settings.attention.notifyDone} onChange={(notifyDone) => void save({ attention: { ...settings.attention, notifyDone } })} />
          )}
        </SettingRow>
        <SettingRow label={t("set.cliAgents.holdMessages")} hint={t("set.cliAgents.holdMessagesHelp")}>
          {(ids) => (
            <Switch {...ids} checked={settings.attention.holdMessages} onChange={(holdMessages) => void save({ attention: { ...settings.attention, holdMessages } })} />
          )}
        </SettingRow>
          </>
        )}
      </SettingsGroup>

      <SettingsGroup title={t("set.cliAgents.groupAdvanced")}>
        <div className="set-block">
          <span className="set-label">{t("set.cliAgents.userMcp")}</span>
          <p className="set-hint">{t("set.cliAgents.userMcpHelp")}</p>
          <UserMcpPicker
            value={settings.userMcp}
            servers={userMcpServers}
            onChange={(userMcp) => void save({ userMcp: userMcp ?? { mode: "all", allowed: [] } })}
          />
        </div>
        <SettingRow stacked label={t("set.cliAgents.extra")} hint={t("set.cliAgents.extraHelp")}>
          {(ids) => (
            <Textarea
              {...ids}
              rows={5}
              spellCheck={false}
              value={extraDraft}
              placeholder={'{\n  "alwaysThinkingEnabled": true\n}'}
              onChange={(e) => setExtraDraft(e.target.value)}
              onBlur={() => {
                if (extraDraft !== settings.extraSettings) void save({ extraSettings: extraDraft });
              }}
            />
          )}
        </SettingRow>
      </SettingsGroup>

      {error && <p className="error">{error}</p>}
      {saved && !error && <p className="muted">{t("set.cliAgents.saved")}</p>}
    </>
  );
}
