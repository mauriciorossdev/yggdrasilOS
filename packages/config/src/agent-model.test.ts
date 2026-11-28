import { describe, expect, it } from "vitest";
import { resolveAgentModel, type ChatProviderLike } from "./agent-model.js";
import { DEFAULT_CONFIG, mergeConfig, type AgentConfig, type YggdrasilConfig } from "./index.js";

/** Providers registered in a gateway; `keys` are the ones that resolve an API key. */
const providers =
  (keys: string[], registered = ["anthropic", "openai-compat", "ollama"]) =>
  (id: string): ChatProviderLike | undefined =>
    registered.includes(id) ? { resolveApiKey: async () => (id === "ollama" ? "local" : keys.includes(id) ? "key" : undefined) } : undefined;

const auto: AgentConfig = { id: "default", provider: "auto" };
const config = (override: Partial<YggdrasilConfig> = {}) => mergeConfig(DEFAULT_CONFIG, override);
const ollamaModel = { providers: { ollama: { defaultModel: "qwen3" } } };

describe("the factory agents", () => {
  it("name no provider of their own", () => {
    expect(DEFAULT_CONFIG.agents!.map((a) => [a.id, a.provider, a.model])).toEqual([
      ["default", "auto", undefined],
      ["plan", "auto", undefined],
    ]);
  });
});

describe("resolveAgentModel", () => {
  it("leaves an agent that names a provider alone", async () => {
    const agent = { id: "x", provider: "ollama", model: "qwen3" };
    expect(await resolveAgentModel(config(), agent, providers(["anthropic"]))).toEqual({ provider: "ollama", model: "qwen3" });
  });

  it("prefers Anthropic, then Ollama with a chosen model, then a compatible endpoint with a key", async () => {
    const resolve = (keys: string[], extra: Partial<YggdrasilConfig> = {}) => resolveAgentModel(config(extra), auto, providers(keys));
    expect(await resolve(["anthropic", "openai-compat"], ollamaModel)).toEqual({ provider: "anthropic", model: "claude-haiku-4-5-20251001" });
    expect(await resolve(["openai-compat"], ollamaModel)).toEqual({ provider: "ollama", model: "qwen3" });
    expect(await resolve(["openai-compat"])).toEqual({ provider: "openai-compat", model: "gpt-4o-mini" });
  });

  it("uses the preferred provider while it is usable", async () => {
    const preferred = config({ ...ollamaModel, preferredProvider: "ollama" });
    expect(await resolveAgentModel(preferred, auto, providers(["anthropic"]))).toEqual({ provider: "ollama", model: "qwen3" });
    const unusable = config({ preferredProvider: "ollama" });
    expect((await resolveAgentModel(unusable, auto, providers(["anthropic"]))).provider).toBe("anthropic");
  });

  it("takes the model set for the provider", async () => {
    const chosen = config({ providers: { anthropic: { defaultModel: "claude-sonnet-5-5" } } });
    expect((await resolveAgentModel(chosen, auto, providers(["anthropic"]))).model).toBe("claude-sonnet-5-5");
  });

  it("treats an agent without provider as automatic", async () => {
    expect((await resolveAgentModel(config(), { id: "a" }, providers(["openai-compat"]))).provider).toBe("openai-compat");
  });

  it("with nothing usable, still names a real provider so its error is shown", async () => {
    expect((await resolveAgentModel(config(), auto, providers([]))).provider).toBe("anthropic");
    expect((await resolveAgentModel(config(), auto, providers([], ["openai-compat"]))).provider).toBe("openai-compat");
    expect((await resolveAgentModel(config(), auto, providers([], []))).provider).toBe("builtin");
  });

  describe("agents frozen into a project file with the old factory values", () => {
    const stock = (id: "default" | "plan"): AgentConfig => ({
      ...DEFAULT_CONFIG.agents!.find((a) => a.id === id)!,
      provider: "openai-compat",
      model: "gpt-4o-mini",
    });

    it("are automatic", async () => {
      for (const id of ["default", "plan"] as const) {
        expect((await resolveAgentModel(config(), stock(id), providers(["anthropic"]))).provider).toBe("anthropic");
      }
    });

    it("include the first factory agent, which had no prompt", async () => {
      const first = { id: "default", label: "Default Agent", provider: "openai-compat", model: "gpt-4o-mini" };
      expect((await resolveAgentModel(config(), first, providers(["anthropic"]))).provider).toBe("anthropic");
    });

    it("stay put when anything was changed", async () => {
      const cases: [YggdrasilConfig, AgentConfig][] = [
        [config(), { ...stock("default"), model: "gpt-4o" }],
        [config(), { ...stock("default"), systemPrompt: "mine" }],
        [config(), { id: "default", label: "Mine", provider: "openai-compat", model: "gpt-4o-mini" }],
        [config(), { ...stock("default"), id: "other" }],
        [config({ providers: { "openai-compat": { baseUrl: "https://ollama.com/v1" } } }), stock("default")],
      ];
      for (const [cfg, agent] of cases) {
        expect((await resolveAgentModel(cfg, agent, providers(["anthropic"]))).provider).toBe("openai-compat");
      }
    });
  });
});
