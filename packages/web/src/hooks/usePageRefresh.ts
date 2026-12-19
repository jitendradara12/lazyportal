import { useEffect, useRef, useState } from "react";
import { useShell } from "./useShell";
import { sessionCacheKey, getCacheGeneration, isCacheGenerationCurrent } from "./useFeature";
import { recordRefreshAttempt, shouldThrottleRefresh } from "../lib/portalSchedule";
import { getRefreshThrottleMs, getSessionStatus, type RefreshPage } from "../lib/portal";
import type { Session } from "../types";
import { selectionHaptic } from "../lib/nativeInteractions";

/** Capture the account before awaiting native routing. Claim the cooldown only
 * after that lookup and the calling page's eligibility checks have succeeded. */
export function useRefreshAttempt(page: RefreshPage, session: Session) {
  const lastAttempt = useRef({ key: "", at: 0 });
  const key = sessionCacheKey(`refresh.${page}`, session);
  const activeKey = useRef<string | null>(key);
  activeKey.current = key;
  useEffect(() => {
    activeKey.current = key;
    return () => { activeKey.current = null; };
  }, [key]);
  const captureScope = () => {
    const generation = getCacheGeneration();
    return () => activeKey.current === key && isCacheGenerationCurrent(generation);
  };
  const tryStart = (ms: number) => {
    const last = lastAttempt.current;
    if (shouldThrottleRefresh(key, ms) || (last.key === key && Date.now() - last.at < ms)) return false;
    selectionHaptic();
    lastAttempt.current = { key, at: Date.now() };
    recordRefreshAttempt(key);
    return true;
  };
  return { key, captureScope, tryStart };
}

const isOffline = () => navigator.onLine === false;

export function usePageRefresh(
  page: RefreshPage,
  session: Session,
  busy = false,
  onRun?: () => Promise<unknown>,
) {
  const shell = useShell();
  const [refreshing, setRefreshing] = useState(false);
  const pending = useRef(false);
  const { captureScope, tryStart } = useRefreshAttempt(page, session);
  const onRefresh = async () => {
    if (pending.current || busy || shell.isExpired || shell.isRecovering ||
        isOffline()) return;
    pending.current = true;
    const current = captureScope();
    try {
      const throttleMs = await getRefreshThrottleMs(page);
      if (!current() || getSessionStatus() !== "authenticated" || isOffline()) return;
      if (!onRun || !tryStart(throttleMs)) return;
      setRefreshing(true);
      try { await onRun(); } catch {}
    } finally {
      pending.current = false;
      setRefreshing(false);
    }
  };
  return { onRefresh, busy: busy || refreshing };
}
