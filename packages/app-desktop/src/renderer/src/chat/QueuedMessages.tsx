import { useState } from "react";
import { PaperClipIcon } from "@heroicons/react/20/solid";
import type { QueuedMessageInfo } from "@yggdrasil/ui-kit";
import { useI18n } from "../i18n/index.js";

type Props = {
  items: QueuedMessageInfo[];
  paused: boolean;
  onResume: () => void;
  onEdit: (id: string, text: string) => void;
  onRemove: (id: string) => void;
  onSendNow: (id: string) => void;
};

/** What waits for its turn: it can still be changed, dropped or pushed into the running reply. */
export function QueuedMessages({ items, paused, onResume, onEdit, onRemove, onSendNow }: Props) {
  const { t } = useI18n();
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  if (items.length === 0) return null;

  const save = () => {
    const text = editing?.text.trim();
    if (editing && text) onEdit(editing.id, text);
    setEditing(null);
  };

  return (
    <ul className="chat-queue" aria-label={t("chat.queue.label")}>
      {paused && (
        <li className="chat-queue-paused" role="status">
          <span className="chat-queue-text">{t("chat.queue.paused")}</span>
          <button type="button" onClick={onResume}>
            {t("chat.queue.resume")}
          </button>
        </li>
      )}
      {items.map((item) => (
        <li key={item.id}>
          {editing?.id === item.id ? (
            <>
              <input
                autoFocus
                value={editing.text}
                aria-label={t("chat.queue.edit")}
                onChange={(e) => setEditing({ id: item.id, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter") save();
                  if (e.key === "Escape") setEditing(null);
                }}
              />
              <button type="button" onClick={save}>
                {t("chat.queue.save")}
              </button>
              <button type="button" onClick={() => setEditing(null)}>
                {t("chat.queue.cancel")}
              </button>
            </>
          ) : (
            <>
              <span className="chat-queue-text" title={item.text}>
                {item.attachmentText && <PaperClipIcon className="hero-icon" aria-label={t("chat.queue.attached")} />} {item.text}
              </span>
              <button type="button" title={t("chat.queue.sendNowTitle")} onClick={() => onSendNow(item.id)}>
                {t("chat.queue.sendNow")}
              </button>
              <button type="button" onClick={() => setEditing({ id: item.id, text: item.text })}>
                {t("chat.queue.edit")}
              </button>
              <button type="button" onClick={() => onRemove(item.id)}>
                {t("chat.queue.remove")}
              </button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
