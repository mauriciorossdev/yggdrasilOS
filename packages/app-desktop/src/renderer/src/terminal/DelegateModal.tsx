import { createPortal } from "react-dom";
import { XMarkIcon } from "@heroicons/react/20/solid";
import { useI18n } from "../i18n/index.js";
import type { FlowLink } from "./flowLinks.js";

type Props = {
  /** The pane delegating. */
  title: string;
  targets: FlowLink["targets"];
  targetId: string;
  onTarget: (leafId: string) => void;
  draft: string;
  onDraft: (text: string) => void;
  error: string | null;
  onSend: () => void;
  onClose: () => void;
};

/** Hands this pane's last output to a connected pane, editable first. */
export function DelegateModal({ title, targets, targetId, onTarget, draft, onDraft, error, onSend, onClose }: Props) {
  const { t } = useI18n();
  return createPortal(
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal delegate-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{t("term.pane.delegateFrom", { title })}</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            <XMarkIcon className="hero-icon" />
          </button>
        </div>
        {targets.length > 1 && (
          <label>
            {t("term.pane.sendTo")}
            <select value={targetId} onChange={(e) => onTarget(e.target.value)}>
              {targets.map((target) => (
                <option key={target.leafId} value={target.leafId}>
                  {target.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {targets.length === 1 && <p className="muted">{t("term.pane.sendToName", { name: targets[0]!.name })}</p>}
        <textarea
          className="delegate-textarea"
          value={draft}
          onChange={(e) => onDraft(e.target.value)}
          rows={10}
          autoFocus
        />
        {error && <p className="error">{error}</p>}
        <div className="agent-form-actions">
          <button type="button" onClick={onClose}>
            {t("term.pane.cancel")}
          </button>
          <button type="button" onClick={onSend} disabled={!draft.trim() || !targetId}>
            {t("term.pane.send")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
