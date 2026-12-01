import type { ApprovalMode } from "../types.js";

const MODES: ApprovalMode[] = ["auto", "auto-safe", "plan", "restrict", "yolo"];
// Per project, and in this app's own storage: a file inside the repo could hand a clone "yolo".
const key = () => `yggdrasil.approvalMode.${window.yggdrasil.projectId}`;

/** The mode last picked for this project; "auto" (shown as Manual) until one is. */
export function savedApprovalMode(): ApprovalMode {
  try {
    const saved = localStorage.getItem(key()) as ApprovalMode | null;
    return saved && MODES.includes(saved) ? saved : "auto";
  } catch {
    return "auto";
  }
}

export function saveApprovalMode(mode: ApprovalMode): void {
  try {
    localStorage.setItem(key(), mode);
  } catch {
    // Storage unavailable: the choice just doesn't persist.
  }
}
