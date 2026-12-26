import { memo, useId, useCallback, useState, useEffect, useMemo } from "react";
import type { Session } from "../types";
import { computeBunkMargin, isSubjectDetailComplete, rowSubId, subjectName, type AttRow } from "../lib/attendanceCalc";
import { useAttendanceTargets } from "../hooks/useAttendanceTargets";
import { useWidgetAttendance } from "../hooks/attendance/useWidgetAttendance";
import { useAttendance } from "../hooks/attendance/useAttendance";
import { useSubjectHistoryPending, type SubjectState } from "../hooks/attendance/useSubjectSnapshots";
import { SectionError, ListSkeleton, formatLastSync } from "../components/DataViews";
import { SubjectHistory } from "../components/SubjectHistory";
import { SubjectDetailSheet } from "../lazy";
import { TopBar } from "../components/AppBar";
import { useShell } from "../hooks/useShell";
import { AppUpdatePromptBanner } from "../components/AppUpdatePromptBanner";
import { TargetFab } from "../components/TargetFab";

export function AttendancePage({
  session,
  discreet = false,
  isExpired,
}: {
  session: Session;
  discreet?: boolean;
  isExpired?: boolean;
  isRecovering?: boolean;
}) {
  const shell = useShell();
  const { targets, defaultTarget, setDefaultTarget } = useAttendanceTargets();
  const {
    rows, initial, loading, sem, subjectStates, detailAvailable,
    syncState, syncingHistory, isSyncing, lastSync, notice, error, retry, handleRefresh, throttled,
  } = useAttendance(session, Boolean(isExpired), shell.isRecovering);
  useWidgetAttendance(session, subjectStates, defaultTarget, discreet,
    Boolean(initial && !isSyncing && !isExpired && !shell.isRecovering));
  // A tap during dismissal starts a new sheet, even for the same subject.
  const [selection, setSelection] = useState<{ row: SubjectState["row"]; key: number } | null>(null);
  const selectSubject = useCallback((row: SubjectState["row"]) => {
    setSelection(current => ({ row, key: (current?.key ?? 0) + 1 }));
  }, []);
  const closeSubject = useCallback(() => {
    setSelection(current => current === selection ? null : current);
  }, [selection]);
  const selectedSubject = selection?.row;
  const [filter, setFilter] = useState<"all" | "short">("all");
  const activeSelectedSubject = useMemo(() => {
    if (!selectedSubject) return null;
    const subId = rowSubId(selectedSubject);
    const found = rows.find((r) => rowSubId(r) === subId);
    return (found as (AttRow & Record<string, unknown>) | undefined) ?? selectedSubject;
  }, [selectedSubject, rows]);

  // Single-pass short-count + filter for cheap mobile renders.
  const { shortsCount, filteredRows } = useMemo(() => {
    let count = 0;
    const filtered: (AttRow & Record<string, unknown>)[] = [];
    for (const r of rows) {
      const subId = rowSubId(r);
      const isShort = subjectStates.get(subId)!.attendance.isShort;
      if (isShort) count++;
      if (filter === "all" || isShort) {
        filtered.push(r as AttRow & Record<string, unknown>);
      }
    }
    return { shortsCount: count, filteredRows: filtered };
  }, [rows, subjectStates, filter]);

  const { setShorts } = shell;
  useEffect(() => setShorts(shortsCount), [shortsCount, setShorts]);

  const status = isSyncing ? (
    <span className="att-sync-pill is-syncing" role="status" aria-live="polite">
      <span className="att-sync-dot" aria-hidden="true" />
      <span>{syncState.total > 0 ? `Refreshing ${syncState.done}/${syncState.total}…` : "Refreshing…"}</span>
    </span>
  ) : notice ? (
    <span className="att-sync-pill att-sync-notice" role="status" aria-live="polite">{notice}</span>
  ) : lastSync ? (
    <span className="att-sync-pill">{formatLastSync(lastSync)}</span>
  ) : null;

  return (
    <div className="page att-page">
      <TopBar
        title="Attendance"
        subtitle={status ?? <span />}
        busy={isSyncing}
        onRefresh={() => void handleRefresh()}
        refreshLabel="Refresh attendance"
        refreshTitle={
          isSyncing
            ? "Refreshing attendance…"
            : throttled && lastSync
            ? formatLastSync(lastSync)
            : "Refresh attendance"
        }
      />

      <div className="page-body">
        <AppUpdatePromptBanner />
        {loading && rows.length === 0 && (
          <div className="att-loading-target" aria-hidden="true" />
        )}
        {rows.length > 0 && (
          <div className="page-toolbar">
            <TargetFab targets={targets} target={defaultTarget} setTarget={setDefaultTarget} />
            {shortsCount > 0 && (
              <div className="segmented-pill-toggle att-filter" role="tablist" aria-label="Filter subjects">
                <button type="button" role="tab" aria-selected={filter === "all"} className={`segmented-pill ${filter === "all" ? "active" : ""}`} onClick={() => setFilter("all")}>
                  All {rows.length}
                </button>
                <button type="button" role="tab" aria-selected={filter === "short"} className={`segmented-pill ${filter === "short" ? "active" : ""}`} onClick={() => setFilter("short")}>
                  Short {shortsCount}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Subject List Items */}
        <section className="att-list" aria-label="Subject list">
          {loading && rows.length === 0 && (
            <ListSkeleton rows={5} label="Loading attendance records…" />
          )}

          {filteredRows.map((row, i) => {
            const id = rowSubId(row);
            const subject = subjectStates.get(id)!;
            return (
              <SubjectRow
                key={String(row.subjectid ?? row.individualsubjectcode ?? row.subjectcode ?? i)}
                subject={subject}
                queued={syncingHistory && syncState.pending.has(id)}
                target={defaultTarget}
                isSyncing={isSyncing && !subject.attendance.totalClasses}
                onSelect={selectSubject}
              />
            );
          })}

          {/* Empty filter message */}
          {rows.length > 0 && filteredRows.length === 0 && (
            <div className="att-empty-filter">
              <p className="muted">No subjects match this filter.</p>
              <button type="button" className="att-reset-filter-btn" onClick={() => setFilter("all")}>
                Show All Subjects
              </button>
            </div>
          )}

          {initial && rows.length === 0 && !error && !loading && (
            <p className="muted" style={{ padding: "24px 20px" }}>No attendance rows found.</p>
          )}

          {error && <SectionError label="Attendance" error={error} retry={retry} autoRetry={false} />}
        </section>
      </div>

      {/* Slide-over sheet for detailed history */}
      {activeSelectedSubject && (
        <SubjectHistory
          key={selection?.key}
          Sheet={SubjectDetailSheet}
          row={activeSelectedSubject}
          registrationid={sem?.registrationid}
          registrationcode={sem?.registrationcode}
          session={session}
          cachedDetail={subjectStates.get(rowSubId(activeSelectedSubject))?.entry.data ?? undefined}
          onDetailLoaded={detailAvailable}
          onClose={closeSubject}
        />
      )}

    </div>
  );
}

const SubjectRow = memo(function SubjectRow({ subject, queued, target, isSyncing, onSelect }: {
  subject: SubjectState;
  queued: boolean;
  target: number;
  isSyncing: boolean;
  onSelect: (row: SubjectState["row"]) => void;
}) {
  const detailsId = useId();
  const historyPending = useSubjectHistoryPending(subject, queued);
  const { row, attendance: attInfo } = subject;
  const { name, badge } = subjectName(row.subjectcode);
  const hasPercentage = attInfo.pctNum !== null;
  const margin = computeBunkMargin(attInfo.totalPresent, attInfo.totalClasses, target / 100);
  return (
    <button
      type="button"
      className={`att-subject-row ${attInfo.isShort ? "is-short-row" : ""}`}
      onClick={event => {
        // Safari does not focus a tapped button. Remember the correct return
        // target even when another subject sheet is finishing its exit.
        event.currentTarget.focus?.({ preventScroll: true });
        onSelect(row);
      }}
      aria-label={`${name}, ${attInfo.pct} attendance`}
      aria-describedby={detailsId}
      aria-haspopup="dialog"
    >
      <div className="att-subject-info">
        <span className="att-subject-name">{name}</span>
        <span className="att-subject-supporting" id={detailsId}>
          {attInfo.totalClasses > 0 ? (
            <>
              <span>{`${subject.saved ? "Saved " : ""}${attInfo.totalPresent}/${attInfo.totalClasses} classes`}</span>
              {!attInfo.countsMismatch && margin.text && (
                <span className="att-row-margin">
                  <span className="att-proj-sep" aria-hidden="true">·</span>
                  <span className={margin.type === "attend" ? "att-margin-need" : "att-margin-bunk"}>
                    {margin.type === "bunk" && margin.count > 0
                      ? `Can bunk ${margin.count}`
                      : margin.text}
                  </span>
                </span>
              )}
            </>
          ) : hasPercentage || attInfo.hasHeldClasses || !isSubjectDetailComplete(row, subject.entry.data) ? (
            isSyncing ? "Loading classes…" : (badge ? <span className="att-code">{badge}</span> : "Tap for history")
          ) : (
            "No attendance recorded"
          )}
          {historyPending && (
            <span className="att-count-syncing" role="status" aria-label="Updating class details" />
          )}
        </span>
      </div>
      <span className={`att-row-pct ${hasPercentage ? attInfo.colorClass : "is-empty"}`}>
        {hasPercentage ? (
          <>{attInfo.pct.replace("%", "")}<span className="att-pct-sign">%</span></>
        ) : "--"}
      </span>
    </button>
  );
});
