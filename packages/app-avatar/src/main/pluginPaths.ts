/** The folder an install of this app loads its plugins from. */
const APP_PLUGINS = /node_modules[\\/]@yggdrasil$/;

/**
 * The plugin paths with the app's own entry pointing at where it is now. The config is written once,
 * and the app can move afterwards (from Downloads to Applications, or from a development tree to an
 * installed copy). Paths added by hand stay.
 */
export function currentPluginPaths(paths: string[], appDir: string): string[] {
  const kept = paths.filter((path) => path !== appDir && !APP_PLUGINS.test(path));
  return [appDir, ...kept];
}
