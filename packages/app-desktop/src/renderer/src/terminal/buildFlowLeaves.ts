import type { AgentFlowNode, AgentTeamEdge } from "../types.js";
import type { LeafPane } from "./paneTree.js";
import { nodeHandles, yggdrasilTeamNote } from "./yggdrasilTeam.js";
import { buildLaunchCommand } from "../agentFlow/buildLaunchCommand.js";

/**
 * When `node` has outgoing edges (it's an orchestrator with team members),
 * appends a roster of those members' names/tasks to its initialPrompt.
 * Members spawned in this same batch (Agent Flow's "Load into Terminal") are
 * listed as already live; members that aren't (a saved Team loaded from the
 * Terminal tab spawns only its root, see selectTeamRootNodes) are listed as
 * ones to create with create_pane. Without this, a reloaded/re-materialized
 * orchestrator has zero memory of its team (each `claude` pane is a fresh
 * process/conversation — there's no session-resume unless the node sets
 * continueSession/resumeSession). Only claude/antigravity/omp/copilot nodes
 * have initialPrompt; yggdrasil nodes are excluded (no such field, and edges
 * are only ever populated by auto-capture, which never creates yggdrasil nodes anyway).
 */
function withTeamRosterNote(
  node: AgentFlowNode,
  nodes: AgentFlowNode[],
  edges: AgentTeamEdge[],
  /** Ids of the nodes being spawned as panes in this same batch. */
  spawned: ReadonlySet<string>,
): AgentFlowNode {
  if (node.harness.type === "yggdrasil") return node;

  const childIds = edges.filter((e) => e.from === node.id).map((e) => e.to);
  if (childIds.length === 0) return node;
  const children = childIds.map((cid) => nodes.find((n) => n.id === cid)).filter((n): n is AgentFlowNode => !!n);
  if (children.length === 0) return node;

  const line = (c: AgentFlowNode) => {
    const task = c.harness.initialPrompt;
    const doc = c.specPath ? ` (feature doc: ${c.specPath})` : "";
    return `- ${c.name}: ${task ?? "(no stated task)"}${doc}`;
  };
  // A saved Team loaded from the Terminal tab spawns only its root(s)
  // (selectTeamRootNodes), so its members don't exist yet: telling the root
  // they're "spawned alongside you" made it wait for panes that never came.
  const live = children.filter((c) => spawned.has(c.id));
  const missing = children.filter((c) => !spawned.has(c.id));

  const agy = node.harness.type === "antigravity";
  const note: string[] = [""];
  if (live.length > 0) {
    note.push(
      "",
      "--- Your team (spawned alongside you) ---",
      "These are separate live terminal panes being started in this same batch — not something you need to create:",
      live.map(line).join("\n"),
      "",
      agy
        ? "Coordinate them with the pane tools below (list their live ids first)."
        : "Use write_pane/read_pane to coordinate them directly, or list_panes to confirm their current live ids. " +
            "Only call create_pane if you need members beyond these.",
    );
  }
  if (missing.length > 0) {
    note.push(
      "",
      "--- Your team (not started yet) ---",
      agy
        ? "These members are part of your saved team but have no pane yet, and the pane tools below cannot create one — " +
            "ask the user to start them before handing them work:"
        : "These members are part of your saved team but have no pane yet — create each one with create_pane " +
            '(command "claude", title = the name below, purpose = its role) before handing it work:',
      missing.map(line).join("\n"),
      "",
      agy
        ? "Once they are running, message and read them with the pane tools below."
        : "Use exactly these names as titles so the saved team keeps one node per member. Then use write_pane/read_pane to coordinate them.",
    );
  }

  if (agy) note.push("", AGY_PANE_TOOLS);

  return { ...node, harness: { ...node.harness, initialPrompt: (node.harness.initialPrompt ?? "") + note.join("\n") } };
}

/**
 * Antigravity has no MCP access to the app (it only reads its own global MCP
 * config), so its pane tools are a small CLI (main/panesCli.ts) that calls the
 * pane-control HTTP API the claude `panes` MCP tool proxies to. The app puts
 * its path and the endpoint in the pane's environment (main/terminals.ts).
 */
export const AGY_PANE_TOOLS = [
  "--- Pane tools (shell) ---",
  "You have no panes MCP tools; use these shell commands instead. They only work inside this pane.",
  '- list panes (id + title): node "$YGG_PANE_CLI" list',
  '- message a pane (submitted to it as a prompt): node "$YGG_PANE_CLI" write <pane title or id> <message>',
  '- read a pane\'s output: node "$YGG_PANE_CLI" read <pane title or id> [maxChars]',
  'The message is the rest of the line: no JSON and no quotes needed, e.g. node "$YGG_PANE_CLI" write Agent 2 hola, ¿listo?',
].join("\n");

/**
 * Which nodes a saved Team should actually spawn as real panes on load —
 * used by TerminalContainer.tsx's loadTeam, NOT by AgentFlowView's own
 * "Load into Terminal" (a fresh canvas may deliberately be a flat set of
 * independent agents with no delegation at all; forcing "only the first
 * one" there would silently break that).
 *
 * For a Team, though, spawning every recorded node every time is the wrong
 * model: workers only ever exist because an orchestrator's own conversation
 * called create_pane for them, and a `claude` pane has no session-resume —
 * every reload starts that conversation over from initialPrompt. Recreating
 * N frozen panes and hoping a roster note talks the orchestrator out of
 * duplicating them is fragile. Simpler and more robust: spawn only the
 * root(s) — nodes with outgoing edges (or, for a never-yet-live-run
 * manually-designed team with no edges at all, just the first node, same
 * as a genuine first run) — and let them recreate their team the exact way
 * that's already proven to work.
 */
export function selectTeamRootNodes(nodes: AgentFlowNode[], edges: AgentTeamEdge[]): AgentFlowNode[] {
  let roots: AgentFlowNode[] = [];
  if (edges.length > 0) {
    const childIds = new Set(edges.map((e) => e.to));
    roots = nodes.filter((n) => !childIds.has(n.id));
  }
  if (roots.length === 0 && nodes.length > 0) roots = [nodes[0]!];
  // A yggdrasil node is never created by an orchestrator's create_pane (that only opens a shell or a claude pane),
  // so leaving it out would mean it never exists: it always gets its own pane.
  const own = new Set(roots.map((n) => n.id));
  return nodes.filter((n) => own.has(n.id) || n.harness.type === "yggdrasil");
}

/**
 * Pure per-node leaf builder shared by AgentFlowView's "Load into Terminal"
 * and the Terminal tab's saved-Team loader (TerminalContainer.tsx) — both
 * turn a set of AgentFlowNodes into terminal panes the same way, so the
 * command-resolution logic (yggdrasil vs claude/antigravity/omp/copilot) lives here
 * once instead of twice. `edges` is optional (plain Agent Flow canvases with
 * no orchestrator relationships pass none) — see withTeamRosterNote above.
 *
 * `nodes` controls what actually gets spawned as a leaf (e.g. just the
 * root(s) selected by selectTeamRootNodes). `allNodes` (defaults to `nodes`)
 * is only for withTeamRosterNote's child name/task lookup — a root's
 * children live in the full saved roster even though they're not being
 * spawned directly here, so that lookup needs the full list, not just
 * whatever subset is actually being turned into panes this call.
 */
export function buildFlowLeaves(
  nodes: AgentFlowNode[],
  projectPath: string | null,
  edges: AgentTeamEdge[] = [],
  allNodes: AgentFlowNode[] = nodes,
  /** Folder per node id for nodes that run in their own worktree (nodeWorktrees.ts); the rest use the project folder. */
  cwdByNode: Map<string, string> = new Map(),
): { leaves: LeafPane[]; nodeIdToLeafId: Map<string, string> } {
  const projectCwd = projectPath ?? ".";
  const nodeIdToLeafId = new Map<string, string>(nodes.map((node) => [node.id, crypto.randomUUID()]));
  const spawned = new Set(nodes.map((n) => n.id));
  // What each yggdrasil pane is called for its teammates (invoke_agent's agentId), unique within this batch.
  const handles = nodeHandles(nodes);

  const leaves: LeafPane[] = nodes.map((node) => {
    const id = nodeIdToLeafId.get(node.id)!;
    const cwd = cwdByNode.get(node.id) ?? projectCwd;
    if (node.harness.type === "yggdrasil") {
      // Its teammates (who they are, how to reach them) join the node's own context, which the TUI sends as --system.
      const teamNote = yggdrasilTeamNote(node, handles, allNodes, edges);
      const withTeam: AgentFlowNode =
        teamNote && node.harness.type === "yggdrasil"
          ? { ...node, harness: { ...node.harness, initialPrompt: [node.harness.initialPrompt?.trim(), teamNote].filter(Boolean).join("\n\n") } }
          : node;
      const { args: launchArgs } = buildLaunchCommand(withTeam);
      const args = [...(launchArgs ?? []), "--node", handles.get(node.id) ?? "node"];
      // Assigned up front (not left for the TUI to mint internally) so
      // this pane's real conversation is always resolvable via
      // sessions.get — Delegate (TerminalPane.tsx) needs a known
      // sessionKey to fetch the clean, untruncated, un-markdown'd last
      // reply instead of screen-scraping the viewport.
      return {
        type: "leaf",
        id,
        title: node.name,
        cwd,
        // No agent chosen = the built-in default agent (config/index.ts), so a bare node still opens a TUI.
        yggdrasilAgentId: node.harness.agentId || "default",
        args,
        // The task, for the pane's Send task button. The node's context goes to the TUI as --system (args), never here.
        initialPrompt: node.harness.task,
        flowNodeId: node.id,
        // A stable key per node when it should reopen its conversation: the TUI joins it
        // and hydrates whatever history the gateway still has for it.
        sessionKey: node.harness.continueSession
          ? `tui:default:desktop-node-${node.id}`
          : `tui:default:desktop-${crypto.randomUUID()}`,
      };
    }
    const rostered = withTeamRosterNote(node, allNodes, edges, spawned);
    const { command, args, initialPromptFlag, env } = buildLaunchCommand(rostered);
    return {
      type: "leaf",
      id,
      title: node.name,
      cwd,
      command,
      args,
      env,
      flowNodeId: node.id,
      initialPrompt: rostered.harness.initialPrompt,
      initialPromptFlag,
      claudeUserMcp: rostered.harness.type === "claude" ? rostered.harness.userMcp : undefined,
      specPath: node.specPath,
    };
  });

  return { leaves, nodeIdToLeafId };
}
