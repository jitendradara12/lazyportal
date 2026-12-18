import { useMemo } from "react";
import { features } from "@juet/core";
import type { Session } from "../types";
import { client } from "../lib/portal";
import { isCurrentPortalDay } from "../lib/portalSchedule";
import { gradeCard, toTerms, type GradeCard } from "../lib/cgpa";
import { getCached, sessionCacheKey, useFeature } from "./useFeature";
import { useTabRefresh } from "./useAlerts";

interface GradeHistory {
  cards: GradeCard[];
  branchid?: string | number;
  programid?: string | number;
}

function lostGrades(saved: GradeHistory, next: GradeHistory) {
  if (next.cards.length && (next.branchid !== saved.branchid || next.programid !== saved.programid)) return false;
  const incoming = new Map(next.cards.map(card => [String(card.registrationid), card.rows]));
  return saved.cards.some(card => {
    if (!card.rows?.length) return false;
    const rows = incoming.get(String(card.registrationid));
    if (!rows?.length) return true;
    return !gradeCard(rows).sum?.count && !!gradeCard(card.rows).sum?.count;
  });
}

export function useGradeHistory(session: Session) {
  const cacheKey = sessionCacheKey("marks.cgpa.cards", session);
  const history = useFeature<GradeHistory>({
    cacheKey,
    deps: [session],
    isFresh: updatedAt => {
      if (isCurrentPortalDay(updatedAt)) return true;
      const cards = getCached<GradeHistory>(cacheKey).data?.cards ?? [];
      return cards.some(card => card.rows?.length) && !cards.some(card => card.rows == null);
    },
    run: async signal => {
      const saved = getCached<GradeHistory>(cacheKey).data;
      const retry = saved?.cards.some(card => card.rows == null) ? saved : undefined;
      const next: GradeHistory = await features.getGradeHistory(client, session, { signal, retry });
      // Never replace a published snapshot with a truncated refresh.
      if (saved && lostGrades(saved, next)) {
        throw new Error("JUET returned incomplete grade cards. Showing saved results.");
      }
      return next;
    },
  });
  useTabRefresh("cgpa", () => { void history.refresh().catch(() => {}); });
  const terms = useMemo(() => toTerms(history.data?.cards), [history.data]);
  const partial = history.data?.cards.some(card => card.rows == null);
  const error = history.error ?? (partial && !history.refreshing ? "Some grade cards could not be loaded." : null);
  const ready = history.data != null && (!partial || terms.length > 0);
  return {
    terms, ready, error, loading: history.loading, busy: history.loading || history.refreshing,
    refresh: history.refresh, retry: history.retry,
  };
}
