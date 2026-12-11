import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  consumePendingTabRefresh,
  getCachedAlertsStatus,
  onTabRefresh,
  openAlertSettings,
  setAlertsMuted,
  subscribeAlertsStatus,
  type AlertsStatus,
} from "../lib/alerts";

export function useAlerts() {
  const status = useSyncExternalStore(subscribeAlertsStatus, getCachedAlertsStatus, getCachedAlertsStatus);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const seqRef = useRef(0);
  const [error, setError] = useState<string | null>(null);

  const setMuted = useCallback(async (muted: boolean): Promise<AlertsStatus | null> => {
    const prev = getCachedAlertsStatus();
    const needsPrompt = !muted && prev.permission === "prompt";
    if (needsPrompt && busyRef.current) return null;

    const seq = ++seqRef.current;
    if (needsPrompt) {
      busyRef.current = true;
      setBusy(true);
    }
    setError(null);
    try {
      return await setAlertsMuted(muted);
    } catch (e) {
      if (seq === seqRef.current) {
        setError(e instanceof Error ? e.message : "Could not update alert preference.");
      }
      return null;
    } finally {
      if (needsPrompt) {
        busyRef.current = false;
        setBusy(false);
      }
    }
  }, []);

  const openSettings = useCallback(async () => {
    setError(null);
    return openAlertSettings();
  }, []);

  return { status, busy, error, setMuted, openSettings };
}

export function useTabRefresh(key: string, onRefresh: () => void): void {
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;

  useEffect(() => {
    const run = () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      refreshRef.current();
    };
    if (consumePendingTabRefresh(key)) {
      run();
    }
    return onTabRefresh(key, run);
  }, [key]);
}
