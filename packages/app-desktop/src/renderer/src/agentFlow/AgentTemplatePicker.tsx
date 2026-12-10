import { useEffect, useState } from "react";
import { ROLES_CHANGED } from "../catalog/rolesChanged.js";
import { AGENT_TEMPLATES, GAME_DEV_TEMPLATES } from "./agentTemplates.js";
import { roleMarker, toggleRole } from "./rolePrompt.js";
import type { CustomFlowTemplate } from "../types.js";
import { useI18n, type MessageKey } from "../i18n/index.js";

type Props = {
  value: string;
  onChange: (next: string) => void;
  /** Selecting a role also drops a connected node for it onto the canvas (AgentFlowView.tsx) — omit to keep this picker text-only (block insertion into `value` alone). */
  onCreateRoleNode?: (role: { label: string; prompt: string }) => void;
  /**
   * Where a catalogue agent goes: the node's own system instructions, for the CLIs that have them. Omitted, it goes
   * into the prompt like the rest.
   */
  system?: { value: string; onChange: (next: string) => void };
  /** Called when a linked chip is switched off, to take that role's node out again. */
  onRemoveRoleNode?: (role: { label: string; prompt: string }) => void;
  /** Chip and "+" both do both things: the role goes into the text and a connected node is added (needs `onCreateRoleNode`); switching a chip off undoes both. */
  linked?: boolean;
};

/**
 * Row of selectable role-template chips rendered below a node's Initial
 * Prompt textarea (NodeConfigDrawer.tsx). "Selected" isn't its own stored
 * field — it's derived by scanning `value` for each template's marker, so
 * a chip's active state always reflects what's actually still in the text,
 * including after the user hand-edits or removes a pasted block themselves.
 *
 * Three sections: General (AGENT_TEMPLATES), Game Dev (GAME_DEV_TEMPLATES),
 * and Custom (user-saved via "+ Custom role", persisted globally across
 * projects — see main/flowTemplates.ts).
 *
 * A chip only adds or removes the role's text in this node. The "+" beside
 * it (shown when `onCreateRoleNode` is given) is the separate, explicit way to
 * drop a connected node for that role onto the canvas; nothing a chip does
 * creates or deletes a node.
 */
export function AgentTemplatePicker({ value, onChange, onCreateRoleNode, onRemoveRoleNode, system, linked }: Props) {
  const { t: tr } = useI18n();
  const [customTemplates, setCustomTemplates] = useState<CustomFlowTemplate[]>([]);
  const [savingCustom, setSavingCustom] = useState(false);
  const [newCustomLabel, setNewCustomLabel] = useState("");

  useEffect(() => {
    const load = () => void window.yggdrasil.flowTemplates.listCustom().then(setCustomTemplates);
    load();
    window.addEventListener(ROLES_CHANGED, load);
    return () => window.removeEventListener(ROLES_CHANGED, load);
  }, []);

  const own = customTemplates.filter((t) => !t.source);
  const fromCatalog = customTemplates.filter((t) => t.source);
  const target = system ?? { value, onChange };

  type PickableTemplate = { id: string; label: string; summaryKey?: MessageKey; prompt: string };
  const allTemplates: PickableTemplate[] = [...AGENT_TEMPLATES, ...GAME_DEV_TEMPLATES, ...customTemplates];

  // In linked mode a chip is one switch for both: on adds the text and its node, off takes both out; "+" adds the node
  // and makes sure the text is there too.
  const pickRole = (role: { label: string; prompt: string }, current: string, set: (next: string) => void) => {
    const wasActive = current.includes(roleMarker(role.label));
    set(toggleRole(current, role.label, role.prompt));
    if (!linked) return;
    if (wasActive) onRemoveRoleNode?.(role);
    else onCreateRoleNode?.(role);
  };
  const addNodeFor = (role: { label: string; prompt: string }, current: string, set: (next: string) => void) => {
    if (linked && !current.includes(roleMarker(role.label))) set(toggleRole(current, role.label, role.prompt));
    onCreateRoleNode?.(role);
  };

  const toggle = (id: string) => {
    const template = allTemplates.find((t) => t.id === id);
    if (!template) return;
    pickRole(template, value, onChange);
  };

  const remove = async (role: CustomFlowTemplate) => {
    if (!window.confirm(tr("flow.picker.deleteConfirm", { name: role.label }))) return;
    await window.yggdrasil.flowTemplates.deleteCustom(role.id);
    // The text already added to a node stays; only the saved role goes.
    window.dispatchEvent(new Event(ROLES_CHANGED));
  };

  const deleteButton = (role: CustomFlowTemplate) => (
    <button
      type="button"
      className="agent-template-chip-delete"
      aria-label={tr("flow.picker.delete", { name: role.label })}
      title={tr("flow.picker.delete", { name: role.label })}
      onClick={() => void remove(role)}
    >
      ✕
    </button>
  );

  const confirmSaveCustom = async () => {
    const label = newCustomLabel.trim();
    if (!label || !value.trim()) return;
    const updated = await window.yggdrasil.flowTemplates.saveCustom({ label, prompt: value });
    setCustomTemplates(updated);
    setSavingCustom(false);
    setNewCustomLabel("");
  };

  const renderChipRow = (label: string, templates: PickableTemplate[]) => {
    if (templates.length === 0) return null;
    return (
      <div className="agent-template-picker" key={label}>
        <span className="agent-template-picker-label">{label}</span>
        <div className="agent-template-chip-row">
          {templates.map((t) => {
            const active = value.includes(roleMarker(t.label));
            const saved = customTemplates.find((c) => c.id === t.id);
            return (
              <span key={t.id} className="agent-template-chip-group">
                <button
                  type="button"
                  className={`agent-template-chip${active ? " active" : ""}`}
                  onClick={() => toggle(t.id)}
                  title={t.summaryKey ? tr(t.summaryKey) : undefined}
                >
                  {t.label}
                </button>
                {onCreateRoleNode && (
                  <button
                    type="button"
                    className="agent-template-chip-node"
                    title={tr("flow.picker.addNode", { name: t.label })}
                    aria-label={tr("flow.picker.addNode", { name: t.label })}
                    onClick={() => addNodeFor(t, value, onChange)}
                  >
                    +
                  </button>
                )}
                {saved && deleteButton(saved)}
              </span>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="agent-template-picker-groups">
      {renderChipRow(tr("flow.picker.general"), AGENT_TEMPLATES)}
      {renderChipRow(tr("flow.picker.gameDev"), GAME_DEV_TEMPLATES)}
      {renderChipRow(tr("flow.picker.custom"), own)}
      {fromCatalog.length > 0 && (
        <div className="agent-template-picker">
          <span className="agent-template-picker-label">{tr("flow.picker.catalog")}</span>
          <div className="agent-template-chip-row">
            {fromCatalog.map((role) => {
              const active = target.value.includes(roleMarker(role.label));
              return (
                <span key={role.id} className="agent-template-chip-group">
                  <button
                    type="button"
                    className={`agent-template-chip${active ? " active" : ""}`}
                    aria-pressed={active}
                    title={`${role.source!.id} · ${role.source!.commit.slice(0, 7)}`}
                    onClick={() => pickRole(role, target.value, target.onChange)}
                  >
                    {role.label}
                  </button>
                  {deleteButton(role)}
                </span>
              );
            })}
          </div>
          <span className="muted">{tr(system ? "flow.picker.catalogSystem" : "flow.picker.catalogPrompt")}</span>
        </div>
      )}

      {!savingCustom ? (
        <button
          type="button"
          className="agent-template-chip agent-template-chip-add"
          disabled={!value.trim()}
          onClick={() => setSavingCustom(true)}
          title={tr("flow.picker.saveCustomTitle")}
        >
          {tr("flow.picker.addCustom")}
        </button>
      ) : (
        <div className="agent-template-custom-input-row">
          <input
            className="context-menu-input"
            value={newCustomLabel}
            onChange={(e) => setNewCustomLabel(e.target.value)}
            placeholder={tr("flow.picker.namePlaceholder")}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void confirmSaveCustom();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setSavingCustom(false);
                setNewCustomLabel("");
              }
            }}
          />
          <button type="button" onClick={() => void confirmSaveCustom()} disabled={!newCustomLabel.trim()}>
            {tr("flow.picker.save")}
          </button>
          <button
            type="button"
            onClick={() => {
              setSavingCustom(false);
              setNewCustomLabel("");
            }}
          >
            {tr("flow.picker.cancel")}
          </button>
        </div>
      )}
    </div>
  );
}
