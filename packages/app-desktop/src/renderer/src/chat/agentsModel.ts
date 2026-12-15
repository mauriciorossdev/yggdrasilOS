/** What the chat's agents panel lists: who is defined, who was started, and what each one is doing. No React. */
import type { ChatState } from "@yggdrasil/ui-kit";
import type { AgentFlow, AgentTeam, PaneAttention } from "../types.js";
import type { TerminalPaneSummary } from "../terminal/terminalPanesStore.js";

export type AgentStatus = "running" | "waiting" | "done" | "failed" | "stopped" | "idle";

export type AgentRow = {
  id: string;
  name: string;
  detail?: string;
  status: AgentStatus;
  /** Indented under the agent that started it. */
  depth?: number;
  /** A terminal the row can bring to front. */
  paneId?: string;
};

export type DefinedGroup = { kind: "flow" | "team" | "project"; title?: string; rows: AgentRow[] };

export type AgentsPanelInput = {
  state: Pick<ChatState, "sessionKey" | "messages" | "delegations" | "approvals" | "agents">;
  panes: TerminalPaneSummary[];
  attention: Record<string, PaneAttention>;
  flow: AgentFlow | null;
  teams: AgentTeam[];
};

type RunInfo = NonNullable<ChatState["messages"][number]["agent"]>;

// Same shape as the handles tasks are addressed to (tool-agents `flowHandles`).
const handle = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

function engineRows(run: RunInfo, depth: number): AgentRow[] {
  const row: AgentRow = { id: `engine-${run.id}`, name: run.name, detail: run.type, status: run.status, depth };
  return [row, ...run.steps.flatMap((step) => (step.kind === "agent" ? engineRows(step.agent, depth + 1) : []))];
}

export function buildAgentsPanel({ state, panes, attention, flow, teams }: AgentsPanelInput) {
  const mine = (key: string) => key === state.sessionKey || key.startsWith(`${state.sessionKey}::sub:`);
  const delegations = state.delegations.filter((d) => mine(d.sessionKey));
  const delegated: AgentRow[] = delegations.map((d) => {
    // A delegated agent asks through the conversation that started it, naming itself.
    const asking = d.status === "running" && state.approvals.some((a) => a.sessionKey === d.sessionKey && a.toolName.startsWith(`${d.agentId} · `));
    return { id: d.id, name: d.agentId, detail: d.task, status: asking ? "waiting" : d.status };
  });
  const conversation = [...state.messages.flatMap((m) => (m.agent ? engineRows(m.agent, 0) : [])), ...delegated];

  const terminals: AgentRow[] = panes.map((pane) => {
    const status = attention[pane.id]?.status;
    return {
      id: pane.id,
      paneId: pane.id,
      name: pane.title,
      detail: pane.command,
      status: status === "working" ? "running" : status === "waiting" || status === "done" ? status : "idle",
    };
  });

  /** A defined agent is busy while a task handed to it is under way. */
  const statusOf = (...names: string[]): AgentStatus => {
    const busy = delegated.find((row) => (row.status === "running" || row.status === "waiting") && names.some((n) => handle(n) === handle(row.name)));
    return busy?.status ?? "idle";
  };
  const nodeRows = (nodes: AgentFlow["nodes"], prefix: string): AgentRow[] =>
    nodes.map((node) => {
      // Tasks name a node by its handle, or the agent it runs when that is its own ("default" is everyone's).
      const own = node.harness.type === "yggdrasil" && node.harness.agentId !== "default" ? node.harness.agentId : "";
      return { id: `${prefix}-${node.id}`, name: node.name, detail: node.harness.type, status: statusOf(node.name, node.id, ...(own ? [own] : [])) };
    });

  const groups: DefinedGroup[] = [
    { kind: "flow", rows: nodeRows(flow?.nodes ?? [], "flow") },
    ...teams.map((team): DefinedGroup => ({ kind: "team", title: team.name, rows: nodeRows(team.nodes, team.id) })),
    { kind: "project", rows: state.agents.map((a) => ({ id: `agent-${a.id}`, name: a.label ?? a.id, status: statusOf(a.id) })) },
  ];

  const working = [...conversation, ...terminals].filter((r) => r.status === "running" || r.status === "waiting").length;
  return { conversation, terminals, defined: groups.filter((g) => g.rows.length > 0), working };
}
