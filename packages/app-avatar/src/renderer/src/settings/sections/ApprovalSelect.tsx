import { t, type Key } from "../../i18n/index.js";
import type { ApprovalLevel } from "../../types.js";

export const LEVELS: Array<{ id: ApprovalLevel; label: Key }> = [
  { id: "restrict", label: "approvals.restrict" },
  { id: "auto", label: "approvals.auto" },
  { id: "auto-safe", label: "approvals.autoSafe" },
  { id: "yolo", label: "approvals.yolo" },
];

export function ApprovalSelect({ value, onChange }: { value: ApprovalLevel; onChange: (level: ApprovalLevel) => void }) {
  return (
    <>
      <label>
        {t("handsfree.approvals")}
        <select value={value} onChange={(e) => onChange(e.target.value as ApprovalLevel)}>
          {LEVELS.map((level) => (
            <option key={level.id} value={level.id}>
              {t(level.label)}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">{t("handsfree.deleteAsks")}</p>
    </>
  );
}
