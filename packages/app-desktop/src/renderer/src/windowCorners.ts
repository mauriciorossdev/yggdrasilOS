// The window is frameless, so the OS clips its corners: every CSS curve that hugs one
// (--ygg-window-radius) has to match, or the project-color border disappears in the corner.

/** Windows 11 (DWM) and macOS before 26 are drawn with 8px; macOS 26 rounds much more. */
export function windowRadius(platform: string, macOSMajor: number | undefined, fullScreen: boolean): number {
  if (platform !== "darwin") return 8;
  if (fullScreen) return 0;
  return macOSMajor !== undefined && macOSMajor >= 26 ? 16 : 8;
}

export function installWindowCorners(): void {
  const { platform, macOSMajor, window: win } = window.yggdrasil;
  const apply = (fullScreen: boolean) =>
    document.documentElement.style.setProperty("--ygg-window-radius", `${windowRadius(platform, macOSMajor, fullScreen)}px`);
  apply(false);
  if (platform !== "darwin") return;
  // Ask again on every change: "maximize" is also reported for a zoomed window, whose corners stay round.
  const refresh = () => void win.isMaximized().then(apply);
  refresh();
  win.onMaximizedChange(refresh);
}
