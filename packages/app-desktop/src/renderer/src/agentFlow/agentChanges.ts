import { snapshotFlow } from "./flowModel.js";
import type { AgentFlow } from "../types.js";

// Which canvas states differ from the saved flow only because running agents drew on it
// (auto-captured panes and their messages). Quitting doesn't ask about those; once the
// user edits the flow, it does.

const REMEMBERED = 20;

export function createAgentChanges() {
  const seen = new Set<string>();
  const isOnlyAgents = (flow: AgentFlow | null): boolean => {
    const snapshot = snapshotFlow(flow);
    return snapshot !== null && seen.has(snapshot);
  };
  return {
    isOnlyAgents,
    /** Call with the flow before and after a change made by agents. */
    record(before: AgentFlow | null, after: AgentFlow | null, savedSnapshot: string | null): void {
      if (before === after) return;
      // On top of the user's own unsaved edits it stays something to ask about.
      if (snapshotFlow(before) !== savedSnapshot && !isOnlyAgents(before)) return;
      const snapshot = snapshotFlow(after);
      if (snapshot === null) return;
      seen.add(snapshot);
      if (seen.size > REMEMBERED) seen.delete(seen.values().next().value!);
    },
  };
}
