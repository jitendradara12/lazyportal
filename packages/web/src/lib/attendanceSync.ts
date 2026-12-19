import { lastSyncKey } from "./storageKeys.ts";
import { attendanceSynced } from "./appEvents.ts";
import { features } from "@juet/core";
import { client } from "./portal";
import { getCached, setCached, sessionCacheKey, getCacheGeneration, isCacheGenerationCurrent } from "./featureCache";
import { combinedAttendance, isLabRow, overviewCounts, parseClassLogs, rowSubId, type AttData, type AttRow } from "./attendanceCalc";
import { doesSubjectNeedDeepFetch, computeSubjectRowChecksum, getPortalDayKey, FEATURE_TTL } from "./portalSchedule";
import { getCachedSubjectDetailEntry, refreshSubjectDetail, type SubjectDetailCacheEntry, type Detail } from "./subjectHistory";
import type { Semester, Session } from "../types";

interface AttLovData {
  header: { stynumber?: string } | null;
  semesters: Semester[];
}

function getCachedLov(session: Session): AttLovData | null {
  const cached = getCached<AttLovData>(sessionCacheKey("att.lov", session));
  if (cached.data?.semesters?.length && cached.updatedAt && Date.now() - cached.updatedAt < FEATURE_TTL.lov) {
    return cached.data;
  }
  return null;
}

function setCachedLov(
  session: Session,
  lov?: { header?: { stynumber?: string } | null; semesters?: Semester[] } | null,
): void {
  if (lov && (lov.header || lov.semesters?.length)) {
    setCached(sessionCacheKey("att.lov", session), {
      header: lov.header ?? null,
      semesters: lov.semesters ?? [],
    });
  }
}

export function resolveAttendanceSemester(data?: AttData | null): Semester | null {
  const semesters = data?.semesters;
  if (!semesters?.length) return null;
  if (data?.registrationid != null) {
    const matched = semesters.find((s) => String(s.registrationid) === String(data.registrationid));
    if (matched) return matched;
  }
  return semesters[0] ?? null;
}

/** Reuse registrations without extending the lifetime of the last real LOV read. */
export async function readAttendanceOverview(session: Session, signal?: AbortSignal) {
  const generation = getCacheGeneration();
  const lov = getCachedLov(session);
  const data = await features.getAttendance(client, session, lov ?? undefined, { signal });
  // Core preserves the supplied semester array when no LOV request was made.
  // A fallback/new lookup supplies a new array and deserves a new timestamp.
  if (!signal?.aborted && isCacheGenerationCurrent(generation) && data.semesters !== lov?.semesters) setCachedLov(session, data);
  // Never overwrite previously cached attendance rows with an empty response.
  if (!data?.rows?.length) {
    const cached = getCached<AttData>(sessionCacheKey("att.initial", session)).data;
    if (cached?.rows?.length) {
      throw new Error("Portal returned no attendance records");
    }
  }
  return data;
}

export interface AttendanceSyncState {
  phase: "idle" | "running" | "paused" | "complete" | "failed" | "cancelled";
  pending: Set<string>;
  done: number;
  total: number;
}

export function idleAttendanceSync(): AttendanceSyncState {
  return { phase: "idle", pending: new Set(), done: 0, total: 0 };
}

let openSheets = 0;
const resumeListeners = new Set<() => void>();

/** Let the open subject use the network before starting another queued subject. */
export function pauseAttendanceSync() {
  openSheets++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    openSheets--;
    if (openSheets === 0) {
      for (const resume of resumeListeners) resume();
      resumeListeners.clear();
    }
  };
}

async function waitForOpenSheets(signal?: AbortSignal, stopped?: AbortSignal) {
  while (openSheets > 0 && !signal?.aborted && !stopped?.aborted) await new Promise<void>((resolve) => {
    const resume = () => {
      resumeListeners.delete(resume);
      signal?.removeEventListener("abort", resume);
      stopped?.removeEventListener("abort", resume);
      resolve();
    };
    resumeListeners.add(resume);
    signal?.addEventListener("abort", resume, { once: true });
    stopped?.addEventListener("abort", resume, { once: true });
  });
}

async function waitForHistory<T>(read: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return read;
  let abort: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
  try { return await Promise.race([read, cancelled]); }
  finally { signal.removeEventListener("abort", abort!); }
}

/** Compare attendance records, not response metadata or array/property order. */
function detailSignature(detail: Detail | null) {
  if (!detail) return null;
  return JSON.stringify(["L", "T", "P"].map((type) => {
    const parsed = parseClassLogs(detail[type], type);
    return parsed ? [type, parsed.total, parsed.attended,
      parsed.classes.map((r) => `${r.datetime}|${r.isAttended}`).sort()] : [type, 0, 0];
  }));
}

function attendanceRowsChanged(before: AttRow[], after: AttRow[]) {
  const checksums = new Map(before.map((r) => [rowSubId(r), computeSubjectRowChecksum(r)]));
  return before.length !== after.length || after.some((r) => checksums.get(rowSubId(r)) !== computeSubjectRowChecksum(r));
}

// Live JUET sweep: c=6/8 return 200 (L takes ~26-40s, T ~2.3s, empty P ~0.8s);
// c=10 triggers 502. Cap total in-flight component POSTs at 6.
const MAX_CONCURRENT_COMPONENT_READS = 6;

function createComponentLimiter(
  maxConcurrent: number,
  stopSignal?: AbortSignal,
  onError?: (error: unknown) => void,
) {
  let active = 0;
  const waiters: (() => void)[] = [];
  return async <T>(run: () => Promise<T>): Promise<T> => {
    const abortErr = () => stopSignal?.reason ?? new DOMException("The operation was aborted", "AbortError");
    if (stopSignal?.aborted) throw abortErr();
    if (active >= maxConcurrent) await new Promise<void>((resolve) => waiters.push(resolve));
    if (stopSignal?.aborted) {
      waiters.shift()?.();
      throw abortErr();
    }
    active++;
    try {
      return await run();
    } catch (error) {
      onError?.(error);
      throw error;
    } finally {
      active--;
      waiters.shift()?.();
    }
  };
}

/** All syncs use overview checksums to avoid refetching unchanged history. */
export async function syncAttendanceDetails({
  session, rows, base, isCurrent = () => true, onDetail, onProgress, overviewUpdatedAt, signal, forceProvisional = false,
}: {
  session: Session;
  rows: AttRow[];
  base: { registrationid?: string | null; registrationcode?: string | null };
  isCurrent?: () => boolean;
  onDetail?: (id: string, data: Detail) => void;
  onProgress?: (state: AttendanceSyncState) => void;
  signal?: AbortSignal;
  /** Time of the real overview read, so cache-only visits cannot claim a new sync. */
  overviewUpdatedAt?: number | null;
  forceProvisional?: boolean;
}) {
  const cachedEntry = (row: AttRow) =>
    getCachedSubjectDetailEntry(session.username ?? "", base.registrationid, row, session.instituteid);
  const needsDeepFetch = (row: AttRow, entry: SubjectDetailCacheEntry) =>
    (forceProvisional && entry.provisional) || doesSubjectNeedDeepFetch(
      row, entry.data, entry.updatedAt, entry.checksum, Date.now(), entry.provisional,
    );
  const local: { row: AttRow; id: string; entry: SubjectDetailCacheEntry }[] = [];
  const urgent: typeof local = [];
  const regular: typeof local = [];
  for (const row of rows) {
    const entry = cachedEntry(row);
    if (!needsDeepFetch(row, entry)) continue;
    const item = { row, entry, id: rowSubId(row) };
    if (!features.hasSubjectAttendanceRequests(row)) {
      local.push(item);
      continue;
    }
    const pct = combinedAttendance(row).pctNum;
    (pct !== null && pct < 75 ? urgent : regular).push(item);
  }
  // Only empty labs measured fast. Start one lecture and one mixed subject
  // alongside tutorials and unreported labs. Defer labs with attendance data.
  function order(batch: typeof local) {
    const mixed: typeof local = [], lectures: typeof local = [];
    const early: typeof local = [], labs: typeof local = [];
    for (const item of batch) {
      const { row } = item;
      const has = (type: string) => features.getAttendanceComponentIds(row[`${type}subjectcomponentid`]).length > 0;
      if (has("L")) {
        (has("T") || has("P") ? mixed : lectures).push(item);
      } else if (isLabRow(row) && (String(row.Ppercentage ?? "").trim() || overviewCounts(row, "P")[0] != null)) {
        labs.push(item);
      } else early.push(item);
    }
    return [...lectures.slice(0, 1), ...mixed.slice(0, 1), ...early, ...mixed.slice(1), ...lectures.slice(1), ...labs];
  }
  const queue = local.concat(order(urgent), order(regular));
  let nextIndex = 0;
  const total = queue.length;
  const pending = new Set(queue.map(({ id }) => id));
  let done = 0;
  let changed = false;
  let paused = false;
  let syncedAt = overviewUpdatedAt ?? 0;
  const errors: unknown[] = [];
  const portalDay = getPortalDayKey();
  const current = () => !signal?.aborted && isCurrent() && getPortalDayKey() === portalDay;
  // A terminal read stops new work, but already running siblings may still
  // save a result. Only the final report decides complete/failed/cancelled.
  const stopped = new AbortController();
  const limitComponent = createComponentLimiter(
    MAX_CONCURRENT_COMPONENT_READS,
    stopped.signal,
    (error) => { if (current() && features.isAttendanceUnavailable(error)) stopped.abort(); },
  );
  const progress = (phase: AttendanceSyncState["phase"] = paused ? "paused" : "running") => {
    if (isCurrent()) onProgress?.({ phase, pending: new Set(pending), done, total });
  };
  progress();
  const worker = async () => {
    while (nextIndex < total && !stopped.signal.aborted) {
      if (!current()) { stopped.abort(); break; }
      if (nextIndex >= local.length) {
        if (openSheets > 0 && !paused) { paused = true; progress(); }
        await waitForOpenSheets(signal, stopped.signal);
      }
      if (!current()) { stopped.abort(); break; }
      if (stopped.signal.aborted) break;
      if (paused && openSheets === 0) { paused = false; progress(); }
      if (nextIndex >= total) break;
      const { row, entry, id } = queue[nextIndex++];
      try {
        // A sheet may have loaded this queued subject while the worker was
        // busy. Recheck at dequeue time, not just when the batch was created.
        const latest = cachedEntry(row);
        const needsRead = needsDeepFetch(row, latest);
        const result = needsRead ? await waitForHistory(refreshSubjectDetail(session, row, base, () => {
          if (current()) stopped.abort();
        }, limitComponent), signal)
          : { data: latest.data!, updatedAt: latest.updatedAt };
        if (!current()) { stopped.abort(); break; }
        syncedAt = Math.max(syncedAt, result.updatedAt ?? 0);
        changed ||= detailSignature(entry.data) !== detailSignature(result.data);
        onDetail?.(id, result.data);
      } catch (error) {
        if (!current()) { stopped.abort(); break; }
        if (!stopped.signal.aborted || error !== stopped.signal.reason) errors.push(error);
        if (features.isAttendanceUnavailable(error)) stopped.abort();
      } finally {
        pending.delete(id);
        done++;
        if (!stopped.signal.aborted && done < total) progress();
      }
    }
  };
  // Match subject workers to component slots so fast T/P completions let the
  // next slow L subject start immediately instead of waiting for a whole subject.
  await Promise.all(Array.from({ length: Math.min(MAX_CONCURRENT_COMPONENT_READS, total) }, worker));
  const cancelled = !current();
  const complete = !cancelled && errors.length === 0 && done === total;
  progress(cancelled ? "cancelled" : complete ? "complete" : "failed");
  if (complete) recordLastSync(syncedAt);
  const provisional = rows.some((row) => cachedEntry(row).provisional);
  return { changed, errors, complete, provisional };
}

export function recordLastSync(syncedAt: number) {
  if (syncedAt <= 0) return;
  try {
    const previous = Number(localStorage.getItem(lastSyncKey));
    if (!Number.isFinite(previous) || syncedAt > previous) {
      localStorage.setItem(lastSyncKey, String(syncedAt));
      attendanceSynced.emit();
    }
  } catch {}
}

export async function runManualAttendanceRefresh({
  readOverview, baselineRows, syncDetails = true, ...sync
}: Omit<Parameters<typeof syncAttendanceDetails>[0], "rows" | "base" | "overviewUpdatedAt"> & {
  readOverview: () => Promise<AttData>;
  baselineRows: AttRow[];
  syncDetails?: boolean;
}) {
  const portalDay = getPortalDayKey();
  const current = () => !sync.signal?.aborted && (sync.isCurrent?.() ?? true) && getPortalDayKey() === portalDay;
  if (!current()) return null;
  const fresh = await readOverview();
  const overviewUpdatedAt = Date.now();
  if (!current()) return null;
  const semester = resolveAttendanceSemester(fresh);
  if (!fresh?.rows?.length || !semester?.registrationid) throw new Error("Portal returned no attendance records");
  const rowsChanged = attendanceRowsChanged(baselineRows, fresh.rows);
  if (!syncDetails) {
    recordLastSync(overviewUpdatedAt);
    const provisional = fresh.rows.some((row) =>
      getCachedSubjectDetailEntry(sync.session.username ?? "", semester.registrationid, row, sync.session.instituteid).provisional,
    );
    return { changed: rowsChanged, provisional };
  }
  const result = await syncAttendanceDetails({
    ...sync,
    rows: fresh.rows,
    base: { registrationid: semester.registrationid, registrationcode: semester.registrationcode },
    overviewUpdatedAt,
    forceProvisional: true,
  });
  if (!current()) return null;
  if (!result.complete) throw result.errors[0] ?? new Error("Attendance refresh did not finish. Please try again.");
  return { changed: rowsChanged || result.changed, provisional: result.provisional };
}
