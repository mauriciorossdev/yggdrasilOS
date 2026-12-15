// The Agent Flow canvas as data: what a flow looks like and how each event changes it. No React here.

import type { AgentFlow, AgentFlowAutoCapturePayload, AgentFlowEdge, AgentFlowNode, AgentTeam, AgentTeamEdge } from "../types.js";

export function emptyFlow(): AgentFlow {
  return { version: 1, name: "Default Flow", nodes: [], edges: [], supervisor: { type: "human" }, updatedAt: Date.now() };
}

// Excludes `updatedAt` — the only derived/timestamp field on AgentFlow, reset
// to Date.now() by save()/openTeam()/emptyFlow() every time, so including it
// would make every fresh load or clean save register as "dirty" the instant
// something else touches the clock — and `teamId`, which only records where a
// later "Save as Team" goes.
export function snapshotFlow(flow: AgentFlow | null): string | null {
  if (!flow) return null;
  const { updatedAt: _updatedAt, teamId: _teamId, ...rest } = flow;
  return JSON.stringify(rest);
}

// Staggered grid so successive "+ Add Node" clicks don't stack new boxes
// directly on top of each other on the canvas.
const GRID_COLS = 3;
const GRID_STEP_X = 320;
const GRID_STEP_Y = 260;

export function newNode(index: number): AgentFlowNode {
  return {
    id: crypto.randomUUID(),
    name: `Agent ${index + 1}`,
    position: { x: (index % GRID_COLS) * GRID_STEP_X, y: Math.floor(index / GRID_COLS) * GRID_STEP_Y },
    harness: { type: "yggdrasil", agentId: "" },
  };
}

// Live counterpart to buildFlowLeaves.ts's withTeamRosterNote — that one
// builds the same kind of note fresh, in-memory, only at Team-reload launch
// time. This persists it directly into the spawning node's own stored
// initialPrompt as each child actually appears, one line at a time, so it
// shows up in NodeConfigDrawer and survives a "Save Flow".
const TEAM_ROSTER_MARKER = "--- Your team (spawned by you) ---";

export function appendRosterLine(initialPrompt: string | undefined, childName: string, task: string): string {
  const line = `- ${childName}: ${task || "(no stated task)"}`;
  const base = initialPrompt ?? "";
  if (base.includes(TEAM_ROSTER_MARKER)) return `${base}\n${line}`;
  return [base, TEAM_ROSTER_MARKER, line].filter((s) => s !== "").join("\n");
}

/**
 * An agent spawned by another one shows up as its own node, connected from the spawner. `aliases` maps a live pane id
 * to the node it turned out to be (filled here, read by connectCommunication's caller).
 */
export function applyAutoCapture(
  current: AgentFlow,
  { node, source }: AgentFlowAutoCapturePayload,
  aliases: Map<string, string>,
): AgentFlow {
  const nodes = [...current.nodes];
  const edges = [...current.edges];

  // Same alias translation as useFlowLiveEvents does for messages — if the source
  // pane is itself an already-aliased node (e.g. Backend Engineer,
  // matched to an existing placeholder when IT was captured), its own
  // real pane id still won't match its canvas node's id here without
  // this, silently spawning a duplicate "Backend Engineer" stub the
  // moment it creates a sub-agent of its own.
  const resolvedSourceId = source ? (aliases.get(source.id) ?? source.id) : undefined;
  let sourceNode = resolvedSourceId ? nodes.find((n) => n.id === resolvedSourceId) : undefined;
  if (source && !sourceNode) {
    sourceNode = {
      id: resolvedSourceId!,
      name: source.name,
      position: {
        x: (nodes.length % GRID_COLS) * GRID_STEP_X,
        y: Math.floor(nodes.length / GRID_COLS) * GRID_STEP_Y,
      },
      harness: { type: "claude" },
    };
    nodes.push(sourceNode);
  }

  // A live pane's id is always fresh (paneControlServer.ts mints a
  // new one per create_pane call) — it never matches a node the role
  // picker (AgentTemplatePicker → addRoleNode) already placed for
  // the same role, so id-based dedup alone would double up every
  // node an orchestrator was told to "instantiate" after already
  // being sketched out by hand. Same-source + same-name is the
  // matching key instead — a real pane an orchestrator creates for a
  // role already sketched on the canvas is treated as that node
  // actually showing up live, not a second one.
  // Whitespace-insensitive like agentTeams.ts's roleKey — main may also
  // have already resolved node.id to an existing same-role node, so an
  // exact id hit counts too (never push a second node with that id).
  const nameKey = (n: string) => n.replace(/\s+/g, "").toLowerCase();
  const existingChild =
    nodes.find((n) => n.id === node.id) ??
    (sourceNode
      ? nodes.find(
          (n) =>
            edges.some((e) => e.from === sourceNode!.id && e.to === n.id) &&
            nameKey(n.name) === nameKey(node.name),
        )
      : undefined);
  if (existingChild) {
    if (existingChild.id !== node.id) aliases.set(node.id, existingChild.id);
    return { ...current, nodes, edges };
  }

  // Stack same-source siblings vertically instead of stacking them
  // directly on top of each other when one orchestrator spawns
  // several in a row.
  const siblingCount = sourceNode ? edges.filter((e) => e.from === sourceNode!.id).length : 0;
  const position = sourceNode
    ? { x: sourceNode.position.x + GRID_STEP_X, y: sourceNode.position.y + siblingCount * GRID_STEP_Y }
    : {
        x: (nodes.length % GRID_COLS) * GRID_STEP_X,
        y: Math.floor(nodes.length / GRID_COLS) * GRID_STEP_Y,
      };

  nodes.push({
    id: node.id,
    name: node.name,
    position,
    harness: { type: "claude", initialPrompt: node.initialPrompt },
  });

  if (sourceNode) {
    edges.push({ id: crypto.randomUUID(), from: sourceNode.id, to: node.id });

    // The spawning node's own initial prompt keeps a running roster
    // of everyone it's created — meaningless for a yggdrasil node
    // (its prompt comes from the agent's own config, not a per-node
    // field), so skipped there.
    if (sourceNode.harness.type !== "yggdrasil") {
      const sourceIndex = nodes.findIndex((n) => n.id === sourceNode!.id);
      nodes[sourceIndex] = {
        ...sourceNode,
        harness: {
          ...sourceNode.harness,
          initialPrompt: appendRosterLine(sourceNode.harness.initialPrompt, node.name, node.initialPrompt),
        },
      };
    }
  }

  return { ...current, nodes, edges };
}

/** Two panes talked: the edge that should light up, drawing it first if both are on the canvas without one. */
export function connectCommunication(current: AgentFlow, from: string, to: string): { flow: AgentFlow; edgeId: string | null } {
  const existing = current.edges.find((e) => (e.from === from && e.to === to) || (e.from === to && e.to === from));
  if (existing) {
    return { flow: current, edgeId: existing.id };
  }

  if (!current.nodes.some((n) => n.id === from) || !current.nodes.some((n) => n.id === to)) return { flow: current, edgeId: null };

  const newEdge: AgentFlowEdge = { id: crypto.randomUUID(), from, to };
  return { flow: { ...current, edges: [...current.edges, newEdge] }, edgeId: newEdge.id };
}

/** Adds a node for `role` under `sourceId`, unless that source already has one. */
export function addRoleNode(current: AgentFlow, sourceId: string, role: { label: string; prompt: string }): AgentFlow {
  const source = current.nodes.find((n) => n.id === sourceId);
  if (!source) return current;

  const alreadyExists = current.edges.some(
    (e) => e.from === source.id && current.nodes.find((n) => n.id === e.to)?.name === role.label,
  );
  if (alreadyExists) return current;

  const siblingCount = current.edges.filter((e) => e.from === source.id).length;
  const position = { x: source.position.x + GRID_STEP_X, y: source.position.y + siblingCount * GRID_STEP_Y };
  const childId = crypto.randomUUID();

  return {
    ...current,
    nodes: [
      ...current.nodes,
      // The role template is a persona/identity description ("you are
      // a Senior Backend Engineer, responsible for...") — it belongs in
      // systemPromptAppend (--append-system-prompt), not initialPrompt.
      // initialPrompt is what "Start Task" literally types as the
      // pane's first message; setting it to the raw role block sent the
      // whole persona description AS the task, with no actual ask in
      // it — the agent (correctly) had nothing to do but ask what the
      // task even was. Leaving initialPrompt unset also means "Start
      // Task" simply doesn't show until someone gives this node a real
      // task, same as any other freshly added node.
      // A node made from a yggdrasil node is a yggdrasil node too (default agent; the role goes in its prompt, which has
      // no system-prompt field to take it).
      {
        id: childId,
        name: role.label,
        position,
        harness:
          source.harness.type === "yggdrasil"
            ? { type: "yggdrasil", agentId: "", initialPrompt: role.prompt }
            : { type: "claude", systemPromptAppend: role.prompt },
      },
    ],
    edges: [...current.edges, { id: crypto.randomUUID(), from: source.id, to: childId }],
  };
}

/** Undoes addRoleNode: removes the node `sourceId` has for that role (named like it, connected from it), with its connections. Same object when there is none. */
export function removeRoleNode(current: AgentFlow, sourceId: string, label: string): AgentFlow {
  const child = current.nodes.find(
    (n) => n.name === label && current.edges.some((e) => e.from === sourceId && e.to === n.id),
  );
  return child ? removeNodeFromFlow(current, child.id) : current;
}

/** Removes a node and every connection that touched it, so none is left pointing at a node that no longer exists. */
export function removeNodeFromFlow(current: AgentFlow, id: string): AgentFlow {
  return { ...current, nodes: current.nodes.filter((n) => n.id !== id), edges: current.edges.filter((e) => e.from !== id && e.to !== id) };
}

/** Drops connections whose node is gone (flows saved before removeNodeFromFlow existed carry them). Same object when there are none. */
export function pruneDanglingEdges(current: AgentFlow): AgentFlow {
  const ids = new Set(current.nodes.map((n) => n.id));
  const edges = current.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  return edges.length === current.edges.length ? current : { ...current, edges };
}

/** Clears every reference to a deleted agent, the way a fresh yggdrasil node starts out. */
export function forgetAgent(current: AgentFlow, id: string): AgentFlow {
  return {
    ...current,
    nodes: current.nodes.map((n) =>
      n.harness.type === "yggdrasil" && n.harness.agentId === id
        ? { ...n, harness: { type: "yggdrasil", agentId: "" } }
        : n,
    ),
    supervisor:
      current.supervisor.type === "yggdrasil" && current.supervisor.agentId === id
        ? { ...current.supervisor, agentId: undefined }
        : current.supervisor,
  };
}

/**
 * The connections a team keeps from the canvas. Without them, re-creating the team's members adds a second copy of
 * each: a role is recognized by who it hangs from (agentTeams.ts).
 */
export function teamEdges(flow: AgentFlow): AgentTeamEdge[] {
  const ids = new Set(flow.nodes.map((n) => n.id));
  const edges = new Map<string, AgentTeamEdge>();
  for (const { from, to, label } of flow.edges) {
    const key = `${from}>${to}`;
    if (!ids.has(from) || !ids.has(to) || edges.get(key)?.label) continue;
    edges.set(key, label ? { from, to, label } : { from, to });
  }
  return [...edges.values()];
}

const teamNameKey = (name: string) => name.trim().toLowerCase();

/**
 * Which team "Save as Team" writes to. The team the flow is linked to, while the name is still that team's. Another
 * team already using the name comes back in `replaces`, for the user to confirm. Otherwise no id: a new team (typing
 * a new name on an opened team makes a copy and leaves the original).
 */
export function teamSaveTarget(teams: AgentTeam[], linkedId: string | undefined, name: string): { id?: string; replaces?: AgentTeam } {
  const sameName = (team: AgentTeam) => teamNameKey(team.name) === teamNameKey(name);
  if (teams.some((team) => team.id === linkedId && sameName(team))) return { id: linkedId, replaces: undefined };
  const taken = teams.find(sameName);
  return { id: taken?.id, replaces: taken };
}

/** A node an agent added to the saved flow (`agentflow.changed`), put on the canvas next to what is there. */
export function applyAgentAdded(flow: AgentFlow, node: AgentFlowNode, edge?: AgentFlowEdge): AgentFlow {
  if (flow.nodes.some((n) => n.id === node.id)) return flow;
  const linked = edge && flow.nodes.some((n) => n.id === edge.from);
  return { ...flow, nodes: [...flow.nodes, node], edges: linked ? [...flow.edges, edge] : flow.edges };
}
