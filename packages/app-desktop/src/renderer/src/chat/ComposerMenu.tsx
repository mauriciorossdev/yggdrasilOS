import { useCallback, useRef, useState } from "react";
import { AdjustmentsHorizontalIcon, CheckIcon, ChevronLeftIcon } from "@heroicons/react/20/solid";
import { useDismiss } from "@yggdrasil/ui-kit";
import type { ApprovalMode } from "../types.js";
import { useI18n } from "../i18n/index.js";
import type { ComposerProps } from "./ComposerToolbar.js";

type Entry = { key: string; label: string; checked?: boolean; group?: string; separated?: boolean; run: () => void };
type Section = { id: string; label: string; value?: string; disabled?: boolean; entries: Entry[] };

/**
 * ComposerToolbar's choices behind a single button, for columns too narrow for
 * a row of pickers: a menu of sections, each opening its options beside it.
 */
export function ComposerMenu({
  agents,
  activeAgentId,
  onSelectAgent,
  onManageAgents,
  providers,
  modelOverride,
  onSelectModel,
  mode,
  onSelectMode,
  terminalPanes,
  onOpenTerminalPanel,
  engines = [],
  sessionEngine = null,
  hasMessages = false,
}: ComposerProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  // Where the menu hangs from (the button's corner at the moment it opened); null while closed.
  const [anchor, setAnchor] = useState<{ right: number; bottom: number } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const close = useCallback(() => {
    setAnchor(null);
    setOpenId(null);
  }, []);
  useDismiss(ref, close, !!anchor);

  const engine = engines.find((e) => e.id === activeAgentId);
  const offered = hasMessages && !sessionEngine ? [] : engines;
  // An engine brings its own models: the providers' ones don't apply to it.
  const modelGroups = engine ? [{ id: engine.provider, label: engine.label, models: engine.models }] : providers;
  const modes: Array<[ApprovalMode, string]> = [
    ["auto", t("chat.composer.modeManual")],
    ["auto-safe", t("chat.composer.modeAuto")],
    ["plan", t("chat.composer.modePlan")],
    ["restrict", t("chat.composer.modeRestrict")],
    ["yolo", t("chat.composer.modeYolo")],
  ];
  const agentChoices = [
    ...agents.map((a) => ({ id: a.id, label: a.label ?? a.id })),
    ...offered.map((e) => ({ id: e.id, label: t("chat.engine.option", { engine: e.label }) })),
  ];
  const modelChoices = modelGroups.flatMap((p) =>
    p.models.map((m) => ({ provider: p.id, group: p.label, model: m.id, label: m.label })),
  );
  const isModel = (c: { provider: string; model: string }) =>
    modelOverride?.provider === c.provider && modelOverride.model === c.model;
  const modeLabel = modes.find(([id]) => id === mode)?.[1] ?? mode;

  const sections: Section[] = [
    {
      id: "agent",
      label: t("chat.composer.agent"),
      value: agentChoices.find((a) => a.id === activeAgentId)?.label ?? engine?.label,
      entries: [
        // A conversation tied to an engine keeps it: only managing agents is left.
        ...(sessionEngine ? [] : agentChoices).map((a) => ({
          key: a.id,
          label: a.label,
          checked: a.id === activeAgentId,
          run: () => onSelectAgent(a.id),
        })),
        { key: "manage", label: t("chat.composer.manageAgents"), separated: !sessionEngine, run: onManageAgents },
      ],
    },
    {
      id: "model",
      label: t("chat.composer.model"),
      value: modelChoices.find(isModel)?.label ?? t("chat.menu.defaultModel"),
      disabled: modelGroups.length === 0,
      entries: [
        { key: "default", label: t("chat.composer.defaultModel"), checked: !modelOverride, run: () => onSelectModel(null) },
        ...modelChoices.map((c) => ({
          key: `${c.provider}::${c.model}`,
          label: c.label,
          group: c.group,
          checked: isModel(c),
          run: () => onSelectModel({ provider: c.provider, model: c.model }),
        })),
      ],
    },
    {
      id: "mode",
      label: t("chat.menu.mode"),
      value: modeLabel,
      entries: modes.map(([id, label]) => ({ key: id, label, checked: id === mode, run: () => onSelectMode(id) })),
    },
  ];
  if (onOpenTerminalPanel && terminalPanes && terminalPanes.length > 0) {
    sections.push({
      id: "terminal",
      label: t("chat.menu.terminal"),
      entries: terminalPanes.map((p) => ({ key: p.id, label: p.title, run: () => onOpenTerminalPanel(p.id) })),
    });
  }
  const open = sections.find((s) => s.id === openId);

  return (
    <div className="composer-toolbar" ref={ref}>
      <button
        type="button"
        className="composer-pill composer-menu-button"
        title={t("chat.menu.button")}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={(e) => {
          if (anchor) return close();
          const r = e.currentTarget.getBoundingClientRect();
          setAnchor({ right: Math.max(8, window.innerWidth - r.right), bottom: window.innerHeight - r.top + 6 });
        }}
      >
        <AdjustmentsHorizontalIcon className="hero-icon" />
        {/* The mode stays in sight: it decides what runs without asking. */}
        {t("chat.menu.button")} · {modeLabel}
      </button>
      {anchor && (
        <div className="composer-menu" style={anchor}>
          {open && (
            <div className="context-menu composer-menu-sub" role="menu" aria-label={open.label}>
              {open.entries.map((entry, i) => (
                <div key={entry.key}>
                  {entry.group && entry.group !== open.entries[i - 1]?.group && (
                    <div className="context-menu-label">{entry.group}</div>
                  )}
                  {entry.separated && <div className="context-menu-separator" />}
                  <button
                    type="button"
                    className="context-menu-item composer-menu-item"
                    role={entry.checked === undefined ? "menuitem" : "menuitemradio"}
                    aria-checked={entry.checked}
                    onClick={() => {
                      close();
                      entry.run();
                    }}
                  >
                    <span>{entry.label}</span>
                    {entry.checked && <CheckIcon className="hero-icon" />}
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="context-menu composer-menu-root" role="menu">
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                className={s.id === openId ? "context-menu-item composer-menu-item active" : "context-menu-item composer-menu-item"}
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={s.id === openId}
                disabled={s.disabled}
                onClick={() => setOpenId(s.id)}
                onPointerEnter={() => !s.disabled && setOpenId(s.id)}
              >
                <ChevronLeftIcon className="hero-icon" />
                <span>{s.label}</span>
                {s.value && <span className="composer-menu-value">{s.value}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
