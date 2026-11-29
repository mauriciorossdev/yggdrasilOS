import { useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import type { ConfigGetResult, ConfigShape, ProviderInfo, ProviderSources } from "../types.js";
import { buildProvidersPatch } from "./providersPatch.js";
import { useI18n } from "../i18n/index.js";
import { useKitHost } from "../host.js";
import { Chip } from "../ui/Chip.js";
import { Button } from "../ui/Button.js";
import { Input, Select } from "../ui/Field.js";
import { SettingRow, SettingsGroup, Switch } from "./layout.js";

type Props = {
  config: ConfigShape;
  setConfig: (config: ConfigShape) => void;
  providers: ProviderInfo[];
  apiKeyEdits: Record<string, string>;
  setApiKeyEdits: (edits: Record<string, string>) => void;
  /** Called with the fresh provider list after a card's "Save & test" so the parent's copy (e.g. Agents' model picker) stays current. */
  onProvidersChanged?: (providers: ProviderInfo[]) => void;
  /** Providers as last loaded/saved: a save sends only what changed against these. */
  loadedProviders: ConfigShape["providers"];
  setLoadedProviders: (providers: ConfigShape["providers"]) => void;
  /** Where each field comes from: default, global (~/.yggdrasil/providers.json), this project, or an env var. */
  providerSources: ProviderSources;
  setProviderSources: (sources: ProviderSources) => void;
  /** Providers whose edits save to this project only instead of globally. */
  projectOnly: Record<string, boolean>;
  setProjectOnly: (projectOnly: Record<string, boolean>) => void;
};

type ProviderMeta = {
  /** Real default base URL (each provider package's provider.ts) — shown as a placeholder. */
  defaultBaseUrl: string;
  /** Whether this provider authenticates with an API key. */
  needsKey: boolean;
  keyPlaceholder?: string;
  /** Where the user creates a key. */
  keyUrl?: string;
};

const PROVIDER_META: Record<string, ProviderMeta> = {
  anthropic: {
    defaultBaseUrl: "https://api.anthropic.com",
    needsKey: true,
    keyPlaceholder: "sk-ant-…",
    keyUrl: "https://console.anthropic.com/settings/keys",
  },
  "openai-compat": {
    defaultBaseUrl: "https://api.openai.com/v1",
    needsKey: true,
    keyPlaceholder: "sk-…",
    keyUrl: "https://platform.openai.com/api-keys",
  },
  ollama: { defaultBaseUrl: "http://127.0.0.1:11434", needsKey: false },
};

// Cloud providers first: that's the path most people are looking for.
const ORDER = ["anthropic", "openai-compat", "ollama"];
const sortProviders = (list: ProviderInfo[]) =>
  [...list].sort((a, b) => {
    const ia = ORDER.indexOf(a.id);
    const ib = ORDER.indexOf(b.id);
    return (ia === -1 ? ORDER.length : ia) - (ib === -1 ? ORDER.length : ib);
  });

export function ProvidersSection({
  config,
  setConfig,
  providers,
  apiKeyEdits,
  setApiKeyEdits,
  onProvidersChanged,
  loadedProviders,
  setLoadedProviders,
  providerSources,
  setProviderSources,
  projectOnly,
  setProjectOnly,
}: Props) {
  const host = useKitHost();
  const { t } = useI18n();
  const { call } = useGateway();
  const [testing, setTesting] = useState<string | null>(null);
  const [justTested, setJustTested] = useState<Record<string, boolean>>({});

  // Saved on its own, at once: it is global and not part of any provider's card.
  const [preferredError, setPreferredError] = useState<string | null>(null);
  const setPreferred = async (id: string) => {
    setPreferredError(null);
    setConfig({ ...config, preferredProvider: id || undefined });
    try {
      await call("config.patch", { preferredProvider: id });
    } catch (err) {
      setPreferredError(err instanceof Error ? err.message : String(err));
    }
  };

  const updateBaseUrl = (id: string, baseUrl: string) => {
    setConfig({
      ...config,
      providers: { ...config.providers, [id]: { ...config.providers?.[id], baseUrl: baseUrl || undefined } },
    });
  };

  // After a save or a scope change: this provider's persisted fields, its sources and the
  // model list come back fresh; other cards' unsaved edits survive.
  const refresh = async (id: string) => {
    const [list, fresh] = await Promise.all([
      call<{ providers: ProviderInfo[] }>("providers.list"),
      call<ConfigGetResult>("config.get"),
    ]);
    const entry = fresh.config.providers?.[id] ?? {};
    setConfig({ ...config, providers: { ...config.providers, [id]: entry } });
    setLoadedProviders({ ...loadedProviders, [id]: entry });
    setProviderSources(fresh.providerSources ?? {});
    onProvidersChanged?.(list.providers ?? []);
  };

  // Persist just this card's changed fields (globally, unless "only this project" is on),
  // then re-list so the card shows the real outcome (models loaded, or the provider's own
  // error for a bad key/host).
  const saveAndTest = async (id: string) => {
    setTesting(id);
    try {
      const edit = buildProvidersPatch(config, loadedProviders, apiKeyEdits)[id];
      if (edit) {
        await call("config.patch", {
          ...(projectOnly[id] ? { providersScope: "project" } : {}),
          providers: { [id]: edit },
        });
      }
      const { [id]: _saved, ...restEdits } = apiKeyEdits;
      setApiKeyEdits(restEdits);
      await refresh(id);
      setJustTested({ ...justTested, [id]: true });
    } catch {
      // The gateway call itself failed; the card keeps its previous status.
    } finally {
      setTesting(null);
    }
  };

  // "Move to global" / "Use global" for a provider this project overrides.
  const scope = async (id: string, action: "moveToGlobal" | "useGlobal") => {
    setTesting(id);
    try {
      await call("providers.scope", { id, action });
      await refresh(id);
    } catch {
      // Keeps the card as it was.
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="kit-settings">
      <p className="set-group-intro">{t("set.prov.intro")}</p>
      <SettingsGroup title={t("set.prov.groupPreferred")}>
        <div className="settings-preferred-provider">
          <SettingRow label={t("set.prov.preferred")} hint={t("set.prov.preferredHint")}>
            {(ids) => (
              <Select {...ids} value={config.preferredProvider ?? ""} onChange={(e) => void setPreferred(e.target.value)}>
                <option value="">{t("set.prov.preferredNone")}</option>
                {sortProviders(providers).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            )}
          </SettingRow>
        </div>
        {preferredError && <p className="set-block error">{preferredError}</p>}
      </SettingsGroup>

      {sortProviders(providers).map((p) => {
        const meta = PROVIDER_META[p.id] ?? { defaultBaseUrl: "https://…", needsKey: false };
        const needsKey = p.needsKey ?? meta.needsKey;
        // `configured` also covers a key coming from an env var, which config.get never shows.
        const hasKey = p.configured ?? Boolean(config.providers?.[p.id]?.apiKey);
        const pendingKey = Boolean(apiKeyEdits[p.id]);
        const customUrl = Boolean(config.providers?.[p.id]?.baseUrl);
        const sources = providerSources[p.id] ?? {};
        const own = (["baseUrl", "apiKey", "defaultModel"] as const).filter((f) => sources[f] === "project");
        const status = p.error ? (
          <Chip tone="danger">{t("set.prov.statusError")}</Chip>
        ) : needsKey && !hasKey && !pendingKey ? (
          <Chip tone="neutral">{t("set.prov.statusNoKey")}</Chip>
        ) : pendingKey ? (
          <Chip tone="attention">{t("set.prov.statusUnsaved")}</Chip>
        ) : (
          <Chip tone="ready">{t("set.prov.statusConnected", { count: p.models.length })}</Chip>
        );
        return (
          <div key={p.id} className="settings-provider">
            <SettingsGroup title={p.label} aside={status}>
              {own.length > 0 ? (
                <div className="set-block provider-scope provider-scope--project">
                  <span>{t("set.prov.scopeProject", { fields: own.map((f) => t(`set.prov.field.${f}`)).join(", ") })}</span>
                  <Button size="sm" onClick={() => void scope(p.id, "moveToGlobal")} disabled={testing === p.id}>
                    {t("set.prov.moveToGlobal")}
                  </Button>
                  <Button size="sm" onClick={() => void scope(p.id, "useGlobal")} disabled={testing === p.id}>
                    {t("set.prov.useGlobal")}
                  </Button>
                </div>
              ) : (
                <p className="set-block muted">{t("set.prov.scopeGlobal")}</p>
              )}
              {sources.apiKey === "env" && <p className="set-block muted">{t("set.prov.keyFromEnv")}</p>}
              {p.error && <p className="set-block provider-warning">{t("set.providers.unreachable", { error: p.error })}</p>}
              {needsKey && (
                <SettingRow stacked label={t("set.providers.apiKey", { label: p.label })}>
                  {(ids) => (
                    <div className="set-path">
                      <Input
                        {...ids}
                        type="password"
                        value={apiKeyEdits[p.id] ?? ""}
                        onChange={(e) => setApiKeyEdits({ ...apiKeyEdits, [p.id]: e.target.value })}
                        placeholder={hasKey ? t("set.prov.keySavedPlaceholder") : (meta.keyPlaceholder ?? "")}
                        autoComplete="off"
                      />
                      {meta.keyUrl && (
                        <Button variant="ghost" onClick={() => host.openExternal?.(meta.keyUrl!)}>
                          {t("set.prov.getKey")}
                        </Button>
                      )}
                    </div>
                  )}
                </SettingRow>
              )}
              <details className="set-block" open={customUrl || !needsKey}>
                <summary>{t("set.prov.advanced")}</summary>
                <SettingRow stacked label={t("set.providers.baseUrl", { label: p.label })} hint={needsKey ? undefined : t("set.prov.hostHint")}>
                  {(ids) => (
                    <Input
                      {...ids}
                      type="text"
                      value={config.providers?.[p.id]?.baseUrl ?? ""}
                      onChange={(e) => updateBaseUrl(p.id, e.target.value)}
                      placeholder={meta.defaultBaseUrl}
                    />
                  )}
                </SettingRow>
              </details>
              <SettingRow label={t("set.prov.projectOnly")}>
                {(ids) => (
                  <Switch {...ids} checked={Boolean(projectOnly[p.id])} onChange={(only) => setProjectOnly({ ...projectOnly, [p.id]: only })} />
                )}
              </SettingRow>
              <div className="set-block provider-card-actions">
                <Button onClick={() => void saveAndTest(p.id)} disabled={testing === p.id}>
                  {testing === p.id ? t("set.prov.testing") : t("set.prov.saveTest")}
                </Button>
                {justTested[p.id] && !p.error && !testing && <span className="muted">{t("set.prov.nextStep")}</span>}
              </div>
            </SettingsGroup>
          </div>
        );
      })}
    </div>
  );
}
