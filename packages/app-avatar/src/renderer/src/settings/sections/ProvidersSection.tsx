import { t } from "../../i18n/index.js";
import type { ConfigShape, ProviderInfo } from "../../types.js";

type Props = {
  config: ConfigShape;
  setConfig: (config: ConfigShape) => void;
  providers: ProviderInfo[];
  apiKeyEdits: Record<string, string>;
  setApiKeyEdits: (edits: Record<string, string>) => void;
  /** Without the introduction, for the setup wizard. */
  basic?: boolean;
};

// Real default base URL per provider (see packages/provider-*/src/provider.ts's
// DEFAULT_BASE_URL) — shown as a placeholder so an empty field's implied
// behavior is clear.
const DEFAULT_BASE_URLS: Record<string, string> = {
  ollama: "http://127.0.0.1:11434",
  "openai-compat": "https://api.openai.com/v1",
};
const PROVIDERS_WITH_API_KEY = new Set(["openai-compat"]);

export function ProvidersSection({ config, setConfig, providers, apiKeyEdits, setApiKeyEdits, basic }: Props) {
  const updateBaseUrl = (id: string, baseUrl: string) => {
    setConfig({
      ...config,
      providers: { ...config.providers, [id]: { ...config.providers?.[id], baseUrl: baseUrl || undefined } },
    });
  };

  return (
    <section className="settings-section">
      <h3>{t("settings.providers")}</h3>
      {!basic && <p className="muted">{t("providers.help")}</p>}
      {providers.map((p) => (
        <div key={p.id} className="settings-provider">
          <label>
            {t("providers.baseUrl", { name: p.label })}
            <input
              type="text"
              value={config.providers?.[p.id]?.baseUrl ?? ""}
              onChange={(e) => updateBaseUrl(p.id, e.target.value)}
              placeholder={DEFAULT_BASE_URLS[p.id] ?? "https://…"}
            />
          </label>
          {p.error && (
            <p className="provider-warning">
              ⚠ {t("providers.unreachable", { error: p.error })}
            </p>
          )}
          {PROVIDERS_WITH_API_KEY.has(p.id) && (
            <label>
              {t("providers.apiKey", { name: p.label })}
              <input
                type="password"
                value={apiKeyEdits[p.id] ?? ""}
                onChange={(e) => setApiKeyEdits({ ...apiKeyEdits, [p.id]: e.target.value })}
                placeholder={t("providers.keepKey")}
                autoComplete="off"
              />
            </label>
          )}
        </div>
      ))}
    </section>
  );
}

/** Fold session-only API key edits into the providers object SettingsView.save() sends in its config.patch. */
export function buildProvidersPatch(
  config: ConfigShape,
  apiKeyEdits: Record<string, string>,
): ConfigShape["providers"] {
  const providers: NonNullable<ConfigShape["providers"]> = { ...config.providers };
  for (const [id, key] of Object.entries(apiKeyEdits)) {
    if (!key) continue;
    providers[id] = { ...providers[id], apiKey: key };
  }
  return providers;
}
