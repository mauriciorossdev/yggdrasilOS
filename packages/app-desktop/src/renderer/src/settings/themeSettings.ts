import { DEFAULT_PRESET_ID, type ThemeSettings } from "@yggdrasil/ui-kit";

/** The settings that show a saved or shared theme: its four colors over the default preset. */
export function settingsForTheme(theme: { bg: string; surface: string; text: string; accent: string; paneCorners: "rounded" | "square" }): ThemeSettings {
  const { paneCorners, ...colors } = theme;
  return { presetId: DEFAULT_PRESET_ID, overrides: colors, ...(paneCorners === "square" ? { paneCorners: "square" as const } : {}) };
}
