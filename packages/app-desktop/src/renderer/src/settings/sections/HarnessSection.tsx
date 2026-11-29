import type { ConfigShape, HarnessInfo } from "../../types.js";
import { useI18n } from "../../i18n/index.js";
import { Select } from "../../ui/index.js";
import { SettingRow, SettingsGroup } from "../layout.js";

type Props = {
  config: ConfigShape;
  setConfig: (config: ConfigShape) => void;
  harnesses: HarnessInfo[];
};

export function HarnessSection({ config, setConfig, harnesses }: Props) {
  const { t } = useI18n();
  return (
    <SettingsGroup title={t("set.harness.title")} intro={t("set.harness.help")}>
      <SettingRow label={t("set.harness.policy")}>
        {(ids) => (
          <Select
            {...ids}
            value={config.harness?.policy ?? "auto"}
            onChange={(e) => setConfig({ ...config, harness: { ...config.harness, policy: e.target.value } })}
          >
            <option value="auto">{t("set.harness.auto")}</option>
            <option value="pinned">{t("set.harness.pinned")}</option>
          </Select>
        )}
      </SettingRow>
      {config.harness?.policy === "pinned" && (
        <SettingRow label={t("set.harness.pinnedHarness")}>
          {(ids) => (
            <Select
              {...ids}
              value={config.harness?.pinnedId ?? ""}
              onChange={(e) => setConfig({ ...config, harness: { ...config.harness, pinnedId: e.target.value } })}
            >
              {harnesses.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.label}
                </option>
              ))}
            </Select>
          )}
        </SettingRow>
      )}
    </SettingsGroup>
  );
}
