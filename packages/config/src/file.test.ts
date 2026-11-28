import { describe, it, expect, vi } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readConfigFile, readEffectiveConfig, writeConfigFile } from "./file.js";
import { readGlobalProviders, readPreferredProvider, writeGlobalProviders, writePreferredProvider } from "./global-providers.js";

vi.mock("node:os", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:os")>();
  return { ...actual, homedir: () => process.env.YGG_TEST_HOME ?? actual.homedir() };
});

describe("config file I/O", () => {
  it("writes and reads merged config", async () => {
    const root = await mkdtemp(join(tmpdir(), "ygg-cfg-"));
    await writeConfigFile(root, {
      agents: [{ id: "default", provider: "builtin", model: "echo" }],
      harness: { policy: "auto" },
    });

    const { config, exists } = await readConfigFile(root);
    expect(exists).toBe(true);
    expect(config.agents?.[0]?.model).toBe("echo");

    const raw = JSON.parse(await readFile(join(root, "yggdrasil.config.json"), "utf8")) as {
      agents: Array<{ model: string }>;
    };
    expect(raw.agents[0]?.model).toBe("echo");
  });
});

describe("the preferred provider", () => {
  it("is global, survives provider saves and is never written into a project", async () => {
    process.env.YGG_TEST_HOME = await mkdtemp(join(tmpdir(), "ygg-home-"));
    try {
      await writePreferredProvider("ollama");
      await writeGlobalProviders({ ollama: { defaultModel: "qwen3" } });
      expect(await readPreferredProvider()).toBe("ollama");

      const root = await mkdtemp(join(tmpdir(), "ygg-cfg-"));
      const { config } = await readEffectiveConfig(root);
      expect(config.preferredProvider).toBe("ollama");
      await writeConfigFile(root, { ...config });
      expect(await readFile(join(root, "yggdrasil.config.json"), "utf8")).not.toContain("preferredProvider");

      await writePreferredProvider("");
      expect(await readPreferredProvider()).toBeUndefined();
      expect(await readGlobalProviders()).toEqual({ ollama: { defaultModel: "qwen3" } });
    } finally {
      delete process.env.YGG_TEST_HOME;
    }
  });
});
