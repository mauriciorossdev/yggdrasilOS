const KEY = "yggdrasil.claudeUserSettings";

/** Whether the Claude Code engine loads the user's own settings. Off unless they turned it on. */
export function usesClaudeUserSettings(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setUsesClaudeUserSettings(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    // Storage unavailable: the choice just doesn't persist.
  }
}
