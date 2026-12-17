import { useCallback, useEffect, useMemo, useState } from "react";
import { features, formatEventCode } from "@juet/core";
import { hasPendingExams, type ExamRow } from "../lib/exams";
import { FEATURE_TTL } from "../lib/portalSchedule";
import { client } from "../lib/portal";
import type { Session } from "../types";
import { getCached, requestFeature, sessionCacheKey } from "./useFeature";

export interface ExamEvent {
  exameventid?: string;
  exameventdesc?: string;
}

function eventLabel(event: ExamEvent) {
  const name = event.exameventdesc?.trim() || String(event.exameventid);
  const code = formatEventCode(name);
  if (/^[TP]\d+$/.test(code)) return code;
  return /^make[- ]?up test$/i.test(name) ? "Make-up" : name;
}

// The portal and the offline cache both store one schedule per event. Read
// missing events independently so one failed request can't hide the others.
export function useExamSchedules(session: Session, semester: string | null, events: ExamEvent[] | null, active: boolean) {
  const sources = useMemo(() => {
    const labels = new Map<string, string>();
    for (const event of events ?? []) {
      if (event.exameventid != null) labels.set(String(event.exameventid), eventLabel(event));
    }
    return Array.from(labels, ([id, label]) => ({
      id, label, key: sessionCacheKey("exams.rows", session, semester, id),
    }));
  }, [session, semester, events]);

  const [requests, setRequests] = useState<Record<string, { pending: boolean; error?: string }>>({});
  const read = useCallback(async ({ key, id }: typeof sources[number]) => {
    setRequests(prev => ({ ...prev, [key]: { pending: true } }));
    try {
      await requestFeature<ExamRow[]>(key, () =>
        features.getExamSchedule(client, session, { registrationid: semester, exameventid: id }));
      setRequests(prev => ({ ...prev, [key]: { pending: false } }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setRequests(prev => ({ ...prev, [key]: { pending: false, error: message } }));
    }
  }, [session, semester]);

  useEffect(() => {
    if (!active) return;
    const now = Date.now();
    for (const source of sources) {
      const { data, updatedAt } = getCached<ExamRow[]>(source.key);
      const stale = !updatedAt || now - updatedAt >= FEATURE_TTL.exams;
      if (!data || (stale && hasPendingExams(data, now))) void read(source);
    }
  }, [active, sources, read]);

  const schedules = sources.map(source => {
    const { data, updatedAt } = getCached<ExamRow[]>(source.key);
    const request = requests[source.key];
    return { ...source, data, updatedAt, error: request?.error, pending: request?.pending || (data === null && !request?.error) };
  });
  return {
    schedules,
    refreshing: schedules.some(s => s.pending),
    refresh: () => Promise.all(sources.map(read)),
    retry: () => Promise.all(schedules.filter(s => s.error).map(read)),
  };
}
