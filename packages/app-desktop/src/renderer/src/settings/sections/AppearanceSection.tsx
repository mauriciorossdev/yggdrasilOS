import { useEffect, useRef, useState } from "react";
import { isHexColor } from "@yggdrasil/ui-kit";
import { PRESETS, findPreset } from "@yggdrasil/ui-kit";
import { resolveCore, themeWarnings } from "@yggdrasil/ui-kit";
import { applyTheme } from "@yggdrasil/ui-kit";
import { useI18n } from "../../i18n/index.js";
import { MyThemes } from "./MyThemes.js";
import { Catalog } from "../../ui/Catalog.js";
import { Button, Input, Select } from "../../ui/index.js";
import { SettingRow, SettingsGroup } from "../layout.js";
import { CORE_KEYS, CORE_LABELS, type CoreKey, type ThemeSettings } from "@yggdrasil/ui-kit";

const PERSIST_DELAY_MS = 150;

/**
 * Theme picker: a preset plus overrides for the four core colors (everything
 * else in the UI is derived from them, see @yggdrasil/ui-kit tokens.css). Changes apply
 * to this window immediately and are persisted + broadcast to every other
 * window by main (theme:set), debounced so dragging a color picker doesn't
 * write the settings file on every pixel.
 */
export function AppearanceSection() {
  const { t } = useI18n();
  const [theme, setTheme] = useState<ThemeSettings>(window.yggdrasil.theme.initial);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Another window (or a reset) changed the theme.
  useEffect(() => window.yggdrasil.theme.onChange(setTheme), []);
  // `initial` is the theme this window opened with: ask for the one in use now.
  useEffect(() => void window.yggdrasil.theme.get().then(setTheme), []);
  useEffect(() => () => clearTimeout(timer.current), []);

  const commit = (next: ThemeSettings) => {
    setTheme(next);
    applyTheme(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void window.yggdrasil.theme.set(next), PERSIST_DELAY_MS);
  };

  const core = resolveCore(theme);
  const presetCore = findPreset(theme.presetId).core;
  const warnings = themeWarnings(core);

  const setColor = (key: CoreKey, value: string) => {
    if (!isHexColor(value)) return;
    commit({ ...theme, overrides: { ...theme.overrides, [key]: value.toLowerCase() } });
  };

  const clearColor = (key: CoreKey) => {
    const overrides = { ...theme.overrides };
    delete overrides[key];
    commit({ ...theme, overrides });
  };

  return (
    <>
      <SettingsGroup title={t("set.appearance.groupTheme")} intro={t("set.appearance.intro")}>
        <div className="set-block appearance-presets">
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`appearance-preset${preset.id === theme.presetId ? " active" : ""}`}
              aria-pressed={preset.id === theme.presetId}
              onClick={() => commit({ ...theme, presetId: preset.id, overrides: {} })}
            >
              <span className="appearance-swatches">
                {CORE_KEYS.map((key) => (
                  <span key={key} style={{ background: preset.core[key] }} />
                ))}
              </span>
              {t(preset.name)}
            </button>
          ))}
        </div>
        {CORE_KEYS.map((key) => (
          <SettingRow key={key} label={t(CORE_LABELS[key])}>
            {(ids) => (
              <div className="set-color">
                {core[key] !== presetCore[key] && (
                  <Button size="sm" variant="ghost" onClick={() => clearColor(key)}>
                    {t("set.appearance.restore")}
                  </Button>
                )}
                <input {...ids} type="color" value={core[key]} onChange={(e) => setColor(key, e.target.value)} />
                <Input
                  type="text"
                  aria-label={t("set.appearance.hex", { label: t(CORE_LABELS[key]) })}
                  value={core[key]}
                  maxLength={7}
                  onChange={(e) => setColor(key, e.target.value)}
                />
              </div>
            )}
          </SettingRow>
        ))}
        <SettingRow label={t("set.appearance.paneCorners")}>
          {(ids) => (
            <Select
              {...ids}
              value={theme.paneCorners ?? "rounded"}
              onChange={(e) => {
                const { paneCorners: _drop, ...rest } = theme;
                commit(e.target.value === "square" ? { ...rest, paneCorners: "square" } : rest);
              }}
            >
              <option value="rounded">{t("set.appearance.paneCorners.rounded")}</option>
              <option value="square">{t("set.appearance.paneCorners.square")}</option>
            </Select>
          )}
        </SettingRow>
      </SettingsGroup>

      {warnings.length > 0 && (
        <ul className="appearance-warnings">
          {warnings.map((w) => (
            <li key={w}>{t(w)}</li>
          ))}
        </ul>
      )}

      <div className="set-actions">
        <Button onClick={() => void window.yggdrasil.theme.reset()}>{t("set.appearance.reset")}</Button>
      </div>

      <MyThemes core={core} paneCorners={theme.paneCorners} onApply={commit} />

      <Catalog />
    </>
  );
}
