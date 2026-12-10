/**
 * A complemento frame may only ever load its own `ygg-plugin:` documents.
 * Without this, `location.href = "https://…"` (or a link / form) inside the
 * sandboxed iframe leaves the sandbox: `connect-src 'none'` only covers
 * fetch/XHR, so data could be sent out in a URL without declaring `net`.
 */
export function isBlockedPluginNavigation(frameUrl: string, targetUrl: string): boolean {
  if (!frameUrl.startsWith("ygg-plugin:")) return false;
  return !targetUrl.startsWith("ygg-plugin:");
}
