import { useEffect, useReducer } from "react";
import { features } from "@juet/core";
import type { Semester, Session } from "../types";
import { client } from "../lib/portal";
import { getCached, requestFeature, sessionCacheKey, setCached, subscribeCacheUpdates } from "../lib/featureCache";
import { isCurrentPortalDay } from "../lib/portalSchedule";
import { publishedTerms, toCourses } from "../lib/cgpa";
import { gradeCard, gradeCardSummary, gradeHistory } from "../lib/gradeCards";
import { useFeature } from "./useFeature";
import { useSemester } from "./useSemester";

type Row = Record<string, unknown>;
interface GradesLatest {
  info: { branchid?: string; programid?: string } | null;
  semesters: Semester[];
  registrationid?: string | null;
  rows: Row[];
}

const detailKey = (session: Session, id: string) => sessionCacheKey("marks.grades.detail", session, id);
const defaultId = (card: GradesLatest) => String(card.registrationid ?? card.semesters[0]?.registrationid ?? "");

export function keepPublished<T>(key: string | undefined, data: T, rows: (value: T) => unknown[], reason = "JUET returned no records.") {
  if (!rows(data).length) {
    const saved = getCached<T>(key).data;
    if (saved && rows(saved).length) throw new Error(`${reason} Showing saved results.`);
  }
  return data;
}

export function useGradeCards(session: Session, enabled: boolean, onHold: boolean) {
  const key = sessionCacheKey("marks.grades.latest", session);
  const card = useFeature<GradesLatest>({
    run: async signal => {
      const result = keepPublished<GradesLatest>(key, await features.getGradesLatest(client, session), data => toCourses(data.rows));
      // When the default advances, its former card becomes history.
      const old = getCached<GradesLatest>(key);
      if (!signal.aborted && old.data?.rows.length && defaultId(old.data) !== defaultId(result)) {
        const previous = detailKey(session, defaultId(old.data));
        if ((old.updatedAt ?? 0) > (getCached(previous).updatedAt ?? 0)) {
          setCached(previous, old.data.rows, { updatedAt: old.updatedAt });
        }
      }
      return result;
    },
    deps: [session, onHold],
    enabled,
    cacheKey: key,
    syncTabs: true,
    isFresh: updatedAt => !onHold || isCurrentPortalDay(updatedAt) || !!toCourses(getCached<GradesLatest>(key).data?.rows).length,
  });
  const [regId, setRegId, reg] = useSemester(sessionCacheKey("semester", session, "grades"),
    card.data?.semesters, undefined, card.data?.registrationid);
  const info = card.data?.info;
  const isDefault = !!card.data && regId === defaultId(card.data);
  const readDetail = enabled && !!reg && !isDefault && !!info;
  const read = async (id: string, signal: AbortSignal) => keepPublished(detailKey(session, id),
    await features.getGradeCard(client, session, {
      registrationid: card.data?.semesters.find(sem => String(sem.registrationid) === id)?.registrationid,
      branchid: info?.branchid, programid: info?.programid, signal,
    }), toCourses);
  const detail = useFeature<Row[]>({
    run: signal => read(regId!, signal),
    deps: [session, regId, info?.branchid, info?.programid],
    enabled: readDetail,
    syncTabs: true,
    cacheKey: regId ? detailKey(session, regId) : undefined,
    isFresh: updatedAt => isCurrentPortalDay(updatedAt) || !!toCourses(getCached<Row[]>(detailKey(session, regId!)).data).length,
  });

  const rows = isDefault ? card.data?.rows : detail.data;
  const history = useGradeHistory(session, card.data, regId, rows, read);
  return { card, detail, regId, setRegId, reg, readDetail, ...gradeCard(rows ?? []), history };
}

// Only individual cards are persisted. Selecting a term and requesting
// it as part of the history share the same in-flight request.
function useGradeHistory(session: Session, card: GradesLatest | null, regId: string | null,
  rows: Row[] | null | undefined, read: (id: string, signal: AbortSignal) => Promise<Row[]>) {
  const ids = card && regId && rows?.length ? gradeHistory(card.semesters, regId) : null;
  const summarize = (latest: GradesLatest, history: string[]) => gradeCardSummary(history, id =>
    id === defaultId(latest) ? latest.rows : getCached<Row[]>(detailKey(session, id)).data);

  // A correction can finish after the student switches to a different term.
  const [, changed] = useReducer(n => n + 1, 0);
  const prefix = sessionCacheKey("marks.grades.detail", session) + ":";
  useEffect(() => {
    if (!card) return;
    return subscribeCacheUpdates(key => {
      if (key.startsWith(prefix)) changed();
    }, true);
  }, [prefix, card]);

  const summary = card && ids ? summarize(card, ids) : null;
  const calculation = useFeature<null>({
    cacheKey: sessionCacheKey("marks.grades.calculation", session, regId),
    manualOnly: true,
    run: async signal => {
      if (!card || !regId || !ids || summary?.state !== "missing") return null;
      for (const id of summary.missing) {
        if (signal.aborted) throw signal.reason;
        const official = getCached<{ semesters: Row[] }>(sessionCacheKey("marks.cgpa.latest", session));
        if (publishedTerms(official.data?.semesters).length) break;
        const latest = getCached<GradesLatest>(sessionCacheKey("marks.grades.latest", session)).data;
        if (!latest || defaultId(latest) !== defaultId(card) ||
            latest.info?.branchid !== card.info?.branchid || latest.info?.programid !== card.info?.programid) break;
        const history = gradeHistory(latest.semesters, regId);
        if (!history) break;
        const current = summarize(latest, history);
        if (current.state !== "missing") break;
        if (!current.missing.includes(id)) continue;
        const result = await requestFeature(detailKey(session, id), inner => read(id, inner));
        if (!toCourses(result.data).length) throw new Error("Grade card unavailable");
      }
      return null;
    },
  });

  if (!card || !regId || !rows?.length) return null;
  if (!ids || !summary) return { state: "incomplete" } as const;
  if (!ids.length) return null;
  if (summary.state !== "missing") return summary;
  if (!card.info || summary.missing.includes(defaultId(card))) return { state: "incomplete" } as const;
  return {
    state: calculation.refreshing ? "loading" : calculation.error ? "failed" : "missing",
    count: summary.missing.length,
    calculate: () => { void calculation.refresh().catch(() => {}); },
  } as const;
}
