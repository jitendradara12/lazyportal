import type { Session } from "../types";

// Keep the existing DOM event names and payloads for older listeners.
function appEvent<T = void>(name: string) {
  return {
    emit(detail: T) {
      window.dispatchEvent(new CustomEvent(name, { detail }));
    },
    subscribe(listener: (event: CustomEvent<T>) => void) {
      window.addEventListener?.(name, listener);
      return () => window.removeEventListener?.(name, listener);
    },
  };
}

export const attendanceSynced = appEvent("juet:sync");
export const refreshAttendance = appEvent<{ force?: boolean } | void>("juet:refresh-attendance");
export const cacheUpdated = appEvent<{ key: string }>("juet:cache-updated");
export const preferenceChanged = appEvent<{ key: string; value: string | null }>("juet:persistent-state");
export const sessionRenewed = appEvent<Session>("juet:renewed");
