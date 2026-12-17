/**
 * Assistant names worth suggesting. Measured with the system's voices (8 per language) through the
 * hands-free detector and Parakeet, 2026-12-17: each was recognized alone at least 15 of 16 times and
 * at the start of a request 22 of 24, and nothing without the name set it off. The table is in
 * notes/features/avatar-setup-inicial.md.
 */
export const SUGGESTED_NAMES: Record<"es" | "en", string[]> = {
  es: ["Casandra", "Marcelo", "Patricio", "Horacio", "Victoria"],
  en: ["Cassandra", "Marcus", "Oscar", "Ramona", "Nova"],
};
