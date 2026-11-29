import type { ConfigShape } from "../../types.js";
import { useI18n, type MessageKey } from "../../i18n/index.js";
import { SettingRow, SettingsGroup, Switch } from "../layout.js";

const NAMES: Record<string, string> = { tui: "Terminal (TUI)", http: "HTTP", telegram: "Telegram", discord: "Discord", slack: "Slack" };
const HINTS: Record<string, MessageKey> = {
  tui: "set.channels.hint.tui",
  http: "set.channels.hint.http",
  telegram: "set.channels.hint.telegram",
  discord: "set.channels.hint.discord",
  slack: "set.channels.hint.slack",
};

type Props = {
  config: ConfigShape;
  setConfig: (config: ConfigShape) => void;
};

export function ChannelsSection({ config, setConfig }: Props) {
  const { t } = useI18n();
  const toggleChannel = (id: string, enabled: boolean) => {
    setConfig({
      ...config,
      channels: { ...config.channels, [id]: { ...config.channels?.[id], enabled } },
    });
  };

  const entries = Object.entries(config.channels ?? {});
  const hint = (id: string): string | undefined => (id in HINTS ? t(HINTS[id]!) : undefined);

  return (
    <SettingsGroup title={t("set.channels.groupTitle")} intro={t("set.channels.intro")}>
      {entries.map(([id, ch]) => (
        <SettingRow key={id} label={NAMES[id] ?? id} hint={hint(id)}>
          {(ids) => <Switch {...ids} checked={ch.enabled !== false} onChange={(enabled) => toggleChannel(id, enabled)} />}
        </SettingRow>
      ))}
      {entries.length === 0 && <p className="set-block muted">{t("set.channels.none")}</p>}
    </SettingsGroup>
  );
}
