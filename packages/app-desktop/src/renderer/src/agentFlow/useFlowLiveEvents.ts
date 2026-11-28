import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { AgentFlow } from "../types.js";
import { applyAutoCapture, connectCommunication } from "./flowModel.js";

/** Mirrors what running agents do onto the canvas. Returns the edges currently lit by a message. */
export function useFlowLiveEvents(setFlow: Dispatch<SetStateAction<AgentFlow | null>>): Set<string> {
  // Edge ids currently pulsing (write_pane just fired between the two nodes
  // it connects) — purely a transient visual cue, each entry clears itself
  // via its own timeout a beat after being added. See onCommunication below.
  const [activeEdgeIds, setActiveEdgeIds] = useState<Set<string>>(new Set());
  // A real pane's id (paneControlServer.ts mints a fresh one per
  // create_pane call) is only ever equal to its canvas node's id when that
  // node didn't already exist — i.e. auto-capture created it fresh. When it
  // instead matched an existing role-picker placeholder (same source, same
  // name — see applyAutoCapture's dedup), the placeholder keeps its own older id
  // forever; nothing else ever learns "this live pane IS that node".
  // Without this map, a later write_pane from/to that pane resolves to its
  // own real id, which matches no node on canvas — onCommunication (below)
  // silently finds nothing to connect, exactly the "never saw a connection"
  // symptom this exists to fix. Populated only on the dedup path; a freshly
  // created node needs no entry since its id already equals node.id.
  const paneIdAliasRef = useRef<Map<string, string>>(new Map());

  // Live mirror of create_pane's auto-capture (paneControlServer.ts) — while
  // this view is mounted, a role-bearing agent spawned by another (e.g. an
  // orchestrator running in the Terminal tab) drops onto the canvas as its
  // own node, connected by an edge from whichever node spawned it, without
  // needing "Open Team ▾" to pull in the agent-teams.json snapshot it was
  // also persisted to. Purely an in-memory canvas edit — same as any manual
  // drag/add, it only reaches disk via an explicit "Save Flow".
  useEffect(() => {
    return window.yggdrasil.agentFlow.onAutoCapture((payload) => {
      setFlow((current) => (current ? applyAutoCapture(current, payload, paneIdAliasRef.current) : current));
    });
  }, [setFlow]);

  // Live "who's talking to whom" — write_pane firing between two nodes
  // already on the canvas pulses the edge connecting them, however that
  // edge got there (auto-capture, the role picker, or hand-drawn). Two
  // siblings (both children of the same node, no edge between each other)
  // talking directly have no edge to pulse yet — this draws one on the fly
  // rather than losing that communication entirely, same "make real
  // activity visible" instinct as auto-capture above. Nothing happens if
  // either end isn't a node on the canvas at all (a communication event
  // carries no name/role to also invent a missing node from).
  useEffect(() => {
    return window.yggdrasil.agentFlow.onCommunication((raw) => {
      // Translate through the same alias map onAutoCapture populates — a
      // pane's real id only equals its canvas node's id when auto-capture
      // never had to fall back to an existing role-picker placeholder.
      const from = paneIdAliasRef.current.get(raw.from) ?? raw.from;
      const to = paneIdAliasRef.current.get(raw.to) ?? raw.to;
      let pulseEdgeId: string | null = null;

      setFlow((current) => {
        if (!current) return current;
        const next = connectCommunication(current, from, to);
        pulseEdgeId = next.edgeId;
        return next.flow;
      });

      if (!pulseEdgeId) return;
      const edgeId = pulseEdgeId;
      setActiveEdgeIds((prev) => new Set(prev).add(edgeId));
      setTimeout(() => {
        setActiveEdgeIds((prev) => {
          if (!prev.has(edgeId)) return prev;
          const next = new Set(prev);
          next.delete(edgeId);
          return next;
        });
      }, 1500);
    });
  }, [setFlow]);

  return activeEdgeIds;
}
