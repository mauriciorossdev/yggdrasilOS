export const theme = {
  primary: "#7C3AED",
  secondary: "#06B6D4",
  success: "#10B981",
  warning: "#F59E0B",
  error: "#EF4444",
  muted: "#6B7280",
  text: "#E5E7EB",
  dim: "#9CA3AF",
  border: "#374151",
  bg: "",
  accent: "#A78BFA",

  user: "#60A5FA",
  assistant: "#34D399",
  system: "#FBBF24",
  tool: "#F472B6",

  /** Background of the messages the user sent, a shade lighter than the pane. */
  userBg: "#464C55",

  /**
   * The event bar between the conversation and the input: cyan on a deep teal, apart from the other roles (user blue,
   * assistant green, system amber, tool pink) and from the status bar's grey and orange.
   */
  eventBar: {
    bg: "#0E3B47",
    fg: "#67E8F9",
    accent: "#22D3EE",
  },

  statusBar: {
    bg: "#1F2937",
    fg: "#9CA3AF",
    // Same as the desktop app's --ygg-accent.
    accent: "#D97757",
  },
} as const;
