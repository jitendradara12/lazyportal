import { Timeline, TimelineStop, TimelineGroup } from "../components/Timeline";
import { useNow } from "../hooks/useNow";
import { usePageRefresh } from "../hooks/usePageRefresh";
import { useState, useContext } from "react";
import { TabActive } from "../hooks/useAppBack";
import { features } from "@juet/core";
import { client } from "../lib/portal";
import { useFeature, sessionCacheKey } from "../hooks/useFeature";
import { useSemester } from "../hooks/useSemester";
import { FEATURE_TTL } from "../lib/portalSchedule";
import { SectionError, ListSkeleton, countdown, titleCase, formatSemester } from "../components/DataViews";
import { TopBar, SemesterPicker } from "../components/AppBar";
import type { SectionProps, Semester } from "../types";
import { useTabRefresh } from "../hooks/useAlerts";
import { timedExam, groupExams, formatExamRoom, cleanExamSubject, type ExamRow, type TimedExam } from "../lib/exams";
import { CalendarButton } from "../components/CalendarButton";
import { CalendarAddIcon } from "../components/icons";
import { examCalendarEvent } from "../lib/examCalendar";
import { canExportCalendar, exportCalendar } from "../lib/calendarActions";
import { dateFormatter } from "../lib/dateFormat";
import { useExamSchedules, type ExamEvent } from "../hooks/useExamSchedules";

const checkedDate = dateFormatter("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

type ScheduledExam = TimedExam & { key: string; eventLabel?: string; calendarEvent: ReturnType<typeof examCalendarEvent> };

export function ExamsSection({ session }: SectionProps) {
  const active = useContext(TabActive);
  const examSems = useFeature<Semester[]>({
    run: () => features.getExamSemesters(client, session),
    deps: [session],
    enabled: active,
    cacheKey: sessionCacheKey("exams.sems", session),
    staleTimeMs: FEATURE_TTL.exams,
  });
  const [examSemId, setExamSemId, examSem] = useSemester(sessionCacheKey("semester", session, "exams"), examSems.data);
  const examEvents = useFeature<ExamEvent[]>({
    run: () => features.getExamEvents(client, session, { registrationid: examSemId }),
    deps: [session, examSemId],
    enabled: active && examSem !== null,
    cacheKey: examSem ? sessionCacheKey("exams.events", session, examSemId) : undefined,
    staleTimeMs: FEATURE_TTL.exams,
  });
  const { schedules, refreshing, refresh, retry: retrySchedules } = useExamSchedules(session, examSemId, examEvents.data, active);
  const [filter, setFilter] = useState<string | null>(null);
  const multiple = schedules.length > 1;
  const selected = multiple ? schedules.find(s => s.key === filter) : undefined;
  const visible = selected ? [selected] : schedules;
  const checkedAt = visible.length ? Math.min(...visible.map(s => s.updatedAt ?? 0)) : examEvents.updatedAt;
  const rows: ScheduledExam[] = visible.flatMap(schedule =>
    (schedule.data ?? []).map((exam, index) => {
      const row = timedExam(exam);
      return {
        ...row, key: `${schedule.key}:${index}`, calendarEvent: examCalendarEvent(row),
        eventLabel: multiple && !selected ? schedule.label : undefined,
      };
    }));

  const failed = visible.find(s => s.error);
  const error = examSems.error ?? examEvents.error ?? failed?.error;
  const errorLabel = !examSems.error && !examEvents.error && multiple && failed ? failed.label : "Exams";
  const loading = examSems.loading || examEvents.loading || visible.some(s => s.pending && !s.data) || (!error && (
    examSems.data === null || (examSems.data.length > 0 && examSem === null) ||
    (examSem !== null && examEvents.data === null)
  ));
  const retry = examSems.error ? examSems.retry : examEvents.error ? examEvents.retry : retrySchedules;
  const now = useNow();
  const { upcoming, past, undated } = groupExams(rows, now);
  const [next] = upcoming;
  const hasDated = past.length > 0 || upcoming.length > 0;
  const exportable = upcoming.map(row => row.calendarEvent).filter(event => event !== null);
  const semesters = examSems.data ?? [];
  const semLabel = formatSemester(examSem?.registrationcode ?? examSem?.registrationdesc);

  const refreshAll = () => Promise.allSettled([
    examSems.refresh(),
    ...(examSem !== null ? [examEvents.refresh()] : []),
    refresh(),
  ]);

  const pageRefresh = usePageRefresh(
    "exams",
    session,
    loading || examSems.refreshing || examEvents.refreshing || refreshing,
    refreshAll,
  );

  useTabRefresh("exams", () => {
    void refreshAll();
  });
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  async function exportUpcoming() {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try { await exportCalendar(exportable, "exams.ics"); }
    catch { setExportError("Couldn’t save calendar. Try again."); }
    finally { setExporting(false); }
  }

  return (
    <div className="page exams-page">
      <TopBar title="Exams" subtitle={semesters.length === 1 && semLabel} {...pageRefresh} refreshLabel="Refresh exams"
        actions={<>
          <SemesterPicker semesters={semesters} value={examSemId} format={formatSemester}
            onChange={(id) => { setExamSemId(id); setFilter(null); }} />
          {exportable.length > 0 && canExportCalendar() && (
            <button type="button" className="exam-calendar-button exam-export" aria-label="Export upcoming exams"
              title="Export upcoming exams" disabled={exporting || loading} onClick={exportUpcoming}>
              <CalendarAddIcon />
            </button>
          )}
        </>} />
      <div className="page-body">
        {multiple && (
          <div className="chip-row" role="group" aria-label="Exam event">
            {[{ key: null, label: "All" }, ...schedules].map(({ key, label }) => {
              const active = key === (selected?.key ?? null);
              return (
                <button key={key ?? "all"} type="button" aria-pressed={active}
                  className={`chip-btn${active ? " active" : ""}`} onClick={() => setFilter(key)}>
                  {label}
                </button>
              );
            })}
          </div>
        )}
        {!!checkedAt && <small className="muted">Schedule checked {checkedDate(new Date(checkedAt))}</small>}
        {loading && rows.length === 0 && <ListSkeleton rows={3} label="Loading…" />}
        {hasDated && <Timeline label="Exam schedule">
          {past.length > 0 && (
            <TimelineGroup key={selected?.key ?? examSemId} label="Past exams" count={past.length}>
              {past.map(row => <ExamStop key={row.key} row={row} now={now} />)}
            </TimelineGroup>
          )}
          {upcoming.map(row => <ExamStop key={row.key} row={row} now={now} next={row === next} />)}
        </Timeline>}
        {undated.length > 0 && (
          <>
            <h2 className="page-subhead">Date pending</h2>
            <div className="exam-list">{undated.map(row => <ExamCard key={row.key} row={row} now={now} />)}</div>
          </>
        )}
        {rows.length === 0 && !error && !loading && (
          <p className="muted page-note">No exams scheduled yet.</p>
        )}
        {error && <SectionError label={errorLabel} error={error} retry={retry} />}
        {exportError && <SectionError label="Calendar" error={exportError} retry={exportUpcoming} />}
      </div>
    </div>
  );
}

const IST = "Asia/Kolkata";

function ExamStop({ row, now, next = false }: { row: ScheduledExam; now: number; next?: boolean }) {
  const times = row.times!;
  const state = times.end <= now ? "past" : times.start <= now ? "current" : next ? "next" : "later";
  return <TimelineStop state={state} pastLabel="Crushed">
    <ExamCard row={row} now={now} featured={state === "next" || state === "current"} />
  </TimelineStop>;
}

const examDay = dateFormatter("en-IN", { day: "numeric", timeZone: IST });
const examMonth = dateFormatter("en-IN", { month: "short", timeZone: IST });
const examWeekday = dateFormatter("en-IN", { weekday: "short", timeZone: IST });

function examTimeRange(r: ExamRow): string {
  if (r.datetimeupto && /to/i.test(r.datetimeupto)) return r.datetimeupto;
  if (r.datetimefrom && r.datetimeupto) return `${r.datetimefrom} to ${r.datetimeupto}`;
  return r.datetimefrom ?? r.datetimeupto ?? "";
}

function ExamCard({ row, now, featured = false }: {
  row: ScheduledExam;
  now: number;
  featured?: boolean;
}) {
  const { times } = row;
  const d = times ? new Date(times.start) : null;
  const when = featured && times ? (now >= times.start ? "Now" : countdown(times.start - now)) : null;
  const time = d ? examTimeRange(row).replace(/\s+to\s+/i, " – ") : row.datetime;
  const seat = String(row.seatno ?? "").trim().replace(/^[-—]$/, "");
  const room = formatExamRoom(row.roomcode);
  const hasLocation = room !== "—" || !!seat;
  const calendar = <CalendarButton event={row.calendarEvent} filename="exams.ics"
    unavailableLabel="Calendar unavailable until exam times are announced" />;
  return (
    <article className={`exam-card ${featured ? "is-next" : ""}`}>
      {d && (
        <div className="exam-date">
          <span className="exam-day">{examDay(d)}</span>
          <span className="exam-month">{examMonth(d)}</span>
          <span className="exam-weekday">{examWeekday(d)}</span>
        </div>
      )}
      <div className="exam-body">
        <div className="exam-head">
          <h3 className="exam-subject">{titleCase(cleanExamSubject(row.subjectdesc))}</h3>
          {when && <span className="exam-when">{when}</span>}
        </div>
        {(row.eventLabel || time) && (
          <span className="exam-time">
            {row.eventLabel && <strong>{row.eventLabel}</strong>}
            {row.eventLabel && time && " · "}{time}
          </span>
        )}
        {hasLocation && (
          <div className="exam-seat">
            {room !== "—" && <span className="exam-tag"><span className="exam-tag-label">Room</span> {room}</span>}
            {seat && <span className="exam-tag exam-seat-number"><span className="exam-tag-label">Seat</span> {seat}</span>}
            {calendar}
          </div>
        )}
      </div>
      {!hasLocation && calendar}
    </article>
  );
}
