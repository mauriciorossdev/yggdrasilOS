import { t } from "../../i18n/index.js";
import type { ConfigShape, ProviderInfo, VoiceSettings } from "../../types.js";

/** The two agents the app keeps: the one with a provider of your choice, and the one run by Claude Code. */
export const OWN_AGENT_ID = "avatar";
export const CLAUDE_AGENT_ID = "avatar-claude";

/** What the `claude` CLI takes as a model; "default" is whatever it is set to. */
const CLAUDE_MODELS = ["default", "opus", "sonnet", "haiku"];

type Props = {
  config: ConfigShape;
  setConfig: (config: ConfigShape) => void;
  providers: ProviderInfo[];
  settings: VoiceSettings;
  setSettings: (settings: VoiceSettings) => void;
  /** Engine and model only, for the setup wizard. */
  basic?: boolean;
};

export function AgentSection({ config, setConfig, providers, settings, setSettings, basic }: Props) {
  const claude = config.defaultAgent === CLAUDE_AGENT_ID;
  const agent = config.agents?.find((a) => a.id === (claude ? CLAUDE_AGENT_ID : OWN_AGENT_ID));
  const models = providers.find((p) => p.id === agent?.provider)?.models ?? [];

  const update = (field: "provider" | "model", value: string) => {
    if (!agent) return;
    const agents = (config.agents ?? []).map((a) => (a.id === agent.id ? { ...a, [field]: value } : a));
    setConfig({ ...config, agents });
  };

  return (
    <section className="settings-section">
      <h3>{t("settings.agent")}</h3>
      <label>
        {t("agent.engine")}
        <select value={claude ? CLAUDE_AGENT_ID : OWN_AGENT_ID} onChange={(e) => setConfig({ ...config, defaultAgent: e.target.value })}>
          <option value={CLAUDE_AGENT_ID}>{t("agent.engineClaude")}</option>
          <option value={OWN_AGENT_ID}>{t("agent.engineOwn")}</option>
        </select>
      </label>
      {!claude && (
        <label>
          {t("common.provider")}
          <select value={agent?.provider ?? ""} onChange={(e) => update("provider", e.target.value)}>
            <option value="">{t("common.none")}</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        {t("common.model")}
        {claude ? (
          <select value={agent?.model ?? "default"} onChange={(e) => update("model", e.target.value)}>
            {CLAUDE_MODELS.map((model) => (
              <option key={model} value={model}>
                {model === "default" ? t("common.default") : model}
              </option>
            ))}
          </select>
        ) : (
          <select value={agent?.model ?? ""} onChange={(e) => update("model", e.target.value)} disabled={models.length === 0}>
            <option value="">{t("common.default")}</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        )}
      </label>
      {!basic && (
        <>
          <label>
            {t("agent.instructions")}
            <textarea value={settings.instructions} onChange={(e) => setSettings({ ...settings, instructions: e.target.value })} rows={4} />
          </label>
          <p className="muted">{t("agent.instructionsHelp")}</p>
        </>
      )}
    </section>
  );
}
