import { describe, expect, it } from "vitest";
import type { YggdrasilConfig } from "@yggdrasil/config";
import { withBundledPlugins } from "./bundled-plugins.js";
import { initProvider, localOllamaModel } from "./init-provider.js";

const ollama = (...names: string[]) =>
  (async () => Response.json({ models: names.map((name) => ({ name })) })) as unknown as typeof fetch;
const nobody = (async () => {
  throw new Error("refused");
}) as unknown as typeof fetch;

describe("withBundledPlugins", () => {
  const config = { plugins: { load: { paths: ["mine"] }, disabled: ["x"] } } as unknown as YggdrasilConfig;

  it("adds the package's plugins after the project's own, without touching the original", () => {
    const out = withBundledPlugins(config, "/pkg/plugins");
    expect(out.plugins?.load?.paths).toEqual(["mine", "/pkg/plugins"]);
    expect(out.plugins?.disabled).toEqual(["x"]);
    expect(config.plugins?.load?.paths).toEqual(["mine"]);
  });

  it("changes nothing when not installed from the package", () => {
    expect(withBundledPlugins(config, undefined)).toBe(config);
  });
});

describe("initProvider", () => {
  const empty = {} as YggdrasilConfig;

  it("skips embedding and cloud models", async () => {
    expect(await localOllamaModel(ollama("nomic-embed-text:latest", "gemma4:31b-cloud", "qwen3.5:9b"))).toBe("qwen3.5:9b");
    expect(await localOllamaModel(nobody)).toBeUndefined();
  });

  it("prefers Anthropic, then a local Ollama model, then OpenAI, and says when there is nothing", async () => {
    expect(await initProvider(empty, { ANTHROPIC_API_KEY: "k" }, ollama("m"))).toEqual({ message: expect.stringContaining("Anthropic") });
    expect((await initProvider(empty, { OPENAI_API_KEY: "k" }, ollama("m"))).ollamaModel).toBe("m");
    expect((await initProvider(empty, { OPENAI_API_KEY: "k" }, ollama("nomic-embed-text"))).message).toContain("OpenAI");
    expect((await initProvider(empty, {}, nobody)).message).toContain("No AI provider");
  });
});
