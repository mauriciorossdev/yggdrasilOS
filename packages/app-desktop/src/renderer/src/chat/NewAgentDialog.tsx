import { useEffect, useState } from "react";
import { useGateway } from "@yggdrasil/client-web";
import { useI18n } from "../i18n/index.js";
import { AGENT_TEMPLATES, GAME_DEV_TEMPLATES } from "../agentFlow/agentTemplates.js";
import type { CustomFlowTemplate } from "../types.js";

type Props = {
  /** The chat's agent: the new one runs on the same engine. */
  agentId: string | null;
  onClose: () => void;
  onProjectAgent: () => void;
};

/** Adds an agent to the Agent Flow, from one of its role templates or from scratch. */
export function NewAgentDialog({ agentId, onClose, onProjectAgent }: Props) {
  const { t } = useI18n();
  const { call } = useGateway();
  const [custom, setCustom] = useState<CustomFlowTemplate[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.yggdrasil.flowTemplates.listCustom().then(setCustom).catch(() => {});
  }, []);

  const templates = [...AGENT_TEMPLATES, ...GAME_DEV_TEMPLATES, ...custom];

  const pick = (id: string) => {
    setTemplateId(id);
    const template = templates.find((x) => x.id === id);
    if (!template) return;
    setName(template.label);
    setRole(template.prompt);
  };

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await call<{ created: boolean }>("agentflow.addAgent", { name, role, agentId: agentId ?? undefined });
      if (result.created) onClose();
      else setError(t("chat.agents.dialog.exists"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <form
        className="modal chat-agents-dialog"
        role="dialog"
        aria-label={t("chat.agents.dialog.title")}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === "Escape" && onClose()}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="modal-header">
          <h2>{t("chat.agents.dialog.title")}</h2>
        </div>
        <label>
          {t("chat.agents.dialog.template")}
          <select value={templateId} onChange={(e) => pick(e.target.value)}>
            <option value="">{t("chat.agents.dialog.blank")}</option>
            {templates.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("chat.agents.dialog.name")}
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label>
          {t("chat.agents.dialog.role")}
          <textarea rows={6} value={role} onChange={(e) => setRole(e.target.value)} />
        </label>
        <p className="muted">{t("chat.agents.dialog.engine")}</p>
        {error && <p className="error">{error}</p>}
        <button type="button" className="link-btn" onClick={onProjectAgent}>
          {t("chat.agents.dialog.project")}
        </button>
        <div className="agent-form-actions">
          <button type="button" onClick={onClose} disabled={saving}>
            {t("chat.agents.dialog.cancel")}
          </button>
          <button type="submit" disabled={saving || !name.trim() || !role.trim()}>
            {t("chat.agents.dialog.create")}
          </button>
        </div>
      </form>
    </div>
  );
}
