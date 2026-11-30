import { useEffect, useState } from "react";
import type { TelemetryView } from "../../../main/telemetry.js";

/** The usage-data choice as main sees it; null while loading. */
export function useTelemetry(): TelemetryView | null {
  const [view, setView] = useState<TelemetryView | null>(null);
  useEffect(() => {
    const off = window.yggdrasil.telemetry.onChange(setView);
    void window.yggdrasil.telemetry.get().then(setView);
    return off;
  }, []);
  return view;
}
