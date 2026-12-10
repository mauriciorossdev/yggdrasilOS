import type { AgentFlowNode, AgentTeamEdge } from "../types.js";

/** What the node's pane is called for its teammates: a short slug of its name, unique among the flow's yggdrasil nodes. */
export function nodeHandles(nodes: AgentFlowNode[]): Map<string, string> {
  const handles = new Map<string, string>();
  const taken = new Set<string>();
  for (const node of nodes) {
    if (node.harness.type !== "yggdrasil") continue;
    const base =
      node.name
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "node";
    let handle = base;
    for (let n = 2; taken.has(handle); n++) handle = `${base}-${n}`;
    taken.add(handle);
    handles.set(node.id, handle);
  }
  return handles;
}

/** One line on what a teammate does: its task, else the first line of its context that is not a "--- Role ---" header. */
function blurb(node: AgentFlowNode): string {
  if (node.harness.type !== "yggdrasil") return "";
  const source = node.harness.task?.trim() || node.harness.initialPrompt || "";
  const line = source.split("\n").map((l) => l.trim()).find((l) => l && !/^---.*---$/.test(l)) ?? "";
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}

/**
 * Context for a yggdrasil node that has neighbours in the flow: who they are and how to reach them. Without it the
 * model has no way to know whom it can talk to and invents tools. The nodes at the other end of an edge, in either
 * direction, that also run in a pane here (`handles`). Empty when the node has none.
 */
export function yggdrasilTeamNote(
  node: AgentFlowNode,
  handles: ReadonlyMap<string, string>,
  nodes: AgentFlowNode[],
  edges: AgentTeamEdge[],
): string {
  const mine = handles.get(node.id);
  if (!mine) return "";
  const lines: string[] = [];
  const seen = new Set<string>();
  const add = (otherId: string, relation: string) => {
    const handle = handles.get(otherId);
    const other = nodes.find((n) => n.id === otherId);
    if (!handle || !other || otherId === node.id || seen.has(otherId)) return;
    seen.add(otherId);
    const what = blurb(other);
    lines.push(`- ${handle} (${relation})${what ? `: ${what}` : ""}`);
  };
  for (const e of edges) if (e.from === node.id) add(e.to, "you lead");
  for (const e of edges) if (e.to === node.id) add(e.from, "leads you");
  if (lines.length === 0) return "";
  return [
    "--- Your team ---",
    `You are "${mine}", one of several agents in this team, each in its own terminal pane.`,
    "To talk to a teammate or hand them work, call the invoke_agent tool with agentId set to their handle below and message set to what you want. It types your message into their pane and returns their reply.",
    "Only these handles work; do not invent tools or handles.",
    ...lines,
  ].join("\n");
}
