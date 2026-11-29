import type { MessageKey } from "../i18n/index.js";
import { enCatalog } from "../i18n/en.catalog.js";
import type { CatalogFailure } from "../types.js";

/** The failure in the user's language when main said which one it is; its own message otherwise. */
export function errorText(failure: CatalogFailure, t: (key: MessageKey, vars?: Record<string, string | number>) => string): string {
  const key = `catalog.err.${failure.code ?? ""}`;
  return key in enCatalog ? t(key as MessageKey, failure.params) : failure.error;
}
