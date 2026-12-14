// Agent configs, skill commands, harness/provider listings and the one-shot automation author.

import {
  type AgentConfig,
  createAgent,
  deleteAgent,
  mergeAgentSources,
  readConfigFile,
  type AgentModel,
  AUTO_PROVIDER_ID,
  isAutoAgent,
  readGlobalAgents,
  resolveAgentModel,
  resolveProviderConfig,
  updateAgent,
  type YggdrasilConfig,
} from "@yggdrasil/config";
import { resolveTools } from "@yggdrasil/tools-runtime";
import { getKernelContext, getProvider, listHarnesses, listProviders, listSkillCommands } from "@yggdrasil/kernel";
import type { GatewayContext, GatewayMethodHandler } from "./methods.js";

/** Plugins and tools (delegation among them) read the kernel's config, which is another object than the gateway's. */
function useAgents(ctx: GatewayContext, agents: YggdrasilConfig["agents"]): void {
  ctx.config.agents = agents;
  const kernel = getKernelContext()?.config;
  if (kernel) kernel.agents = agents;
}

export interface AgentMethodsDeps {
  register: (name: string, handler: GatewayMethodHandler) => void;
}

/**
 * An automatic agent is reported as `provider: "auto"` (also one still holding the old factory values), with
 * `auto` saying what it would use right now, so no client has to repeat that rule.
 */
async function describeAuto<T extends AgentConfig>(config: YggdrasilConfig, agent: T): Promise<T & { auto?: AgentModel }> {
  if (!isAutoAgent(config, agent)) return agent;
  return { ...agent, provider: AUTO_PROVIDER_ID, model: undefined, auto: await resolveAgentModel(config, agent, getProvider) };
}

export function registerAgentMethods(deps: AgentMethodsDeps): void {
  const { register } = deps;

  register("skills.commands", async () => ({
    commands: listSkillCommands(),
  }));

  register("agents.list", async (_params, ctx) => {
    const projectAgents = ctx.workspaceRoot
      ? ((await readConfigFile(ctx.workspaceRoot)).config.agents ?? [])
      : (ctx.config.agents ?? []);
    const globalAgents = await readGlobalAgents();
    const merged = mergeAgentSources(projectAgents, globalAgents);
    return {
      agents: await Promise.all(
        merged.map(async (a) => ({
          ...(await describeAuto(ctx.config, a)),
          systemPrompt: a.systemPrompt ? a.systemPrompt.slice(0, 200) : undefined,
        })),
      ),
      defaultAgent: ctx.config.defaultAgent,
      // Apart from the agents: only the chat can run these, so nothing else should list them.
      engines: listHarnesses().flatMap(({ harness }) => (harness.virtualAgent ? [harness.virtualAgent] : [])),
    };
  });

  // Omitted = undefined, so an update keeps what is stored. `{}` clears the restriction; `{ allow: [] }` means no tools at all (see AgentConfig.tools).
  const parseAgentTools = (raw: unknown): AgentConfig["tools"] => {
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("agents: tools must be an object like { allow: string[] }");
    const allow = (raw as { allow?: unknown }).allow;
    if (allow === undefined) return {};
    if (!Array.isArray(allow) || allow.some((t) => typeof t !== "string")) throw new Error("agents: tools.allow must be an array of strings");
    return { allow: allow as string[] };
  };

  // "New agent" in the chat's agents panel. Same tool the agents use, so it lands on an open canvas too.
  register("agentflow.addAgent", async (params, ctx) => {
    const toolCtx = {
      sessionKey: String(params.sessionKey ?? "desktop:flow"),
      config: ctx.config,
      workspaceRoot: ctx.workspaceRoot ?? undefined,
      // Decides the engine: the one of the agent this conversation uses.
      metadata: { agentId: params.agentId ? String(params.agentId) : undefined },
      events: ctx.events,
    };
    const tool = (await resolveTools(toolCtx)).find((t) => t.name === "agentflow_add_agent");
    if (!tool) throw new Error("agentflow.addAgent: the agents plugin is not loaded");
    return tool.execute(toolCtx, { name: params.name, role: params.role });
  });

  register("agents.create", async (params, ctx) => {
    const id = String(params.id ?? "").trim();
    if (!id) throw new Error("agents.create: id is required");
    const scope = params.scope;
    if (scope !== "local" && scope !== "global") {
      throw new Error(`agents.create: scope must be "local" or "global", got ${JSON.stringify(scope)}`);
    }
    const agent: AgentConfig = {
      id,
      label: params.label !== undefined ? String(params.label) : undefined,
      provider: params.provider !== undefined ? String(params.provider) : undefined,
      model: params.model !== undefined ? String(params.model) : undefined,
      harness: params.harness !== undefined ? String(params.harness) : undefined,
      systemPrompt: params.systemPrompt !== undefined ? String(params.systemPrompt) : undefined,
      contextProviders: Array.isArray(params.contextProviders)
        ? (params.contextProviders as string[])
        : undefined,
      tools: parseAgentTools(params.tools),
    };

    const created = await createAgent({ agent, scope, workspaceRoot: ctx.workspaceRoot });

    // Refresh in-memory ctx.config.agents so the new agent is immediately usable
    // in this gateway process without a restart (mirrors config.patch's eager update).
    const globalAgents = await readGlobalAgents();
    const projectAgents = ctx.workspaceRoot
      ? ((await readConfigFile(ctx.workspaceRoot)).config.agents ?? [])
      : (ctx.config.agents ?? []);
    useAgents(ctx, mergeAgentSources(projectAgents, globalAgents));

    return { ok: true, agent: created };
  });

  // Full, untruncated agent config for editing — agents.list truncates
  // systemPrompt to 200 chars for display-only contexts (chat/agent
  // pickers), which would silently clip a long system prompt if reused to
  // pre-fill an edit form.
  register("agents.get", async (params, ctx) => {
    const id = String(params.id ?? "").trim();
    if (!id) throw new Error("agents.get: id is required");
    const scope = params.scope;
    if (scope !== "local" && scope !== "global") {
      throw new Error(`agents.get: scope must be "local" or "global", got ${JSON.stringify(scope)}`);
    }
    const source =
      scope === "local"
        ? (ctx.workspaceRoot ? (await readConfigFile(ctx.workspaceRoot)).config.agents : ctx.config.agents) ?? []
        : await readGlobalAgents();
    const agent = source.find((a) => a.id === id);
    if (!agent) throw new Error(`agents.get: agent "${id}" not found in ${scope} scope`);
    return { agent: { ...(await describeAuto(ctx.config, agent)), scope } };
  });

  register("agents.update", async (params, ctx) => {
    const id = String(params.id ?? "").trim();
    if (!id) throw new Error("agents.update: id is required");
    const scope = params.scope;
    if (scope !== "local" && scope !== "global") {
      throw new Error(`agents.update: scope must be "local" or "global", got ${JSON.stringify(scope)}`);
    }
    const agent: AgentConfig = {
      id,
      label: params.label !== undefined ? String(params.label) : undefined,
      provider: params.provider !== undefined ? String(params.provider) : undefined,
      model: params.model !== undefined ? String(params.model) : undefined,
      harness: params.harness !== undefined ? String(params.harness) : undefined,
      systemPrompt: params.systemPrompt !== undefined ? String(params.systemPrompt) : undefined,
      contextProviders: Array.isArray(params.contextProviders)
        ? (params.contextProviders as string[])
        : undefined,
      tools: parseAgentTools(params.tools),
    };

    const updated = await updateAgent({ agent, scope, workspaceRoot: ctx.workspaceRoot });

    const globalAgents = await readGlobalAgents();
    const projectAgents = ctx.workspaceRoot
      ? ((await readConfigFile(ctx.workspaceRoot)).config.agents ?? [])
      : (ctx.config.agents ?? []);
    useAgents(ctx, mergeAgentSources(projectAgents, globalAgents));

    return { ok: true, agent: updated };
  });

  register("agents.delete", async (params, ctx) => {
    const id = String(params.id ?? "").trim();
    if (!id) throw new Error("agents.delete: id is required");
    const scope = params.scope;
    if (scope !== "local" && scope !== "global") {
      throw new Error(`agents.delete: scope must be "local" or "global", got ${JSON.stringify(scope)}`);
    }

    await deleteAgent({ id, scope, workspaceRoot: ctx.workspaceRoot });

    // Refresh in-memory ctx.config.agents so the removal is immediately
    // reflected without a restart — mirrors agents.create/agents.update.
    const globalAgents = await readGlobalAgents();
    const projectAgents = ctx.workspaceRoot
      ? ((await readConfigFile(ctx.workspaceRoot)).config.agents ?? [])
      : (ctx.config.agents ?? []);
    useAgents(ctx, mergeAgentSources(projectAgents, globalAgents));

    return { ok: true };
  });

  register("harnesses.list", async () => ({
    harnesses: listHarnesses().map(({ harness }) => ({
      id: harness.id,
      label: harness.label,
      pluginId: harness.pluginId,
    })),
  }));

  register("providers.list", async (_params, ctx) => {
    const providers = listProviders();
    // Each provider is resolved independently — one unreachable host (a dead
    // LAN IP, a provider down) must not take out the whole response. Before
    // this, a single rejected listModels() call failed the entire
    // Promise.all, which meant Settings couldn't load *at all* just because
    // one configured provider's URL was down.
    const models = await Promise.all(
      providers.map(async (p) => {
        try {
          const pctx = { config: resolveProviderConfig(ctx.config, p.id) };
          // A provider that can resolve an API key authenticates with one: tell the UI
          // whether it has it (config or env var) without ever sending the key itself.
          const needsKey = typeof p.resolveApiKey === "function";
          const configured = needsKey ? Boolean(await p.resolveApiKey!(pctx)) : true;
          return {
            id: p.id,
            label: p.label,
            needsKey,
            configured,
            models: await p.listModels(pctx),
          };
        } catch (err) {
          return {
            id: p.id,
            label: p.label,
            needsKey: typeof p.resolveApiKey === "function",
            configured: false,
            models: [],
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }),
    );
    return { providers: models };
  });

  register("automation.author", async (params, ctx) => {
    const system = String(params.system ?? "");
    const user = String(params.user ?? "");
    if (!user.trim()) throw new Error("automation.author: user is required");
    const agent = (ctx.config.agents ?? []).find((a) => a.id === ctx.config.defaultAgent);
    const used = agent && (await resolveAgentModel(ctx.config, agent, getProvider));
    if (!used?.model) {
      throw new Error("automation.author: default agent has no provider/model");
    }
    const provider = getProvider(used.provider);
    if (!provider?.chatComplete) {
      throw new Error(`automation.author: provider "${used.provider}" cannot chat`);
    }
    const providerCfg = resolveProviderConfig(ctx.config, used.provider);
    const result = await provider.chatComplete(
      { config: providerCfg },
      {
        model: used.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: 0.2,
      },
    );
    return { text: result.text, model: result.model };
  });
}
