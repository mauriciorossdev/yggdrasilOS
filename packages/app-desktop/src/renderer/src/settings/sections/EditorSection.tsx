import { useEffect, useState } from "react";
import { updateEditorPrefs, useEditorPrefs } from "../../files/editorPrefs.js";
import { Input, Select } from "../../ui/index.js";
import { SettingRow, SettingsGroup, Switch } from "../layout.js";
import { fetchLspStatus, type LspStatus } from "../../files/lsp/status.js";
import { useI18n, type MessageKey } from "../../i18n/index.js";

const TAB_SIZES = [2, 4, 8];

const STATUS_LABEL: Record<LspStatus["servers"][number]["status"], MessageKey> = {
  running: "set.editor.lsp.running",
  available: "set.editor.lsp.available",
  missing: "set.editor.lsp.missing",
  needsTrust: "set.editor.lsp.needsTrust",
  notApplicable: "set.editor.lsp.notApplicable",
};

/** Code editor preferences. Like Appearance, these apply right away and aren't part of "Save settings". */
export function EditorSection() {
  const { t } = useI18n();
  const prefs = useEditorPrefs();
  const [lsp, setLsp] = useState<LspStatus | null>(null);
  const inProject = Boolean(window.yggdrasil.projectPath);
  useEffect(() => {
    if (inProject) void fetchLspStatus().then(setLsp);
  }, [inProject]);
  return (
    <>
      <SettingsGroup title={t("set.editor.groupView")} intro={t("set.editor.intro")}>
        <SettingRow label={t("set.editor.fontSize")}>
          {(ids) => (
            <Input
              {...ids}
              type="number"
              className="set-number"
              min={8}
              max={32}
              value={prefs.fontSize}
              onChange={(e) => {
                const size = Number(e.target.value);
                if (size >= 8 && size <= 32) updateEditorPrefs({ fontSize: size });
              }}
            />
          )}
        </SettingRow>
        <SettingRow label={t("set.editor.tabSize")} hint={t("set.editor.tabSizeHelp")}>
          {(ids) => (
            <Select {...ids} className="set-number" value={prefs.tabSize} onChange={(e) => updateEditorPrefs({ tabSize: Number(e.target.value) })}>
              {TAB_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </Select>
          )}
        </SettingRow>
        <SettingRow label={t("set.editor.wordWrap")}>
          {(ids) => <Switch {...ids} checked={prefs.wordWrap} onChange={(wordWrap) => updateEditorPrefs({ wordWrap })} />}
        </SettingRow>
        <SettingRow label={t("set.editor.minimap")}>
          {(ids) => <Switch {...ids} checked={prefs.minimap} onChange={(minimap) => updateEditorPrefs({ minimap })} />}
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title={t("set.editor.groupSave")}>
        <SettingRow label={t("set.editor.formatOnSave")} hint={t("set.editor.formatOnSaveHelp")}>
          {(ids) => <Switch {...ids} checked={prefs.formatOnSave} onChange={(formatOnSave) => updateEditorPrefs({ formatOnSave })} />}
        </SettingRow>
        <SettingRow label={t("set.editor.fixOnSave")}>
          {(ids) => <Switch {...ids} checked={prefs.fixOnSave} onChange={(fixOnSave) => updateEditorPrefs({ fixOnSave })} />}
        </SettingRow>
      </SettingsGroup>

      {lsp && (
        <SettingsGroup title={t("set.editor.lsp.title")} intro={t("set.editor.lsp.intro")}>
          <SettingRow label={t("set.editor.lsp.trust")} hint={t("set.editor.lsp.trustHelp")}>
            {(ids) => (
              <Switch
                {...ids}
                checked={lsp.trusted}
                onChange={(trusted) => void window.yggdrasil.lsp.setTrusted(trusted).then(() => fetchLspStatus().then(setLsp))}
              />
            )}
          </SettingRow>
          {lsp.servers
            .filter((s) => s.status !== "notApplicable")
            .map((s) => (
              <div key={s.id} className="set-block lsp-trust-row">
                <code>{s.id}</code>
                <span>{s.error ? t("set.editor.lsp.failed") : t(STATUS_LABEL[s.status])}</span>
                {(s.status === "missing" || s.error) && s.installHint && <code className="muted">{s.installHint}</code>}
                {s.error && <span className="muted lsp-trust-error" title={s.error}>{s.error}</span>}
              </div>
            ))}
        </SettingsGroup>
      )}
    </>
  );
}
