/** Name lookup for the desktop's projects and panes, as a person says them. */

export type Named = { id: string; name: string };
export type Pane = { id: string; title?: string };

/** Desktop views `desktop_show` can switch to. */
export const DESKTOP_VIEWS = [
  "chat",
  "terminal",
  "documents",
  "browser",
  "dashboard",
  "agentFlow",
  "worktrees",
  "workflows",
  "studio",
  "repository",
  "files",
] as const;

/** Exact id or name, else the one candidate that contains the text. Never guesses between several. */
export function matchByName<T>(items: T[], query: string, id: (item: T) => string, name: (item: T) => string, what: string): T {
  const wanted = query.trim().toLowerCase();
  const byId = items.find((item) => id(item).toLowerCase() === wanted);
  if (byId) return byId;
  const exact = items.filter((item) => name(item).trim().toLowerCase() === wanted);
  const found = exact.length ? exact : wanted ? items.filter((item) => name(item).toLowerCase().includes(wanted)) : [];
  if (found.length === 1) return found[0]!;
  const options = (found.length ? found : items).map(name).join(", ") || "none";
  throw new Error(`${found.length ? `More than one ${what} matches` : `No ${what} called`} "${query}". Ask which one: ${options}`);
}

export function matchPane<T extends Pane>(panes: T[], query: string): T {
  return matchByName(panes, query, (p) => p.id, (p) => p.title ?? p.id, "pane");
}

/** The open project meant by `query`; without one, only when a single project is open. */
export function matchOpenProject(projects: Named[], openIds: string[], query: string | undefined): Named {
  const open = openIds.map((id) => projects.find((p) => p.id === id) ?? { id, name: id });
  if (query?.trim()) return matchByName(open, query, (p) => p.id, (p) => p.name, "open project");
  if (open.length === 1) return open[0]!;
  if (!open.length) throw new Error("No project is open in the desktop. Use desktop_open_project first.");
  throw new Error(`Several projects are open. Say which one: ${open.map((p) => p.name).join(", ")}`);
}
