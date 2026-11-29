/**
 * An error the user can read: the window translates `code` (renderer i18n `catalog.err.<code>`) with `params`. The
 * English message stays for logs and tests.
 */
export class CatalogError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(message);
    this.name = "CatalogError";
  }
}
