import { describe, expect, it } from "vitest";
import { isChatModel } from "./client.js";

const model = (name: string, over: { capabilities?: string[]; family?: string } = {}) => ({
  name,
  model: name,
  size: 1,
  capabilities: over.capabilities,
  details: { family: over.family },
});

describe("isChatModel", () => {
  it("trusts what Ollama says a model can do", () => {
    expect(isChatModel(model("nomic-embed-text:latest", { capabilities: ["embedding"] }))).toBe(false);
    expect(isChatModel(model("qwen:9b", { capabilities: ["completion", "tools"] }))).toBe(true);
    expect(isChatModel(model("odd-embed-chat", { capabilities: ["completion"] }))).toBe(true);
  });

  it("recognises embedding models on an Ollama that doesn't say", () => {
    for (const name of ["nomic-embed-text", "mxbai-embed-large", "all-minilm:22m", "bge-m3", "library/bge-large"]) {
      expect(isChatModel(model(name)), name).toBe(false);
    }
    expect(isChatModel(model("custom", { family: "bert" }))).toBe(false);
    expect(isChatModel(model("llama3.2", { family: "llama" }))).toBe(true);
  });
});
