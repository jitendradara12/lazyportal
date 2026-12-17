import { useEffect, useRef, useState } from "react";
import type { Session } from "../../types";
import type { AttData, AttRow } from "../../lib/attendanceCalc";
import { canAutoSyncAttendanceDetails, getRefreshThrottleMs, getSessionStatus } from "../../lib/portal";
import { getCacheGeneration, isCacheGenerationCurrent, sessionCacheKey } from "../../lib/featureCache";
import { idleAttendanceSync, readAttendanceOverview, recordLastSync, resolveAttendanceSemester,
  runManualAttendanceRefresh, syncAttendanceDetails } from "../../lib/attendanceSync";
import { isCurrentPortalDay, subscribePortalDayRollover, shouldThrottleRefresh,
  isAttendanceUnchangedCoolingDown, recordAttendanceUnchanged, REFRESH_THROTTLE_MS } from "../../lib/portalSchedule";
import { useFeature } from "../useFeature";
import { useRefreshAttempt } from "../usePageRefresh";
import { useTabRefresh } from "../useAlerts";
import { useSubjectSnapshots } from "./useSubjectSnapshots";

const NO_ROWS: AttRow[] = [];

function readSyncTime() {
  try {
    const raw = localStorage.getItem("juet.portal.last_sync");
    return raw ? Number(raw) : null;
  } catch {
    return null;
  }
}

function useLastSync() {
  const [lastSync, setLastSync] = useState(readSyncTime);
  useEffect(() => {
    const update = () => {
      const value = readSyncTime();
      if (value !== null) setLastSync(value);
    };
    window.addEventListener("storage", update);
    window.addEventListener("juet:sync", update);
    return () => {
      window.removeEventListener("storage", update);
      window.removeEventListener("juet:sync", update);
    };
  }, []);
  return lastSync;
}

function readRouting() {
  return Promise.all([getRefreshThrottleMs("attendance"), canAutoSyncAttendanceDetails()]);
}

export function useAttendance(session: Session, isExpired: boolean, isRecovering: boolean) {
  const lastSync = useLastSync();
  const { key: refreshKey, captureScope, tryStart } = useRefreshAttempt("attendance", session);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [detailSyncError, setDetailSyncError] = useState<string | null>(null);
  const [detailSyncAttempt, setDetailSyncAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showNotice = (msg: string, ms: number) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(msg);
    noticeTimer.current = setTimeout(() => setNotice(null), ms);
  };
  const manualController = useRef<AbortController | null>(null);
  const [syncState, setSyncState] = useState(idleAttendanceSync);
  const syncingHistory = syncState.phase === "running" || syncState.phase === "paused";
  const [throttleMs, setThrottleMs] = useState<number>(REFRESH_THROTTLE_MS);
  const [autoSyncDetails, setAutoSyncDetails] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    void readRouting().then(([ms, canAutoSync]) => {
      if (active) {
        setThrottleMs(ms);
        setAutoSyncDetails(canAutoSync);
      }
    });
    const unsubscribeRollover = subscribePortalDayRollover(() => {});
    return () => {
      active = false;
      unsubscribeRollover();
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  const att = useFeature<AttData>({
    run: (signal) => readAttendanceOverview(session, signal, manualController.current !== null),
    deps: [session],
    cacheKey: sessionCacheKey("att.initial", session),
    isFresh: isCurrentPortalDay,
  });
  const initial = att.data;
  const sem = resolveAttendanceSemester(initial);
  const semId = sem?.registrationid != null ? String(sem.registrationid) : null;
  useEffect(() => {
    setIsRefreshing(false);
    setRefreshError(null);
    setDetailSyncError(null);
    setSyncState(idleAttendanceSync());
    return () => {
      manualController.current?.abort();
      manualController.current = null;
    };
  }, [refreshKey]);
  const attUpdatedAtRef = useRef(att.updatedAt);
  attUpdatedAtRef.current = att.updatedAt;
  useEffect(() => {
    const onRefreshAttendance = (event: Event) => {
      const force = (event as CustomEvent<{ force?: boolean }>).detail?.force === true;
      if (force || !isCurrentPortalDay(attUpdatedAtRef.current)) {
        att.retry();
      }
    };
    window.addEventListener("juet:refresh-attendance", onRefreshAttendance);
    return () => window.removeEventListener("juet:refresh-attendance", onRefreshAttendance);
  }, [att.retry]);

  useTabRefresh("attendance", att.retry);

  const rows = initial?.rows ?? NO_ROWS;

  const loading = att.loading;

  const { subjectStates, detailAvailable, requiresHistory } = useSubjectSnapshots(session, semId, rows);

  useEffect(() => {
    if (isExpired) {
      setIsRefreshing(false);
      setSyncState(idleAttendanceSync());
    }
  }, [isExpired]);

  // Wait for today's overview before fetching logs, otherwise the old row
  // checksum can launch a second wave of identical reads when it is replaced.
  useEffect(() => {
    if (!rows.length || isExpired || isRefreshing || manualController.current ||
      att.refreshing || !isCurrentPortalDay(att.updatedAt) || refreshError) {
      if (!manualController.current) setSyncState((previous) => previous.phase === "idle" ? previous : idleAttendanceSync());
      return;
    }
    setDetailSyncError(null);
    // The displayed rows already track both local writes and cross-tab updates.
    // Only a missing or stale subject needs the more expensive sync queue.
    if (!autoSyncDetails || !requiresHistory()) {
      setSyncState((previous) => previous.phase === "idle" ? previous : idleAttendanceSync());
      if (att.updatedAt) recordLastSync(att.updatedAt);
      return;
    }

    const generation = getCacheGeneration();
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isCacheGenerationCurrent(generation) && getSessionStatus() !== "expired";
    void syncAttendanceDetails({
      session: sessionRef.current,
      rows,
      overviewUpdatedAt: att.updatedAt,
      base: { registrationid: sem?.registrationid, registrationcode: sem?.registrationcode },
      isCurrent: current,
      signal: controller.signal,
      onDetail: detailAvailable,
      onProgress: setSyncState,
    }).then((result) => {
      if (current() && !result.complete) setDetailSyncError("Some class details could not be updated. Retry to load the remaining subjects.");
    });
    return () => controller.abort();
  }, [
    rows,
    semId,
    session.username,
    session.enrollmentno,
    session.instituteid,
    sem?.registrationid,
    sem?.registrationcode,
    isExpired,
    isRefreshing,
    refreshError,
    att.refreshing,
    att.updatedAt,
    detailSyncAttempt,
    autoSyncDetails,
    detailAvailable,
    requiresHistory,
  ]);

  const isSyncing = !isExpired && (isRefreshing || loading || att.refreshing || syncingHistory);

  // Attendance owns both retries. A separate SectionError subscription would
  // race this handler when connectivity returns during an overview failure.
  useEffect(() => {
    if (isExpired || isSyncing || refreshError) return;
    let hidden = document.visibilityState === "hidden";
    const resume = () => {
      if (manualController.current || getSessionStatus() === "expired" ||
          document.visibilityState !== "visible" || navigator.onLine === false) return;
      if (att.error) {
        att.retry();
      } else if (autoSyncDetails && isCurrentPortalDay(att.updatedAt) &&
                 (detailSyncError || requiresHistory())) {
        setDetailSyncAttempt(attempt => attempt + 1);
      }
    };
    const visibility = () => {
      const wasHidden = hidden;
      hidden = document.visibilityState !== "visible";
      if (wasHidden && !hidden) resume();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("online", resume);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("online", resume);
    };
  }, [isExpired, isSyncing, refreshError, att.error, att.retry, att.updatedAt, autoSyncDetails, detailSyncError, requiresHistory]);

  const handleRefresh = async () => {
    if (manualController.current || isSyncing || isExpired || isRecovering || navigator.onLine === false) return;

    const controller = new AbortController();
    manualController.current = controller;
    const sameScope = captureScope();
    const current = () => !controller.signal.aborted && sameScope() && getSessionStatus() !== "expired";
    try {
      const [cooldownMs, syncDetails] = await readRouting();
      if (!controller.signal.aborted) {
        setThrottleMs(cooldownMs);
        setAutoSyncDetails(syncDetails);
      }
      if (!current()) return;
      const usesProxy = cooldownMs >= REFRESH_THROTTLE_MS;
      if (usesProxy && isAttendanceUnchangedCoolingDown(session)) {
        showNotice("Already checked within the last hour", 2500);
        return;
      }
      if (!tryStart(cooldownMs)) {
        showNotice("Please wait a few seconds to refresh", 2000);
        return;
      }

      setRefreshError(null);
      setDetailSyncError(null);
      setNotice(null);
      setIsRefreshing(true);
      setSyncState(idleAttendanceSync());
      const baselineRows = rows;

      // Joins an automatic overview read if one is already pending. All callers
      // share its cache write, so a late older response cannot replace this one.
      const result = await runManualAttendanceRefresh({
        session,
        baselineRows,
        readOverview: att.refresh,
        isCurrent: current,
        signal: controller.signal,
        syncDetails,
        onDetail: detailAvailable,
        onProgress: setSyncState,
      });
      if (!result) return;
      if (!result.changed && !result.provisional) {
        if (usesProxy) recordAttendanceUnchanged(session);
        showNotice("Up to date with portal", 2500);
      }
    } catch (err: unknown) {
      if (current()) setRefreshError(err instanceof Error ? err.message : String(err));
    } finally {
      if (manualController.current === controller) {
        manualController.current = null;
        setIsRefreshing(false);
        setDetailSyncAttempt((n) => n + 1);
        setSyncState(idleAttendanceSync());
      }
    }
  };

  const error = refreshError ?? att.error ?? detailSyncError;
  const retry = refreshError ? handleRefresh : att.error ? att.retry
    : () => setDetailSyncAttempt((attempt) => attempt + 1);

  return {
    rows, initial, loading, sem, subjectStates, detailAvailable,
    syncState, syncingHistory, isSyncing, lastSync, notice, error, retry, handleRefresh,
    throttled: !isSyncing && shouldThrottleRefresh(refreshKey, throttleMs),
  };
}
