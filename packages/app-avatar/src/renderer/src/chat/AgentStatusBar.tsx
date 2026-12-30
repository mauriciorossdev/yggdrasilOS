import { t, type Key } from "../i18n/index.js";
import type { AgentStatus } from "./agentStatus.js";

const LABELS: Record<Exclude<AgentStatus, null>["kind"], Key> = {
  thinking: "status.thinking",
  responding: "status.responding",
  running: "status.running",
  approval: "status.approval",
  speaking: "status.speaking",
  delegated: "status.delegated",
};

export function AgentStatusBar({ status }: { status: AgentStatus }) {
  if (!status) return null;

  const detail = status.kind === "running" ? status.tools.join(", ") : status.kind === "approval" ? status.toolName : null;

  return (
    <div className={`agent-status agent-status-${status.kind}`}>
      <span className="spinner" />
      <span>{t(LABELS[status.kind])}</span>
      {detail && <span className="agent-status-detail">{detail}</span>}
    </div>
  );
}
