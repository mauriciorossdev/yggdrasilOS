import { isLightColor, mixHex } from "./color.js";
import type { ThemeCore } from "./types.js";

// Colors for the surfaces that cannot read CSS variables themselves (xterm and
// Monaco take plain color strings), derived from the same four core colors.

const LIGHT_ANSI = {
  black: "#1f1f1f",
  red: "#b3261e",
  green: "#1c7236",
  yellow: "#8a5a00",
  blue: "#1d57b0",
  magenta: "#8e2f8a",
  cyan: "#0b6e75",
  white: "#5c5c5c",
  brightBlack: "#6b6b6b",
  brightRed: "#c4382a",
  brightGreen: "#238443",
  brightYellow: "#9a6700",
  brightBlue: "#2a69c7",
  brightMagenta: "#a43ea0",
  brightCyan: "#12808a",
  brightWhite: "#3a3a3a",
};

/** xterm's `minimumContrastRatio`: CLIs pick their own colors for a dark background, so on a light one they get darkened. */
export function terminalContrast(core: ThemeCore): number {
  return isLightColor(core.bg) ? 4.5 : 1;
}

export function terminalColors(core: ThemeCore) {
  return {
    background: mixHex(core.bg, core.surface, 0.4),
    foreground: core.text,
    cursor: core.accent,
    cursorAccent: core.bg,
    selectionBackground: mixHex(core.bg, core.accent, 0.4),
    // xterm's own palette is made for dark backgrounds: its yellows and whites vanish on a light one.
    ...(isLightColor(core.bg) ? LIGHT_ANSI : {}),
  };
}

export function monacoThemeData(core: ThemeCore) {
  return {
    base: isLightColor(core.bg) ? ("vs" as const) : ("vs-dark" as const),
    inherit: true,
    rules: [],
    colors: {
      "editor.background": mixHex(core.bg, core.surface, 0.4),
      "editor.foreground": core.text,
      "editorLineNumber.foreground": mixHex(core.bg, core.text, 0.4),
      "editorLineNumber.activeForeground": core.text,
      "editorCursor.foreground": core.accent,
      "editor.selectionBackground": mixHex(core.bg, core.accent, 0.4),
      "editor.lineHighlightBackground": mixHex(core.bg, core.surface, 0.7),
      "editorWidget.background": core.surface,
      "diffEditor.insertedTextBackground": "#8fd19e22",
      "diffEditor.removedTextBackground": "#e0715c22",
    },
  };
}
