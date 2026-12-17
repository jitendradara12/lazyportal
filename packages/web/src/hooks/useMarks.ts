import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { features } from "@juet/core";
import type { Semester, Session } from "../types";
import { client, transport } from "../lib/portal";
import { isCurrentPortalDay } from "../lib/portalSchedule";
import { preloadPdfDecoder, readPdfText } from "../lib/readPdfText";
import { diffMarkRows, markRowKey, mergeMarkRows, type MarkRow } from "../lib/marks";
import {
  getCached, getFeatureProgress, isFeaturePending, publishProgress, requestFeature,
  sessionCacheKey, setCached, subscribeFeatureRequest,
} from "../lib/featureCache";
import { useTabRefresh } from "./useAlerts";
import { useFeature } from "./useFeature";
import { useSemester } from "./useSemester";

interface Detail {
  rows: MarkRow[];
  updatedKeys?: string[];
  historyRecovered?: boolean;
  historyError?: string;
}

interface Index {
  semesters: Semester[];
  registrationid?: string | null;
}

function useProgress<T>(key: string | undefined) {
  const subscribe = useCallback((notify: () => void) =>
    key ? subscribeFeatureRequest(key, notify) : () => {}, [key]);
  return useSyncExternalStore(subscribe, () => getFeatureProgress<T>(key), () => undefined);
}

const indexKey = (session: Session) => sessionCacheKey("marks.latest", session);
const termKey = (session: Session, id: string) => sessionCacheKey("marks.detail", session, id);
const defaultId = (index: Index | null) => index?.registrationid ?? index?.semesters[0]?.registrationid;

// Older clients stored the default semester inside the index. Leave that
// snapshot readable offline until a successful refresh replaces the index.
function savedTerm(session: Session, id: string) {
  const entry = getCached<Detail>(termKey(session, id));
  const legacy = getCached<Index & Detail>(indexKey(session));
  if (legacy.data?.rows && String(defaultId(legacy.data)) === id &&
      (!entry.data || (legacy.updatedAt ?? 0) > (entry.updatedAt ?? 0))) return legacy;
  return entry;
}

// Future semesters skip the PDF. Recheck that empty probe once the
// semester starts, without repeatedly downloading a genuinely empty report.
function hasReport(sem: Semester | null | undefined, { data, updatedAt }: ReturnType<typeof savedTerm>) {
  if (!data?.historyRecovered || !Array.isArray(data.rows)) return false;
  return !!data.rows.length || features.isFutureSemester(sem) ||
    (!!updatedAt && !features.isFutureSemester(sem, new Date(updatedAt)));
}

function nextIndex(session: Session, semesters: Semester[], registrationid: string | null | undefined): Index {
  const old = getCached<Index & Detail>(indexKey(session));
  const id = defaultId(old.data);
  if (old.data?.rows && id != null && savedTerm(session, String(id)).data === old.data) {
    const { rows, historyRecovered, historyError, updatedKeys } = old.data;
    setCached(termKey(session, String(id)), { rows, historyRecovered, historyError, updatedKeys },
      { updatedAt: old.updatedAt });
  }
  return { semesters, registrationid };
}

function combine(previous: Detail | null, incoming: MarkRow[]) {
  const saved = previous?.rows ?? [];
  return {
    rows: mergeMarkRows(saved, incoming),
    updatedKeys: previous?.historyRecovered === false ? [] : diffMarkRows(saved, incoming),
  };
}

async function readTerm(session: Session, sem: Semester, signal: AbortSignal) {
  const id = String(sem.registrationid);
  const result = await features.getMarks(client, session, {
    ...sem, signal, readPdfText,
    onRows({ rows }: Detail) {
      preloadPdfDecoder();
      if (rows.length) publishProgress(termKey(session, id), signal, rows);
    },
  });
  return { ...result, ...combine(savedTerm(session, id).data, result.rows) };
}

// Multiple cached semesters normally need no reads. On direct Android
// check just the list. On the proxy require evidence of a new active term.
function useSemesterDiscovery(session: Session, key: string) {
  useEffect(() => {
    const { data, updatedAt } = getCached<Index>(key);
    if (!data || data.semesters.length < 2 || isCurrentPortalDay(updatedAt) ||
        isFeaturePending(key) || navigator.onLine === false) return;
    const attendance = getCached<Semester>(sessionCacheKey("att.initial", session));
    const active = attendance.data?.registrationid;
    const changed = active != null && isCurrentPortalDay(attendance.updatedAt) &&
      !data.semesters.some(sem => String(sem.registrationid) === String(active));
    let mounted = true;
    async function discover() {
      const path = features.featurePostEndpoints.marks.semesters;
      if (!changed && await transport.usesProxyFor("POST", [path])) return;
      if (!mounted || isFeaturePending(key) || updatedAt !== getCached(key).updatedAt) return;
      await requestFeature(key, async signal => {
        const semesters = await features.getMarksSemesters(client, session, { signal });
        const id = defaultId(data);
        if (!semesters.some(sem => String(sem.registrationid) === String(id))) {
          throw new Error("Semester list is missing the saved term.");
        }
        if (signal.aborted) throw signal.reason;
        return nextIndex(session, semesters, id);
      }, undefined, "semester-list");
    }
    void discover().catch(() => {}); // Opportunistic. Keep the last working list.
    return () => { mounted = false; };
  }, [key, session]);
}

export function useMarks(session: Session) {
  const key = indexKey(session);
  const discovery = useProgress<Index>(key);
  const latest = useFeature<Index>({
    cacheKey: key,
    deps: [session],
    isFresh: updatedAt => {
      const index = getCached<Index>(key).data;
      const id = defaultId(index);
      const sem = index?.semesters.find(s => String(s.registrationid) === String(id));
      if (id != null && !hasReport(sem, savedTerm(session, String(id)))) return false;
      return (index?.semesters.length ?? 0) > 1 || isCurrentPortalDay(updatedAt);
    },
    run: async signal => {
      const semesters = await features.getMarksSemesters(client, session, { signal });
      const old = getCached<Index>(key);
      if (!semesters.length) {
        if (old.data?.semesters.length) throw new Error("JUET returned no semesters. Showing saved results.");
        return { semesters };
      }
      const read = async (sem: Semester) => {
        if (signal.aborted) throw signal.reason;
        publishProgress(key, signal, { semesters, registrationid: sem.registrationid });
        const term = termKey(session, String(sem.registrationid));
        const result = await requestFeature(term, inner => readTerm(session, sem, inner));
        return result.data;
      };
      try {
        const chosen = await features.latestResult(semesters, read, signal);
        if (signal.aborted) throw signal.reason;
        return nextIndex(session, semesters, chosen.registrationid);
      } catch (error) {
        // Keep newly discovered choices without losing saved terms or
        // treating a failed score read as a successful refresh.
        const previous = old.data?.semesters ?? [];
        if (!signal.aborted && (error as { code?: string })?.code !== "SESSION_EXPIRED" &&
            semesters.length > previous.length && previous.every(saved =>
              semesters.some(sem => String(sem.registrationid) === String(saved.registrationid)))) {
          setCached(key, nextIndex(session, semesters, defaultId(old.data)), { updatedAt: null });
        }
        throw error;
      }
    },
  });

  // Progress disappears synchronously on completion. Read the committed
  // index in the same render so the picker never snaps back to an old list.
  const index = getCached<Index>(key).data ?? latest.data;
  const candidate = defaultId(discovery ?? null);
  const ready = useProgress<MarkRow[]>(candidate != null ? termKey(session, String(candidate)) : undefined);
  const semesters = discovery?.semesters ?? index?.semesters ?? [];
  const preferred = defaultId(index) ?? candidate ?? semesters[0]?.registrationid;
  const [semId, setSemId, sem] = useSemester(
    sessionCacheKey("semester", session, "marks"),
    semesters.length && (index || latest.error || ready) ? semesters : undefined,
    undefined, preferred,
  );
  const isDefault = semId === String(preferred);
  const detailKey = semId ? termKey(session, semId) : undefined;
  const detail = useFeature<Detail>({
    cacheKey: detailKey,
    enabled: !!sem && !isDefault,
    deps: [session, semId],
    run: signal => readTerm(session, sem!, signal),
    isFresh: () => hasReport(sem, getCached<Detail>(detailKey)),
  });

  const rows = useProgress<MarkRow[]>(detailKey);
  const saved: Detail | null = semId && sem ? savedTerm(session, semId).data
    : index && !semesters.length ? { rows: [] } : null;
  const pending = useMemo(() => {
    if (!rows) return null;
    if (saved?.rows.length && (saved.rows.some(row => !markRowKey(row)) || rows.some(row => !markRowKey(row)))) return null;
    return combine(saved, rows);
  }, [saved, rows]);

  const selected = !sem || isDefault ? latest : detail;
  const error = selected.error ?? (!pending && saved?.historyError);
  const loading = selected.loading || (!error && !saved);
  useTabRefresh("marks", () => { void latest.refresh().catch(() => {}); });
  useSemesterDiscovery(session, key);

  return {
    semesters, semId, setSemId, sem, saved, pending, error, loading,
    busy: loading || latest.refreshing || detail.refreshing,
    refresh: selected.refresh, retry: selected.retry,
  };
}
