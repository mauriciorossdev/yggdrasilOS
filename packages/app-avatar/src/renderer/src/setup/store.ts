import { useSyncExternalStore } from "react";

let open = false;
const listeners = new Set<() => void>();

export function setSetupOpen(next: boolean): void {
  open = next;
  listeners.forEach((listener) => listener());
}

export function useSetupOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
  );
}
