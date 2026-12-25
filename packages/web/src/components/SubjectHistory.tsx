import { cacheUpdated } from "../lib/appEvents.ts";
import { memo, Suspense, useState, useEffect, useMemo, useContext, useCallback, useRef, type ComponentType } from "react";
import { prefersReducedMotion } from "../lib/motion";
import type { Session } from "../types";
import { rowSubId, type AttRow } from "../lib/attendanceCalc";
import { computeSubjectRowChecksum, doesSubjectNeedDeepFetch } from "../lib/portalSchedule";
import { TabActive, useAppBack } from "../hooks/useAppBack";
import { getSessionStatus, onSessionStatus } from "../lib/portal";
import {
  detailMetadata,
  getCachedSubjectDetailEntry,
  getSubjectCacheKey,
  readSubjectDetail,
  subjectDetailRequest,
  validSubjectComponent,
} from "../lib/subjectHistory";
import { pauseAttendanceSync } from "../lib/attendanceSync";
import { getCached, useFeature } from "../hooks/useFeature";
import { useSlowRequest } from "../hooks/useSlowRequest";

export interface SheetProps {
  row: AttRow & Record<string, unknown>;
  activeDetail: Record<string, Record<string, unknown>> | null;
  savedBreakdown: boolean;
  detail: ReturnType<typeof useSubjectDetail>;
  recovering: boolean;
  slow: boolean;
  isClosing: boolean;
  handleClose: () => void;
}

/** Full saved history stays visible; a first load can show completed components. */
export function useSubjectDetail(
  session: Session,
  row: AttRow & Record<string, unknown>,
  base: { registrationid?: string | null; registrationcode?: string | null },
) {
  const checksum = computeSubjectRowChecksum(row);
  const { key, snapshot, portalDay, version } = subjectDetailRequest(session, row, base);
  const validation = { provisional: false };
  const [, updateProgress] = useState(0);
  useEffect(() => {
    return cacheUpdated.subscribe(({ detail }) => {
      if (detail?.key === key) updateProgress((n) => n + 1);
    });
  }, [key]);
  const detail = useFeature<Record<string, Record<string, unknown>>>({
    run: (signal) => readSubjectDetail(session, row, base, signal, () => { validation.provisional = true; }),
    deps: [session, base.registrationid, base.registrationcode, rowSubId(row), checksum],
    cacheKey: getSubjectCacheKey(session.username ?? "", base.registrationid, row, session.instituteid),
    requestVersion: version,
    isFresh: () => {
      const entry = getCachedSubjectDetailEntry(session.username ?? "", base.registrationid, row, session.instituteid);
      return !doesSubjectNeedDeepFetch(row, entry.data, entry.updatedAt, entry.checksum, Date.now(), entry.provisional);
    },
    writeExtra: () => detailMetadata(row, base, validation.provisional),
  });
  const progress = getCached<Record<string, Record<string, unknown>>>(key);
  const partial = useMemo(() => progress.snapshot === snapshot && progress.portalDay === portalDay
    ? Object.fromEntries(Object.entries(progress.data ?? {}).filter((entry) => validSubjectComponent(row, entry as [string, Record<string, unknown>]))) : {},
  [progress.data, progress.snapshot, progress.portalDay, snapshot, portalDay, row]);
  return { ...detail, data: detail.data ?? (Object.keys(partial).length ? partial : null) };
}

export const SubjectHistory = memo(function SubjectHistory({
  Sheet,
  row,
  registrationid,
  registrationcode,
  session,
  cachedDetail,
  onDetailLoaded,
  onClose,
}: {
  row: AttRow & Record<string, unknown>;
  registrationid?: string;
  registrationcode?: string;
  session: Session;
  cachedDetail?: Record<string, Record<string, unknown>>;
  onDetailLoaded?: (subId: string, data: Record<string, Record<string, unknown>>, updatedAt?: number | null) => void;
  onClose: () => void;
  Sheet: ComponentType<SheetProps>;
}) {
  const [sessionStatus, setSessionStatus] = useState(getSessionStatus);
  useEffect(() => {
    const unsubscribe = onSessionStatus(setSessionStatus);
    setSessionStatus(getSessionStatus());
    return unsubscribe;
  }, []);
  const visible = useContext(TabActive);

  const base = { registrationid, registrationcode };
  const detail = useSubjectDetail(session, row, base);
  const entry = useMemo(
    () => getCachedSubjectDetailEntry(session.username ?? "", registrationid, row, session.instituteid),
    [session.username, session.instituteid, registrationid, row, detail.data, detail.updatedAt],
  );
  const needsFetch = useMemo(
    () => doesSubjectNeedDeepFetch(row, entry.data, entry.updatedAt, entry.checksum, Date.now(), entry.provisional),
    [row, entry.data, entry.updatedAt, entry.checksum, entry.provisional],
  );
  const pending = detail.loading || detail.refreshing || (!detail.error && needsFetch);
  useEffect(() => {
    if (visible && pending) return pauseAttendanceSync();
  }, [visible, pending]);

  const slow = useSlowRequest(pending);
  useEffect(() => {
    if (detail.data) onDetailLoaded?.(rowSubId(row), detail.data, detail.updatedAt);
  }, [onDetailLoaded, detail.data, detail.updatedAt, row]);

  const activeDetail = detail.data ?? cachedDetail ?? entry.data;
  const savedBreakdown = Boolean(activeDetail) && (entry.provisional || (activeDetail === entry.data
    ? needsFetch : doesSubjectNeedDeepFetch(row, activeDetail, entry.updatedAt, entry.checksum, Date.now(), entry.provisional)));

  // Keep the history request and Back handler mounted while the view downloads.
  const [isClosing, setIsClosing] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleClose = useCallback(() => {
    if (closeTimer.current !== null) return;
    setIsClosing(true);
    closeTimer.current = setTimeout(onClose, prefersReducedMotion() ? 0 : 180);
  }, [onClose]);

  useAppBack(true, handleClose);

  useEffect(() => () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleClose]);

  return (
    <Suspense fallback={
      <button type="button" className="att-opening" onClick={onClose}>
        Opening class history… <strong>Cancel</strong>
      </button>
    }>
      <Sheet
        row={row}
        activeDetail={activeDetail}
        savedBreakdown={savedBreakdown}
        detail={detail}
        recovering={sessionStatus === "recovering"}
        slow={slow}
        handleClose={handleClose}
        isClosing={isClosing}
      />
    </Suspense>
  );
});
