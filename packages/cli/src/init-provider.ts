import { providerKeyEnvVar, resolveProviderConfig, type YggdrasilConfig } from "@yggdrasil/config";

const OLLAMA_TAGS = "http://127.0.0.1:11434/api/tags";

/** The first model on this computer that can chat. Embedding models can't, and cloud ones need an Ollama account. */
export async function localOllamaModel(fetchImpl: typeof fetch = fetch): Promise<string | undefined> {
  try {
    const res = await fetchImpl(OLLAMA_TAGS, { signal: AbortSignal.timeout(1500) });
    const { models } = (await res.json()) as { models?: Array<{ name?: string }> };
    return models?.map((m) => m.name ?? "").find((name) => name && !/embed|[:-]cloud$/i.test(name));
  } catch {
    return undefined;
  }
}

/**
 * What `init` can tell about the automatic agent, which tries Anthropic, then Ollama, then an OpenAI-compatible API.
 * Ollama only counts once a model is named, so that one is written down.
 */
export async function initProvider(
  config: YggdrasilConfig,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ollamaModel?: string; message: string }> {
  const has = (id: string): boolean => {
    const own = resolveProviderConfig(config, id);
    return !!own.apiKey || !!providerKeyEnvVar(id, env, own.baseUrl);
  };
  if (has("anthropic")) return { message: "AI provider: Anthropic (your API key)." };
  const chosen = resolveProviderConfig(config, "ollama").defaultModel;
  if (chosen) return { message: `AI provider: Ollama, model ${chosen}.` };
  const local = await localOllamaModel(fetchImpl);
  if (local) return { ollamaModel: local, message: `AI provider: Ollama on this computer, model ${local}.` };
  if (has("openai-compat")) return { message: "AI provider: OpenAI-compatible API (your API key)." };
  return {
    message:
      "No AI provider found yet. Set ANTHROPIC_API_KEY or OPENAI_API_KEY before starting,\n" +
      "or start Ollama, delete yggdrasil.config.json and run `yggdrasil init` again.",
  };
}
