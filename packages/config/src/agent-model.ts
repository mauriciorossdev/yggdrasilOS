// Which provider and model an agent uses. Factory agents don't name one: they follow whatever is configured.

import { AUTO_PROVIDER_ID, DEFAULT_AGENT_SYSTEM_PROMPT, PLAN_AGENT_SYSTEM_PROMPT } from "./factory-agents.js";
import { resolveProviderConfig, type AgentConfig, type YggdrasilConfig } from "./index.js";

export { AUTO_PROVIDER_ID };

/** Mirrors DEFAULT_ANTHROPIC_MODEL in @yggdrasil/provider-anthropic, which depends on this package. */
const ANTHROPIC_MODEL = "claude-haiku-4-5-20251001";
const COMPAT_MODEL = "gpt-4o-mini";
const COMPAT_URL = "https://api.openai.com/v1";
/** Tried in this order when there is no preferred provider, or it can't be used. */
const AUTO_ORDER = ["anthropic", "ollama", "openai-compat"];
/** When nothing is usable, the one whose "no API key" error the user should see. */
const ERROR_ORDER = ["anthropic", "openai-compat", "ollama"];

/** What a registered provider plugin offers here (structurally a ProviderPlugin). */
export type ChatProviderLike = {
  resolveApiKey?: (ctx: { config: Record<string, unknown> }) => Promise<string | undefined> | string | undefined;
};

export type AgentModel = { provider: string; model?: string };

/**
 * Config writes used to copy the factory agents (openai-compat / gpt-4o-mini) into project files, so a value
 * nobody chose looks chosen. Anything changed — model, prompt, or the endpoint they point at — counts as chosen.
 */
function isOldFactoryAgent(config: YggdrasilConfig, agent: AgentConfig): boolean {
  if (agent.provider !== "openai-compat" || agent.model !== COMPAT_MODEL) return false;
  const baseUrl = resolveProviderConfig(config, "openai-compat").baseUrl;
  if (baseUrl && baseUrl !== COMPAT_URL) return false;
  if (agent.id === "plan") return agent.systemPrompt === PLAN_AGENT_SYSTEM_PROMPT;
  if (agent.id !== "default") return false;
  // The first factory agent, still what `yggdrasil init` wrote, had a label and no prompt.
  return agent.systemPrompt === DEFAULT_AGENT_SYSTEM_PROMPT || (!agent.systemPrompt && agent.label === "Default Agent");
}

export function isAutoAgent(config: YggdrasilConfig, agent: AgentConfig): boolean {
  return !agent.provider || agent.provider === AUTO_PROVIDER_ID || isOldFactoryAgent(config, agent);
}

/**
 * An agent that names a provider keeps it. An automatic one uses the preferred provider if it can, else the
 * first usable of Anthropic, Ollama (once a model is chosen) and an OpenAI-compatible endpoint. Only providers
 * `getProvider` knows are considered. "builtin" (echo) is the answer only when none is registered at all.
 */
export async function resolveAgentModel(
  config: YggdrasilConfig,
  agent: AgentConfig,
  getProvider: (id: string) => ChatProviderLike | undefined,
): Promise<AgentModel> {
  if (!isAutoAgent(config, agent)) return { provider: agent.provider!, model: agent.model };

  const preferred = config.preferredProvider ? [config.preferredProvider] : [];
  const modelOf = (id: string) =>
    resolveProviderConfig(config, id).defaultModel ?? (id === "anthropic" ? ANTHROPIC_MODEL : id === "openai-compat" ? COMPAT_MODEL : undefined);
  const usable = async (id: string): Promise<boolean> => {
    const provider = getProvider(id);
    if (!provider) return false;
    // Ollama needs no key, and probing its server on every turn would be wasteful: a chosen model means it's in use.
    if (id === "ollama") return !!modelOf(id);
    if (!provider.resolveApiKey) return true;
    return !!(await provider.resolveApiKey({ config: resolveProviderConfig(config, id) }));
  };

  for (const id of new Set([...preferred, ...AUTO_ORDER])) {
    if (await usable(id)) return { provider: id, model: modelOf(id) };
  }
  const fallback = [...preferred, ...ERROR_ORDER].find((id) => getProvider(id));
  return fallback ? { provider: fallback, model: modelOf(fallback) } : { provider: "builtin" };
}
