import { PLUGIN_ID_RE } from "./plugins.js";

/**
 * The complemento id of a `yggdrasil://catalog/<id>` link, or null when the link is anything else. Web pages can
 * trigger these links, so only a plain complemento id is accepted; the link only opens the Catalog on that item and
 * never installs anything.
 */
export function catalogIdFromUrl(url: URL): string | null {
  if (url.protocol !== "yggdrasil:" || url.hostname !== "catalog") return null;
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length !== 1) return null;
  const id = segments[0]!;
  return PLUGIN_ID_RE.test(id) ? id : null;
}
