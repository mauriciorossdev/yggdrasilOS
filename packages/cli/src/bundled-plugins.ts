import type { YggdrasilConfig } from "@yggdrasil/config";

/**
 * The installable package (scripts/pack-cli.mjs) carries its own harness, providers and tools, and says where they are.
 * Added last, so a project's plugin with the same id wins, and only in memory: the config file never gets the path.
 * The desktop app and the gateway image don't set the variable.
 */
export function withBundledPlugins(config: YggdrasilConfig, dir = process.env.YGGDRASIL_BUNDLED_PLUGINS): YggdrasilConfig {
  if (!dir?.trim()) return config;
  const load = config.plugins?.load;
  return { ...config, plugins: { ...config.plugins, load: { ...load, paths: [...(load?.paths ?? []), dir] } } };
}
