import { useState } from "react";
import { useI18n } from "../i18n/index.js";
import { TeamsMenu } from "../terminal/TeamsMenu.js";
import type { AgentTeam } from "../types.js";

type Props = {
  flowName: string;
  hasNodes: boolean;
  saving: boolean;
  saveMessage: string | null;
  teams: AgentTeam[];
  onNew: () => void;
  onAddNode: () => void;
  onSave: () => void;
  onLoadTerminal: () => void;
  onSaveAsTeam: (name: string) => void;
  onOpenTeam: (team: AgentTeam) => void;
  onTeamsChanged: (teams: AgentTeam[]) => void;
  /** Absent while "Run flow" is hidden. */
  run?: { canRun: boolean; running: boolean; start: () => void };
};

export function AgentFlowToolbar(props: Props) {
  const { flowName, hasNodes, saving, saveMessage, teams, run } = props;
  const { onNew, onAddNode, onSave, onLoadTerminal, onSaveAsTeam, onOpenTeam, onTeamsChanged } = props;
  const { t } = useI18n();
  // Electron's renderer doesn't implement window.prompt() (only alert/
  // confirm) — it throws — so "Save as Team…" needs its own inline input.
  // null = closed; a string = the draft name being typed.
  const [teamNameDraft, setTeamNameDraft] = useState<string | null>(null);
  return (
    <div className="agent-flow-toolbar">
      <button type="button" className="agent-flow-toolbar-btn" onClick={onNew}>
        {t("flow.view.newFlow")}
      </button>
      <button type="button" className="agent-flow-toolbar-btn" onClick={onAddNode}>
        {t("flow.view.addNode")}
      </button>
      <button type="button" className="agent-flow-toolbar-btn" onClick={onSave} disabled={saving}>
        {saving ? t("flow.view.saving") : t("flow.view.save")}
      </button>
      <button
        type="button"
        className="agent-flow-toolbar-btn"
        onClick={onLoadTerminal}
        disabled={!hasNodes}
      >
        {t("flow.view.loadTerminal")}
      </button>
      {teamNameDraft === null ? (
        <button
          type="button"
          className="agent-flow-toolbar-btn"
          onClick={() => setTeamNameDraft(flowName || "New Team")}
          disabled={!hasNodes}
        >
          {t("flow.view.saveAsTeam")}
        </button>
      ) : (
        <input
          className="context-menu-input"
          value={teamNameDraft}
          autoFocus
          onChange={(e) => setTeamNameDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const value = teamNameDraft;
              setTeamNameDraft(null);
              onSaveAsTeam(value);
            } else if (e.key === "Escape") {
              e.preventDefault();
              setTeamNameDraft(null);
            }
          }}
          onBlur={() => {
            const value = teamNameDraft;
            setTeamNameDraft(null);
            if (value) onSaveAsTeam(value);
          }}
        />
      )}
      <TeamsMenu teams={teams} label={t("flow.view.openTeam")} title={t("flow.view.openTeamTitle")} onLoad={onOpenTeam} onDeleted={onTeamsChanged} />
      {run && (
        <button
          type="button"
          className="agent-flow-toolbar-btn"
          onClick={run.start}
          disabled={!run.canRun || run.running}
          title={run.canRun ? undefined : t("flow.view.runNeedsSupervisor")}
        >
          {run.running ? t("flow.view.running") : t("flow.view.run")}
        </button>
      )}
      {saveMessage && <span className="mcp-status-ok">{saveMessage}</span>}
    </div>
  );
}
