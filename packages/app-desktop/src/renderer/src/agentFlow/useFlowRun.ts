import { useEffect, useMemo, useRef, useState } from "react";
import type { useGateway } from "@yggdrasil/client-web";
import { requestTerminalTab } from "../chat/mainTabsBridge.js";
import type { useI18n } from "../i18n/index.js";
import type { LeafPane } from "../terminal/paneTree.js";
import { requestLoadFlow } from "../terminal/terminalBridge.js";
import type { AgentFlow, AgentFlowNode, ChatSendResult } from "../types.js";
import { buildAgentFlowEdgeMap } from "./buildFlowEdgeMap.js";
import { useAgentFlowRunEvents } from "./useAgentFlowRunEvents.js";

type Params = {
  call: ReturnType<typeof useGateway>["call"];
  onEvent: ReturnType<typeof useGateway>["onEvent"];
  t: ReturnType<typeof useI18n>["t"];
  flow: AgentFlow | null;
  projectPath: string | null;
  setError: (error: string | null) => void;
};

/** "Run flow": a pane per yggdrasil node, then the supervisor's turn. Hidden for now (SHOW_RUN_FLOW). */
export function useFlowRun({ call, onEvent, t, flow, projectPath, setError }: Params) {
  const [running, setRunning] = useState(false);
  const [runSessionKey, setRunSessionKey] = useState<string | null>(null);

  const nodeIdByAgentId = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of flow?.nodes ?? []) {
      if (node.harness.type === "yggdrasil" && node.harness.agentId) map.set(node.harness.agentId, node.id);
    }
    return map;
  }, [flow?.nodes]);

  const { runningNodeIds, subSessionKeyByAgentId } = useAgentFlowRunEvents(onEvent, runSessionKey, nodeIdByAgentId);

  // Populated by runFlow() when it pre-spawns one pane per participating
  // yggdrasil node; consumed below to respawn a specific node's pane in
  // place once we learn its real sub-session key (agentflow.delegate.start).
  const leafIdByNodeIdRef = useRef<Map<string, string>>(new Map());
  const respawnedAgentIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    for (const [agentId, subSessionKey] of subSessionKeyByAgentId) {
      if (respawnedAgentIdsRef.current.has(agentId)) continue;
      const nodeId = nodeIdByAgentId.get(agentId);
      const leafId = nodeId ? leafIdByNodeIdRef.current.get(nodeId) : undefined;
      if (!leafId) continue;
      respawnedAgentIdsRef.current.add(agentId);
      // Same terminal:create IPC call TerminalPane's own restart() uses —
      // dispatched directly here since the live xterm registry lives inside
      // TerminalContainer, out of this view's reach. disposeTerminal (main
      // process) detaches the old pty's exit listener before killing it, so
      // this "recreate in place" never flashes a spurious [process exited].
      void window.yggdrasil.terminals.create({
        id: leafId,
        cwd: projectPath ?? ".",
        cols: 80,
        rows: 24,
        yggdrasilAgentId: agentId,
        sessionKey: subSessionKey,
        readOnly: true,
      });
    }
  }, [subSessionKeyByAgentId, nodeIdByAgentId, projectPath]);

  const canRunFlow = !!flow && flow.supervisor.type === "yggdrasil" && !!flow.supervisor.agentId;

  const runFlow = async () => {
    if (!flow || !canRunFlow) return;
    if (!flow.supervisor.initialPrompt?.trim()) {
      setError(t("flow.view.runNeedsPrompt"));
      return;
    }
    if (!window.confirm(t("flow.view.runConfirm"))) {
      return;
    }
    setError(null);
    const sessionKey = `agentflow:default:run-${crypto.randomUUID()}`;

    // Pre-spawn a pane per participating yggdrasil node up front (their real
    // sub-session key isn't known until the supervisor actually delegates to
    // them — see the respawn effect above) plus one for the supervisor
    // itself, joined to the run's session immediately since that one *is*
    // known now.
    const cwd = projectPath ?? ".";
    const yggdrasilNodes = flow.nodes.filter(
      (n): n is AgentFlowNode & { harness: { type: "yggdrasil"; agentId: string } } =>
        n.harness.type === "yggdrasil" && !!n.harness.agentId,
    );
    const nodeIdToLeafId = new Map<string, string>(yggdrasilNodes.map((node) => [node.id, crypto.randomUUID()]));
    leafIdByNodeIdRef.current = nodeIdToLeafId;
    respawnedAgentIdsRef.current = new Set();

    const leaves: LeafPane[] = [
      {
        type: "leaf",
        id: crypto.randomUUID(),
        title: t("flow.supervisor.title"),
        cwd,
        yggdrasilAgentId: flow.supervisor.agentId,
        sessionKey,
        readOnly: true,
      },
      ...yggdrasilNodes.map((node) => ({
        type: "leaf" as const,
        id: nodeIdToLeafId.get(node.id)!,
        title: node.name,
        cwd,
        yggdrasilAgentId: node.harness.agentId,
        flowNodeId: node.id,
      })),
    ];
    requestLoadFlow(leaves);
    requestTerminalTab();

    setRunSessionKey(sessionKey);
    setRunning(true);
    try {
      await call<ChatSendResult>(
        "chat.send",
        {
          message: flow.supervisor.initialPrompt,
          sessionKey,
          agentId: flow.supervisor.agentId,
          channelId: "agentflow",
          accountId: "default",
          senderId: "supervisor",
          metadata: { agentFlowEdges: buildAgentFlowEdgeMap(flow) },
        },
        // Same generous, non-fatal-on-timeout posture as useChatSession's send() —
        // the run keeps going server-side and progress still arrives via
        // turn.start/turn.end regardless of whether this ack lands in time.
        { timeoutMs: 180_000 },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.startsWith("Timeout:")) setError(t("flow.view.runFailed", { message: msg }));
    } finally {
      setRunning(false);
    }
  };

  return { runningNodeIds, running, canRunFlow, runFlow };
}
