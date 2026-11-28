import { describe, expect, it, vi } from "vitest";
import { applyChosenProvider, chosenProvider } from "./ModelsStep.js";

const none = { local: false, ollamaModel: null, api: false, apiProviders: [] };

describe("chosenProvider", () => {
  it("takes the local model first, then Anthropic, then a compatible endpoint", () => {
    expect(chosenProvider({ local: true, ollamaModel: "qwen3", api: true, apiProviders: ["Anthropic"] })).toBe("ollama");
    expect(chosenProvider({ ...none, api: true, apiProviders: ["OpenAI", "Anthropic"] })).toBe("anthropic");
    expect(chosenProvider({ ...none, api: true, apiProviders: ["OpenRouter"] })).toBe("openai-compat");
  });

  it("chooses nothing when nothing was set up", () => {
    expect(chosenProvider(none)).toBeUndefined();
    expect(chosenProvider({ ...none, local: true })).toBeUndefined();
    expect(chosenProvider({ ...none, api: true })).toBeUndefined();
  });
});

describe("applyChosenProvider", () => {
  const run = async (agents: unknown[], provider: string, model: string | null) => {
    const call = vi.fn(async (method: string, _params?: unknown) => (method === "config.get" ? { config: { agents } } : {}));
    await applyChosenProvider(call as never, provider, model);
    return call.mock.calls.find(([method]) => method === "config.patch")![1];
  };

  it("prefers the provider and sets its model, leaving automatic agents alone", async () => {
    expect(await run([{ id: "default", provider: "auto" }], "ollama", "qwen3")).toEqual({
      preferredProvider: "ollama",
      providers: { ollama: { defaultModel: "qwen3" } },
    });
  });

  it("makes a default or plan agent pinned to a model automatic again, and no other agent", async () => {
    const agents = [
      { id: "default", provider: "ollama", model: "old", systemPrompt: "mine" },
      { id: "other", provider: "ollama", model: "old" },
    ];
    expect(await run(agents, "anthropic", null)).toEqual({
      preferredProvider: "anthropic",
      agents: [{ id: "default", provider: "auto", systemPrompt: "mine" }],
    });
  });
});
