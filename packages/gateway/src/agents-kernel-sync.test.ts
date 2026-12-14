import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, mergeConfig } from "@yggdrasil/config";
import { bootstrapKernel, getKernelContext, resetKernelForTest, resetRegistryForTest } from "@yggdrasil/kernel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultGatewayContext } from "./methods.js";
import { invokeGatewayMethod } from "./server.js";

// Delegation and the engine's tool allowlist read the kernel's config, not the gateway's copy.
describe("agents reach the kernel's config", () => {
  let root: string;
  const ids = () => getKernelContext()!.config.agents?.map((a) => a.id);

  beforeEach(async () => {
    resetRegistryForTest();
    resetKernelForTest();
    root = await mkdtemp(join(tmpdir(), "ygg-agents-sync-"));
    vi.stubEnv("YGGDRASIL_HOME", join(root, "home"));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it("has the global ones from the start and the ones created later", async () => {
    const config = mergeConfig(DEFAULT_CONFIG, {});
    await bootstrapKernel({ config, workspaceRoot: root });
    await writeFile(join(root, "yggdrasil.config.json"), "{}");
    await invokeGatewayMethod("agents.create", { id: "shared", scope: "global" }, getKernelContext()!.config, null, root);
    expect(ids()).toContain("shared");

    await invokeGatewayMethod("agents.create", { id: "here", scope: "local" }, mergeConfig(DEFAULT_CONFIG, {}), null, root);
    expect(ids()).toEqual(expect.arrayContaining(["shared", "here"]));

    getKernelContext()!.config.agents = [];
    await createDefaultGatewayContext(mergeConfig(DEFAULT_CONFIG, {}), null, root);
    expect(ids()).toContain("shared");
  });
});
