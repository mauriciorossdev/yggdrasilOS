import { PLUGIN_ID_RE } from "./plugins.js";

export type CatalogLink = { kind: "complemento" | "theme"; id: string };

/**
 * The item of a `yggdrasil://catalog/<id>` (complemento) or `yggdrasil://catalog/theme/<id>` link, or null when the
 * link is anything else. Web pages can trigger these links, so only a plain id is accepted; the link only opens the
 * Catalog on that item and never installs or applies anything.
 */
export function catalogLinkFromUrl(url: URL): CatalogLink | null {
  if (url.protocol !== "yggdrasil:" || url.hostname !== "catalog") return null;
  const segments = url.pathname.split("/").filter(Boolean);
  const kind = segments.length === 2 && segments[0] === "theme" ? "theme" : segments.length === 1 ? "complemento" : null;
  const id = segments.at(-1) ?? "";
  return kind && PLUGIN_ID_RE.test(id) ? { kind, id } : null;
}
