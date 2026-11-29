import type { CatalogEntry } from "../types.js";

/** Entries of one category (empty = all) whose name, category or description has every word typed. */
export function filterCatalog(entries: CatalogEntry[], query: string, category: string): CatalogEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (category && e.category !== category) return false;
    const text = `${e.name} ${e.category} ${e.description}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The catalogue writes line breaks as the two characters "\n" and appends examples meant for the model. */
export function readableDescription(description: string): string {
  return description.split("<example>")[0]!.replace(/\\n/g, "\n").trim();
}
