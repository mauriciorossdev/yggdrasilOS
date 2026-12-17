export type ToolApprovalPolicy = "always" | "destructive-only" | "never";

export type AgentConfig = {
  id: string;
  label?: string;
  provider?: string;
  model?: string;
  harness?: string;
  systemPrompt?: string;
  contextProviders?: string[];
  /**
   * Restricts which tools this agent may see and call. Each entry is an exact
   * tool name or a prefix pattern ending in `*` (e.g. `phone_*`). Omitted =
   * every registered tool (previous behavior); `[]` = no tools.
   */
  tools?: { allow?: string[] };
};

export type ProviderConfig = {
  baseUrl?: string;
  apiKey?: string;
  defaultModel?: string;
};

/** Risk the user gives a server's tools, by the name the server reports, over what the server declares. */
type McpToolRisk = { toolRisk?: Record<string, "safe" | "moderate" | "destructive"> };

/**
 * A tool made of one server tool and fixed arguments: the model picks an action, never the
 * arguments. Lets something like pausing a video run without asking while the tool behind it
 * (running code in the page) still does.
 */
export type McpShortcut = {
  tool: string;
  description: string;
  /** Unset counts as destructive. */
  risk?: "safe" | "moderate" | "destructive";
  actions: Record<string, Record<string, unknown>>;
};

type McpToolOptions = McpToolRisk & { shortcuts?: Record<string, McpShortcut> };

export type McpServerConfig =
  | {
      transport: "stdio";
      command: string;
      args?: string[];
      env?: Record<string, string>;
      /** Connect when the gateway boots (default true). When false the server only connects on demand via mcp.reconnect. */
      autoStart?: boolean;
    } & McpToolOptions
  | {
      transport: "http";
      url: string;
      headers?: Record<string, string>;
      autoStart?: boolean;
    } & McpToolOptions;

export type SessionsConfig = {
  dir?: string;
  maxMessages?: number;
  maxTokens?: number;
  compactThreshold?: number;
  compactionPolicy?: "truncate" | "summarize";
};

import { AUTO_PROVIDER_ID, DEFAULT_AGENT_SYSTEM_PROMPT, PLAN_AGENT_SYSTEM_PROMPT } from "./factory-agents.js";

export { AUTO_PROVIDER_ID, isAutoAgent, resolveAgentModel, type AgentModel, type ChatProviderLike } from "./agent-model.js";
export type { AuthConfig, ApiKeyEntry } from "./auth.js";
export { isPairOnlyKey, isSharedKey, isSharedKeyPairOnly } from "./shared-key.js";
export {
  resolveGatewayApiKey,
  resolveAllGatewayApiKeys,
  resolveHttpApiKey,
  isGatewayAuthRequired,
  isHttpAuthRequired,
  validateApiKey,
  validateGatewayApiKey,
  parseBearerToken,
} from "./auth.js";

export type YggdrasilConfig = {
  agents?: AgentConfig[];
  defaultAgent?: string;
  /** Provider automatic agents try first. Global (~/.yggdrasil/providers.json), never written to a project. */
  preferredProvider?: string;
  /** Free-text language name (e.g. "Spanish", "français") appended as a system instruction on every turn — see turn-kernel.ts's dispatchToHarness. */
  language?: string;
  harness?: {
    policy?: "auto" | "pinned";
    pinnedId?: string;
    maxToolIterations?: number;
    /** Safety nets in the tool loop (retry an empty reply, nudge an announced-but-not-taken action, refuse repeated identical calls, summarize at the limit). Default true. */
    loopGuards?: boolean;
    streaming?: boolean;
    compactBeforeTurn?: boolean;
    toolApproval?: ToolApprovalPolicy;
    /** Ask before a tool call seen to delete or overwrite a file, in every approval mode. The built-in tool loop and the Claude Code engine apply it. Default false. */
    confirmDeletes?: boolean;
    /**
     * Lend the project's MCP tools to engines with their own tools (Claude Code), under the
     * project's approvals. Off by default: those engines load their own MCP servers.
     */
    shareMcpTools?: boolean;
    parallelToolCalls?: boolean;
  };
  auth?: import("./auth.js").AuthConfig;
  plugins?: {
    load?: {
      paths?: string[];
    };
    discoverNodeModules?: boolean;
    discoverAll?: boolean;
    installed?: string[];
    disabled?: string[];
  };
  gateway?: {
    port?: number;
    host?: string;
    tls?: {
      cert?: string; // path to PEM cert file
      key?: string;  // path to PEM key file
    };
  };
  providers?: Record<string, ProviderConfig>;
  mcpServers?: Record<string, McpServerConfig>;
  sessions?: SessionsConfig;
  channels?: Record<string, { enabled?: boolean; accounts?: Record<string, unknown> }>;
  // Server-side external-service connectors (Google Calendar/Gmail, etc.) —
  // same shape as channels for a reason: sanitizeConfigForClient reuses the
  // exact same masking helper for both (see sanitize.ts). Each connector
  // manages its own accounts.<accountId> shape (e.g. connectors.google.
  // accounts.default = {refreshToken, scopes, connectedAt}) and owns its own
  // gateway methods for writing here (connectors.<id>.completeAuth) — this
  // type only needs to be generic enough for sanitize/patch to handle it
  // without knowing what's inside a given connector's account object,
  // external-actions-and-connectors-analysis.md §1.3/§1.4.
  connectors?: Record<string, { enabled?: boolean; accounts?: Record<string, unknown> }>;
  pluginConfig?: Record<string, unknown>;
  context?: {
    defaultProviders?: string[];
    tokenBudget?: number;
  };
};

export const DEFAULT_CONFIG: YggdrasilConfig = {
  agents: [
    // No provider of their own: see resolveAgentModel (agent-model.ts).
    { id: "default", label: "Default Agent", provider: AUTO_PROVIDER_ID, systemPrompt: DEFAULT_AGENT_SYSTEM_PROMPT },
    { id: "plan", label: "Plan Agent", provider: AUTO_PROVIDER_ID, systemPrompt: PLAN_AGENT_SYSTEM_PROMPT },
  ],
  defaultAgent: "default",
  harness: { policy: "auto" },
  gateway: { port: 18789, host: "127.0.0.1" },
  providers: {
    "openai-compat": {
      baseUrl: "https://api.openai.com/v1",
      defaultModel: "gpt-4o-mini",
    },
  },
  sessions: {
    maxMessages: 50,
    compactThreshold: 40,
    compactionPolicy: "summarize",
  },
  plugins: { load: { paths: [] }, discoverNodeModules: true, installed: [], disabled: [] },
  pluginConfig: {},
};

export function mergeConfig(base: YggdrasilConfig, override?: Partial<YggdrasilConfig>): YggdrasilConfig {
  return {
    ...base,
    ...override,
    agents: override?.agents ?? base.agents,
    harness: { ...base.harness, ...override?.harness },
    gateway: { ...base.gateway, ...override?.gateway },
    providers: { ...base.providers, ...override?.providers },
    mcpServers: { ...base.mcpServers, ...override?.mcpServers },
    sessions: { ...base.sessions, ...override?.sessions },
    plugins: {
      load: {
        paths: override?.plugins?.load?.paths ?? base.plugins?.load?.paths ?? [],
      },
      discoverNodeModules: override?.plugins?.discoverNodeModules ?? base.plugins?.discoverNodeModules,
      discoverAll: override?.plugins?.discoverAll ?? base.plugins?.discoverAll,
      installed: override?.plugins?.installed ?? base.plugins?.installed,
      disabled: override?.plugins?.disabled ?? base.plugins?.disabled,
    },
    pluginConfig: { ...base.pluginConfig, ...override?.pluginConfig },
    channels: { ...base.channels, ...override?.channels },
    auth: { ...base.auth, ...override?.auth },
  };
}

/**
 * The agent a turn runs with: the requested one, else this config's default
 * agent, else one called "default", else the first agent configured. Asking
 * for an agent this gateway doesn't have (the phone's "assistant" against a
 * desktop project) used to yield an empty agent with no provider, which ran
 * the builtin echo harness and answered "echo: …" with no hint of why.
 * Only a config with no agents at all still gets that empty agent.
 */
export function resolveAgent(config: YggdrasilConfig, agentId?: string): AgentConfig {
  const agents = config.agents ?? [];
  const find = (id: string | undefined) => (id ? agents.find((a) => a.id === id) : undefined);
  const agent = find(agentId) ?? find(config.defaultAgent) ?? find("default") ?? agents[0];
  if (!agent) {
    const id = agentId ?? config.defaultAgent ?? "default";
    return { id, label: id };
  }
  return agent;
}

/** True when `agent` may use the tool called `toolName` (see AgentConfig.tools). */
export function isToolAllowedForAgent(agent: AgentConfig, toolName: string): boolean {
  const allow = agent.tools?.allow;
  if (!allow) return true;
  return allow.some((pattern) =>
    pattern.endsWith("*") ? toolName.startsWith(pattern.slice(0, -1)) : toolName === pattern,
  );
}

export function buildSessionKey(channelId: string, accountId: string, senderId: string): string {
  return `${channelId}:${accountId}:${senderId}`;
}

export function resolveProviderConfig(
  config: YggdrasilConfig,
  providerId: string,
  ownerPluginId?: string,
): ProviderConfig & Record<string, unknown> {
  const base = config.providers?.[providerId] ?? {};
  const byProvider = (config.pluginConfig?.[providerId] ?? {}) as Record<string, unknown>;
  const byPlugin = ownerPluginId
    ? ((config.pluginConfig?.[ownerPluginId] ?? {}) as Record<string, unknown>)
    : {};
  return { ...base, ...byProvider, ...byPlugin };
}

export {
  CONFIG_FILENAME,
  resolveConfigPath,
  readConfigFile,
  readRawConfigFile,
  readProjectProviders,
  readEffectiveConfig,
  writeConfigFile,
  uniqueStrings,
} from "./file.js";
export { sanitizeConfigForClient, isMaskedSecret, restoreMaskedSecrets } from "./sanitize.js";
export { validateConfigPatch, type ConfigPatchInput, type ConfigPatchResult } from "./patch.js";
export {
  resolveGlobalProvidersPath,
  readGlobalProviders,
  readPreferredProvider,
  writePreferredProvider,
  writeGlobalProviders,
  cleanProviders,
  applyProviderEdits,
  removeProviderFields,
  projectOwnProviders,
  mergeProviderSources,
  providerKeyEnvVar,
  openAICompatKeyEnvVars,
  PROVIDER_FIELDS,
  type ProvidersMap,
  type ProviderField,
  type ProviderFieldSource,
  type ProviderSources,
} from "./global-providers.js";
export {
  resolveGlobalAgentsPath,
  readGlobalAgents,
  writeGlobalAgents,
  mergeAgentSources,
  type AgentWithScope,
} from "./global-agents.js";
export {
  createAgent,
  type CreateAgentInput,
  deleteAgent,
  type DeleteAgentInput,
  updateAgent,
  type UpdateAgentInput,
} from "./agent-crud.js";
