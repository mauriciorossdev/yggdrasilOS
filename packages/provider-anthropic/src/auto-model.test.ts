import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, resolveAgentModel } from "@yggdrasil/config";
import { createAnthropicProvider, DEFAULT_ANTHROPIC_MODEL } from "./provider.js";

// @yggdrasil/config can't import this package, so it repeats the model id: this keeps the two in step.
describe("automatic agents on Anthropic", () => {
  it("get this package's default model", async () => {
    const provider = createAnthropicProvider({ globalConfig: { providers: { anthropic: { apiKey: "key" } } } });
    const used = await resolveAgentModel(DEFAULT_CONFIG, { id: "default" }, (id) =>
      id === "anthropic" ? { resolveApiKey: async () => "key" } : undefined,
    );
    expect(used).toEqual({ provider: provider.id, model: DEFAULT_ANTHROPIC_MODEL });
  });
});
