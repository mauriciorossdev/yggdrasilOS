import { useEffect, useState } from "react";
import { ChevronDoubleLeftIcon, ChevronDoubleRightIcon, PlusIcon, UserGroupIcon } from "@heroicons/react/20/solid";
import type { ChatState } from "@yggdrasil/ui-kit";
import { useI18n } from "../i18n/index.js";
import type { AgentFlow, AgentTeam } from "../types.js";
import { useAttention } from "../terminal/attentionStore.js";
import { requestFocusPane, useTerminalPanes } from "../terminal/terminalPanesStore.js";
import { buildAgentsPanel, type AgentRow } from "./agentsModel.js";
import { requestTab } from "./mainTabsBridge.js";
import { NewAgentDialog } from "./NewAgentDialog.js";

const OPEN_KEY = "ygg.chat.agentsPanel";

function savedOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== "closed";
  } catch {
    return true;
  }
}

/** The saved Agent Flow and teams, read again whenever the chat comes back into view or a task changes. */
function useDefinitions(visible: boolean, delegations: number, flowChanges: number) {
  const [flow, setFlow] = useState<AgentFlow | null>(null);
  const [teams, setTeams] = useState<AgentTeam[]>([]);
  const [changes, setChanges] = useState(0);
  useEffect(() => window.yggdrasil.agentFlow.onAutoCapture(() => setChanges((n) => n + 1)), []);
  useEffect(() => {
    if (!visible) return;
    window.yggdrasil.agentFlow.get().then(setFlow).catch(() => {});
    window.yggdrasil.agentTeams.list().then(setTeams).catch(() => {});
  }, [visible, delegations, flowChanges, changes]);
  return { flow, teams };
}

function Row({ row }: { row: AgentRow }) {
  const { t } = useI18n();
  const status = t(`chat.agents.status.${row.status}`);
  const content = (
    <>
      <span className={`chat-agent-dot is-${row.status}`} aria-hidden />
      <span className="chat-agent-name">{row.name}</span>
      {row.status !== "idle" && <span className="chat-agent-status">{status}</span>}
    </>
  );
  const title = [row.name, row.detail, status].filter(Boolean).join(" · ");
  const style = row.depth ? { paddingLeft: 8 + row.depth * 14 } : undefined;
  return (
    <li>
      {row.paneId ? (
        <button
          type="button"
          className="chat-agent-row"
          style={style}
          title={title}
          onClick={() => {
            requestTab("terminal");
            requestFocusPane(row.paneId!);
          }}
        >
          {content}
        </button>
      ) : (
        <div className="chat-agent-row" style={style} title={title}>
          {content}
        </div>
      )}
    </li>
  );
}

function Group({ title, rows, empty }: { title: string; rows: AgentRow[]; empty?: string }) {
  return (
    <section>
      <h4>{title}</h4>
      {rows.length === 0 ? (
        <p className="chat-agents-empty">{empty}</p>
      ) : (
        <ul>
          {rows.map((row) => (
            <Row key={row.id} row={row} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Beside the conversation: which agents there are, which are working, and adding one. */
type Props = { state: ChatState; visible: boolean; onNewProjectAgent: () => void };

export function AgentsSidebar({ state, visible, onNewProjectAgent }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(savedOpen);
  const [creating, setCreating] = useState(false);
  const { panes } = useTerminalPanes();
  const attention = useAttention();
  const { flow, teams } = useDefinitions(visible, state.delegations.length, state.flowChanges);
  const panel = buildAgentsPanel({ state, panes, attention, flow, teams });

  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, next ? "open" : "closed");
    } catch {
      /* the choice just isn't remembered */
    }
  };
  const label = t(open ? "chat.agents.collapse" : "chat.agents.expand");

  if (!open) {
    return (
      <aside className="chat-agents is-collapsed" aria-label={t("chat.agents.title")}>
        <button type="button" className="chat-agents-toggle" onClick={toggle} title={label} aria-label={label}>
          <ChevronDoubleLeftIcon className="hero-icon" />
        </button>
        <UserGroupIcon className="hero-icon" aria-hidden />
        {panel.working > 0 && <span className="chat-agents-count">{panel.working}</span>}
      </aside>
    );
  }

  return (
    <aside className="chat-agents" aria-label={t("chat.agents.title")}>
      <header>
        <strong>{t("chat.agents.title")}</strong>
        <button type="button" className="chat-agents-toggle" onClick={toggle} title={label} aria-label={label}>
          <ChevronDoubleRightIcon className="hero-icon" />
        </button>
      </header>
      <button type="button" className="new-chat chat-agents-new" onClick={() => setCreating(true)}>
        <PlusIcon className="hero-icon" /> {t("chat.agents.new")}
      </button>
      {creating && (
        <NewAgentDialog
          agentId={state.activeAgentId}
          onClose={() => setCreating(false)}
          onProjectAgent={() => {
            setCreating(false);
            onNewProjectAgent();
          }}
        />
      )}
      <div className="chat-agents-body">
        <Group title={t("chat.agents.conversation")} rows={panel.conversation} empty={t("chat.agents.noneStarted")} />
        {panel.terminals.length > 0 && <Group title={t("chat.agents.terminals")} rows={panel.terminals} />}
        {panel.defined.map((group) => (
          <Group key={group.title ?? group.kind} title={group.title ?? t(`chat.agents.${group.kind as "flow" | "project"}`)} rows={group.rows} />
        ))}
      </div>
    </aside>
  );
}
