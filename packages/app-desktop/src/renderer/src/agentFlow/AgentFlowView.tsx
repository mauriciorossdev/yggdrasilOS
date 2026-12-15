import { useUnsaved } from "../unsaved/registry.js";
import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "../i18n/index.js";
import type { AgentFlow, AgentFlowEdge, AgentFlowNode, AgentInfo, AgentTeam } from "../types.js";
import { AgentFlowCanvas } from "./AgentFlowCanvas.js";
import { NodeConfigDrawer } from "./NodeConfigDrawer.js";
import { SupervisorPanel } from "./SupervisorPanel.js";
import { ConnectionsPanel } from "./ConnectionsPanel.js";
import { UnsavedChangesModal } from "./UnsavedChangesModal.js";
import { requestLoadFlow } from "../terminal/terminalBridge.js";
import { requestTerminalTab } from "../chat/mainTabsBridge.js";
import { buildFlowLinks, setFlowLinks } from "../terminal/flowLinks.js";
import { buildFlowLeaves } from "../terminal/buildFlowLeaves.js";
import { createNodeWorktrees } from "../worktrees/nodeWorktrees.js";
import { AgentFlowToolbar } from "./AgentFlowToolbar.js";
import { addRoleNode, applyAgentAdded, emptyFlow, forgetAgent, newNode, pruneDanglingEdges, removeNodeFromFlow, removeRoleNode, snapshotFlow, teamEdges, teamSaveTarget } from "./flowModel.js";
import { useFlowLiveEvents } from "./useFlowLiveEvents.js";
import { createAgentChanges } from "./agentChanges.js";
import { useFlowRun } from "./useFlowRun.js";

// Not wired up to anything useful yet — hidden until it is, kept in code
// rather than deleted since useFlowRun's runFlow()/canRunFlow still work.
const SHOW_RUN_FLOW = false;

export function AgentFlowView() {
  const { call, onEvent } = useGateway();
  const { t } = useI18n();
  const [flow, setFlow] = useState<AgentFlow | null>(null);
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [teams, setTeams] = useState<AgentTeam[]>([]);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Snapshot of the last loaded/saved flow (see snapshotFlow) — compared
  // against the live `flow` to decide if "+ New Agent Flow"/"Open Team ▾"
  // need to confirm before replacing the canvas. A ref, not state: read
  // on-demand at click time, doesn't need its own re-render.
  const savedSnapshotRef = useRef<string | null>(null);
  // Presence (not null) is what shows UnsavedChangesModal — holds the action
  // to run once the user picks Save or Discard.
  const [pendingProceed, setPendingProceed] = useState<(() => void) | null>(null);
  const [unsavedModalSaving, setUnsavedModalSaving] = useState(false);
  const [unsavedModalError, setUnsavedModalError] = useState<string | null>(null);

  const { runningNodeIds, running, canRunFlow, runFlow } = useFlowRun({ call, onEvent, t, flow, projectPath, setError });

  useEffect(() => {
    void window.yggdrasil.agentFlow.get().then((loaded) => {
      const initial = loaded ? pruneDanglingEdges(loaded) : emptyFlow();
      setFlow(initial);
      savedSnapshotRef.current = snapshotFlow(initial);
    });
  }, []);

  const agentChangesRef = useRef(createAgentChanges());
  const setFlowFromAgents = useCallback((update: SetStateAction<AgentFlow | null>) => {
    setFlow((current) => {
      const next = typeof update === "function" ? update(current) : update;
      agentChangesRef.current.record(current, next, savedSnapshotRef.current);
      return next;
    });
  }, []);
  const activeEdgeIds = useFlowLiveEvents(setFlowFromAgents);

  // An agent added one from a conversation: it is already in the file, so a canvas without edits stays saved.
  useEffect(
    () =>
      onEvent((ev) => {
        if (ev.event !== "agentflow.changed") return;
        const { node, edge } = ev.payload as { node: AgentFlowNode; edge?: AgentFlowEdge };
        setFlow((current) => {
          if (!current) return current;
          const next = applyAgentAdded(current, node, edge);
          if (snapshotFlow(current) === savedSnapshotRef.current) savedSnapshotRef.current = snapshotFlow(next);
          return next;
        });
      }),
    [onEvent],
  );

  const refreshTeams = useCallback(() => {
    void window.yggdrasil.agentTeams.list().then(setTeams);
  }, []);

  useEffect(() => refreshTeams(), [refreshTeams]);
  // An agent spawning another creates or grows a team (agentTeams.ts): "Open Team ▾" has to show it.
  useEffect(() => window.yggdrasil.agentFlow.onAutoCapture(refreshTeams), [refreshTeams]);

  // Same lookup TerminalContainer performs — needed as the cwd for spawned
  // leaves ("Load into Terminal").
  useEffect(() => {
    void window.yggdrasil.projects.list().then((list) => {
      const mine = list.find((p) => p.id === window.yggdrasil.projectId);
      setProjectPath(mine?.path ?? null);
    });
  }, []);

  const refreshAgents = useCallback(() => {
    void call<{ agents: AgentInfo[] }>("agents.list")
      .then((res) => setAgents(res.agents ?? []))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, [call]);

  useEffect(() => refreshAgents(), [refreshAgents]);

  // Before the early return (hooks order). save/isFlowDirty are declared below it: only touched once a flow is loaded.
  // Nodes and edges drawn by running agents alone aren't the user's work to lose.
  useUnsaved(() => (flow && isFlowDirty() && !agentChangesRef.current.isOnlyAgents(flow) ? [{ name: "Agent Flow", save: async () => (await save()) === undefined }] : []));

  if (!flow) return <p className="muted">{t("flow.view.loading")}</p>;

  const linkedTeam = teams.find((team) => team.id === flow.teamId);

  // Functional updater — AgentTemplatePicker's toggle() calls this (via
  // onChange) and createRoleNode below back-to-back in the same handler.
  // Two plain-object setFlow({...flow, ...}) calls in one tick both read
  // the same pre-handler `flow` closure, so the second would fully
  // overwrite the first's result instead of composing with it (React's
  // batching doesn't merge separate setState calls — only the last one
  // "wins"). The functional form runs each updater against whatever the
  // previous one just produced, so both actually land.
  const updateNode = (updated: AgentFlowNode) =>
    setFlow((current) =>
      current ? { ...current, nodes: current.nodes.map((n) => (n.id === updated.id ? updated : n)) } : current,
    );

  const removeNode = (id: string) => {
    setFlow((current) => (current ? removeNodeFromFlow(current, id) : current));
    setSelectedNodeId((current) => (current === id ? null : current));
  };

  const addNode = () => setFlow({ ...flow, nodes: [...flow.nodes, newNode(flow.nodes.length)] });

  // AgentTemplatePicker (NodeConfigDrawer) picking a role — same visual
  // "spawner → child, connected by an edge" shape as the live create_pane
  // auto-capture (useFlowLiveEvents), just triggered by hand instead of a runtime event.
  // Idempotent by name: re-picking the same role for the same node (its
  // marker toggles back on after being removed and re-added) doesn't spawn
  // a second node.
  const createRoleNode = (sourceId: string, role: { label: string; prompt: string }) => {
    setFlow((current) => (current ? addRoleNode(current, sourceId, role) : current));
  };

  const dropRoleNode = (sourceId: string, label: string) => {
    setFlow((current) => (current ? removeRoleNode(current, sourceId, label) : current));
  };

  const updateEdges = (edges: AgentFlowEdge[]) => setFlow({ ...flow, edges });

  const createAgentInline = (id: string) => {
    void call("agents.create", { id, scope: "local" })
      .then(() => refreshAgents())
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  };

  const deleteAgentInline = (id: string) => {
    const agent = agents.find((a) => a.id === id);
    if (!window.confirm(t("flow.view.deleteAgentConfirm", { name: agent?.label ?? id }))) return;
    void call("agents.delete", { id, scope: agent?.scope ?? "local" })
      .then(() => {
        refreshAgents();
        // Any node still pointing at it would silently keep a dangling id.
        setFlow((current) => (current ? forgetAgent(current, id) : current));
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  };

  // Returns the failure message on error (undefined on success) —
  // handleUnsavedSave (below) needs this directly rather than reading
  // `error` state afterward, since that state closure would still be stale
  // right after the setError call that produced it. The toolbar's own "Save
  // Flow" button still just fires this and reads `error`/`saveMessage` state
  // as before, ignoring the return value.
  const save = async (): Promise<string | undefined> => {
    setSaving(true);
    setError(null);
    setSaveMessage(null);
    try {
      const toSave: AgentFlow = { ...flow, updatedAt: Date.now() };
      await window.yggdrasil.agentFlow.save(toSave);
      setFlow(toSave);
      savedSnapshotRef.current = snapshotFlow(toSave);
      setSaveMessage(t("flow.view.saved"));
      setTimeout(() => setSaveMessage(null), 2000);
      return undefined;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      return message;
    } finally {
      setSaving(false);
    }
  };

  const isFlowDirty = () => flow !== null && snapshotFlow(flow) !== savedSnapshotRef.current;

  // Runs `proceed` immediately when the canvas has no unsaved changes;
  // otherwise shows the Save/Discard/Cancel modal and defers `proceed` until
  // the user picks Save or Discard (Cancel just closes it, changing nothing).
  const confirmIfDirty = (proceed: () => void) => {
    if (isFlowDirty()) {
      setUnsavedModalError(null);
      setPendingProceed(() => proceed);
    } else {
      proceed();
    }
  };

  const handleUnsavedSave = async () => {
    setUnsavedModalSaving(true);
    setUnsavedModalError(null);
    // save() swallows its own errors into `error` state rather than
    // throwing — it returns the failure message directly instead, since
    // reading `error` state right after would still see this render's
    // (stale) closure value, not what setError() just set.
    const failureMessage = await save();
    setUnsavedModalSaving(false);
    if (failureMessage) {
      setUnsavedModalError(failureMessage);
      return;
    }
    pendingProceed?.();
    setPendingProceed(null);
  };

  const handleUnsavedDiscard = () => {
    pendingProceed?.();
    setPendingProceed(null);
  };

  const handleUnsavedCancel = () => {
    setPendingProceed(null);
    setUnsavedModalError(null);
  };

  const newFlow = () => {
    confirmIfDirty(() => {
      const fresh = emptyFlow();
      setFlow(fresh);
      setSelectedNodeId(null);
      setError(null);
      setSaveMessage(null);
      savedSnapshotRef.current = snapshotFlow(fresh);
    });
  };

  /** False only when the user declines to replace a team of that name, so the name box can come back. */
  const saveAsTeam = async (name: string): Promise<boolean> => {
    const trimmed = name.trim();
    if (flow.nodes.length === 0 || !trimmed) return true;
    try {
      const target = teamSaveTarget(await window.yggdrasil.agentTeams.list(), flow.teamId, trimmed);
      if (target.replaces && !window.confirm(t("flow.view.replaceTeamConfirm", { name: target.replaces.name }))) return false;
      const id = target.id ?? crypto.randomUUID();
      await window.yggdrasil.agentTeams.save({ id, name: trimmed, nodes: flow.nodes, edges: teamEdges(flow) });
      // The link has to outlive a restart: a saved canvas is written again with it, an unsaved one carries it
      // until the next "Save Flow".
      if (!isFlowDirty()) await window.yggdrasil.agentFlow.save({ ...flow, teamId: id });
      setFlow((current) => (current ? { ...current, teamId: id } : current));
      setSaveMessage(t("flow.view.savedAsTeam", { name: trimmed }));
      setTimeout(() => setSaveMessage(null), 2000);
      refreshTeams();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    return true;
  };

  const openTeam = (team: AgentTeam) => {
    confirmIfDirty(() => {
      // Deliberately doesn't touch savedSnapshotRef, unlike newFlow() — a
      // just-loaded team isn't persisted to agent-flow.json yet, so it must
      // stay flagged dirty until an explicit Save Flow.
      setFlow({
        version: 1,
        name: team.name,
        nodes: team.nodes,
        edges: (team.edges ?? []).map((e) => ({ id: crypto.randomUUID(), from: e.from, to: e.to, label: e.label })),
        supervisor: { type: "human" },
        updatedAt: Date.now(),
        teamId: team.id,
      });
      setSelectedNodeId(null);
    });
  };

  const loadIntoTerminal = async () => {
    if (flow.nodes.length === 0) return;
    const isolated = flow.nodes.filter((n) => n.worktree).length;
    const confirmText = [
      t("flow.view.loadConfirm"),
      isolated > 0
        ? isolated > 1
          ? t("flow.view.loadConfirmWorktreeMany", { count: isolated })
          : t("flow.view.loadConfirmWorktreeOne")
        : "",
      t("flow.view.continue"),
    ]
      .filter(Boolean)
      .join(" ");
    if (!window.confirm(confirmText)) return;
    let cwdByNode = new Map<string, string>();
    if (isolated > 0) {
      try {
        cwdByNode = await createNodeWorktrees(call, flow.nodes);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return;
      }
    }
    const { leaves, nodeIdToLeafId } = buildFlowLeaves(flow.nodes, projectPath, flow.edges, flow.nodes, cwdByNode);
    requestLoadFlow(leaves);
    setFlowLinks(buildFlowLinks(flow, nodeIdToLeafId));
    requestTerminalTab();
  };

  return (
    <div className="agent-flow-view">
      <AgentFlowToolbar
        flowName={linkedTeam?.name ?? flow.name}
        hasNodes={flow.nodes.length > 0}
        saving={saving}
        saveMessage={saveMessage}
        teams={teams}
        onNew={newFlow}
        onAddNode={addNode}
        onSave={() => void save()}
        onLoadTerminal={() => void loadIntoTerminal()}
        onSaveAsTeam={saveAsTeam}
        onOpenTeam={openTeam}
        onTeamsChanged={setTeams}
        run={SHOW_RUN_FLOW ? { canRun: canRunFlow, running, start: () => void runFlow() } : undefined}
      />

      {error && <p className="error">{error}</p>}

      <div className="agent-flow-body">
        <div className="agent-flow-canvas-area">
          <div className="agent-flow-team-label" title={linkedTeam ? t("flow.view.teamOpen") : t("flow.view.teamUnsavedTitle")}>
            {linkedTeam ? linkedTeam.name : t("flow.view.unsavedSuffix", { name: flow.name })}
          </div>
          {flow.nodes.length === 0 ? (
            <div className="agent-flow-canvas-empty">
              <p className="muted">{t("flow.view.empty")}</p>
            </div>
          ) : (
            <AgentFlowCanvas
              nodes={flow.nodes}
              edges={flow.edges}
              selectedNodeId={selectedNodeId}
              runningNodeIds={runningNodeIds}
              activeEdgeIds={activeEdgeIds}
              onNodesChange={(nodes) => setFlow({ ...flow, nodes })}
              onEdgesChange={updateEdges}
              onNodeOpen={setSelectedNodeId}
              onNodeDelete={removeNode}
              onClearSelection={() => setSelectedNodeId(null)}
            />
          )}
        </div>

        <div className="agent-flow-sidebar">
          {selectedNodeId &&
            (() => {
              const selected = flow.nodes.find((n) => n.id === selectedNodeId);
              if (!selected) return null;
              return (
                <NodeConfigDrawer
                  node={selected}
                  agents={agents}
                  onChange={updateNode}
                  onDelete={() => removeNode(selected.id)}
                  onCreateAgent={createAgentInline}
                  onDeleteAgent={deleteAgentInline}
                  onCreateRoleNode={(role) => createRoleNode(selected.id, role)}
                  onRemoveRoleNode={(role) => dropRoleNode(selected.id, role.label)}
                  onClose={() => setSelectedNodeId(null)}
                />
              );
            })()}

          <SupervisorPanel
            supervisor={flow.supervisor}
            agents={agents}
            onChange={(supervisor) => setFlow({ ...flow, supervisor })}
          />

          <ConnectionsPanel edges={flow.edges} nodes={flow.nodes} onChange={updateEdges} />
        </div>
      </div>

      {pendingProceed && (
        <UnsavedChangesModal
          onSave={() => void handleUnsavedSave()}
          onDiscard={handleUnsavedDiscard}
          onCancel={handleUnsavedCancel}
          saving={unsavedModalSaving}
          error={unsavedModalError}
        />
      )}
    </div>
  );
}
