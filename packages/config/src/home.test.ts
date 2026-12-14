import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveGlobalAgentsPath } from "./global-agents.js";
import { resolveGlobalProvidersPath } from "./global-providers.js";

describe("YGGDRASIL_HOME", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("moves the shared agents and providers", () => {
    vi.stubEnv("YGGDRASIL_HOME", join("tmp", "ygg"));
    expect(resolveGlobalAgentsPath()).toBe(join("tmp", "ygg", "agents.json"));
    expect(resolveGlobalProvidersPath()).toBe(join("tmp", "ygg", "providers.json"));
  });
});
