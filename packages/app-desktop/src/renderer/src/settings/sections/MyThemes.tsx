import { useEffect, useState } from "react";
import { DEFAULT_PRESET_ID, type ThemeCore, type ThemeSettings } from "@yggdrasil/ui-kit";
import { useI18n } from "../../i18n/index.js";
import { Button, Input } from "../../ui/index.js";
import { SettingRow, SettingsGroup } from "../layout.js";

type Saved = Awaited<ReturnType<typeof window.yggdrasil.themes.list>>[number];

type Props = {
  core: ThemeCore;
  paneCorners: ThemeSettings["paneCorners"];
  onApply: (theme: ThemeSettings) => void;
};

/** The user's own themes: keep the current colors under a name, and exchange them as files. */
export function MyThemes({ core, paneCorners, onApply }: Props) {
  const { t } = useI18n();
  const [themes, setThemes] = useState<Saved[]>([]);
  const [name, setName] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const reload = () => window.yggdrasil.themes.list().then(setThemes);
  useEffect(() => void reload(), []);

  const apply = ({ theme: { paneCorners: corners, ...colors } }: Saved) =>
    onApply({
      presetId: DEFAULT_PRESET_ID,
      overrides: colors,
      ...(corners === "square" ? { paneCorners: "square" as const } : {}),
    });

  const run = async (action: () => Promise<unknown>) => {
    setNotice(null);
    try {
      await action();
      await reload();
    } catch {
      setNotice(t("set.themes.failed"));
    }
  };

  const save = () =>
    run(async () => {
      await window.yggdrasil.themes.save(name, { ...core, paneCorners: paneCorners ?? "rounded" });
      setName("");
    });

  const importFile = () =>
    run(async () => {
      const result = await window.yggdrasil.themes.import();
      if (result === "invalid") setNotice(t("set.themes.invalid"));
      else if (result) apply(result);
    });

  return (
    <SettingsGroup title={t("set.themes.title")} intro={t("set.themes.intro")}>
      <SettingRow label={t("set.themes.saveCurrent")}>
        {(ids) => (
          <form
            className="my-themes-actions"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Input {...ids} type="text" maxLength={60} placeholder={t("set.themes.name")} value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" disabled={!name.trim()}>
              {t("set.themes.save")}
            </Button>
          </form>
        )}
      </SettingRow>
      {themes.map((saved) => (
        <SettingRow key={saved.id} label={saved.name}>
          {() => (
            <div className="my-themes-actions">
              <span className="appearance-swatches" aria-hidden>
                {[saved.theme.bg, saved.theme.surface, saved.theme.text, saved.theme.accent].map((color, i) => (
                  <span key={i} style={{ background: color }} />
                ))}
              </span>
              <Button size="sm" onClick={() => apply(saved)}>
                {t("set.themes.apply")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void run(() => window.yggdrasil.themes.export(saved.id))}>
                {t("set.themes.export")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  if (window.confirm(t("set.themes.confirmDelete", { name: saved.name }))) {
                    void run(() => window.yggdrasil.themes.delete(saved.id));
                  }
                }}
              >
                {t("set.themes.delete")}
              </Button>
            </div>
          )}
        </SettingRow>
      ))}
      <div className="set-block">
        <Button onClick={() => void importFile()}>{t("set.themes.import")}</Button>
        {notice && <p role="alert">{notice}</p>}
      </div>
    </SettingsGroup>
  );
}
