import "./subject-sheet.css";
import { memo, useState, useEffect, useMemo, useRef, useCallback, type PointerEvent } from "react";
import { SectionError, parseIndianDateTime } from "./DataViews";
import type { SheetProps } from "./SubjectHistory";
import {
  type ClassRecord,
  cleanDateTime,
  combinedAttendance,
  formatSheetMargin,
  isSubjectDetailComplete,
  parseClassLogs,
  simulateAttendance,
  subjectName,
} from "../lib/attendanceCalc";
import { WhatIfStepper } from "./WhatIfStepper";
import { useAttendanceTargets, useDefaultAttendanceTarget } from "../hooks/useDefaultAttendanceTarget";
import { selectionHaptic } from "../lib/nativeInteractions";
import { SLOW_PORTAL_MESSAGE } from "../hooks/useSlowRequest";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatClassDateTime(dt?: string): string {
  if (!dt) return "—";
  const ms = parseIndianDateTime(dt);
  if (!ms) return cleanDateTime(dt);
  const d = new Date(ms);
  const day = d.getDate();
  const month = MONTH_NAMES[d.getMonth()];
  let hours = d.getHours();
  const minutes = d.getMinutes();
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  if (hours === 0) hours = 12;
  const minStr = minutes < 10 ? `0${minutes}` : String(minutes);
  return `${day} ${month}, ${hours}:${minStr} ${ampm}`;
}

type IndexedClassRecord = ClassRecord & { index: number };

interface CombinedClassLogData {
  total: number;
  attended: number;
  absent: number;
  allClasses: IndexedClassRecord[];
}

function buildCombinedClassLog(data: Record<string, unknown> | null | undefined): CombinedClassLogData {
  if (!data) return { total: 0, attended: 0, absent: 0, allClasses: [] };
  let tot = 0;
  let att = 0;
  const classes: { record: ClassRecord; ts: number }[] = [];

  for (const [type, raw] of Object.entries(data)) {
    const stats = parseClassLogs(raw, type);
    if (!stats) continue;
    tot += stats.total;
    att += stats.attended;
    for (const c of stats.classes) {
      classes.push({ record: c, ts: parseIndianDateTime(c.datetime) ?? 0 });
    }
  }

  classes.sort((a, b) => b.ts - a.ts);

  return {
    total: tot,
    attended: att,
    absent: tot - att,
    allClasses: classes.map((item, index) => ({ ...item.record, index })),
  };
}

function ClassSkeletonRow() {
  return (
    <div className="att-log-skeleton-row" aria-hidden="true">
      <div className="att-log-skeleton-info">
        <span className="att-log-skeleton-bone is-date" />
        <span className="att-log-skeleton-bone is-tag" />
      </div>
      <span className="att-log-skeleton-bone is-pill" />
    </div>
  );
}

export const CombinedClassLog = memo(function CombinedClassLog({
  log,
  flippedIndices,
  isCalculatorOpen = false,
  canFlipMore = true,
  onToggleAbsent,
  isUpdating = false,
}: {
  log: CombinedClassLogData;
  flippedIndices?: Set<number>;
  isCalculatorOpen?: boolean;
  canFlipMore?: boolean;
  onToggleAbsent?: (index: number) => void;
  isUpdating?: boolean;
}) {
  const [filter, setFilter] = useState<"all" | "absent" | "present">("all");
  const { total, attended, absent, allClasses } = log;

  if (total === 0 && allClasses.length === 0) {
    if (isUpdating) {
      return (
        <div className="att-comp-box" onClick={(e) => e.stopPropagation()}>
          <div className="att-log-list" aria-hidden="true">
            <ClassSkeletonRow />
          </div>
        </div>
      );
    }
    return <p className="muted">No class records available.</p>;
  }

  const filtered = allClasses.filter((c) => {
    if (filter === "absent") return !c.isAttended;
    if (filter === "present") return c.isAttended;
    return true;
  });

  return (
    <div className="att-comp-box" onClick={(e) => e.stopPropagation()}>
      {allClasses.length > 0 && (
        <>
          <div className="filter-chips">
            <button
              type="button"
              className={`chip-btn ${filter === "all" ? "active" : ""}`}
              onClick={() => setFilter("all")}
            >
              All ({total})
            </button>
            {absent > 0 && (
              <button
                type="button"
                className={`chip-btn chip-absent ${filter === "absent" ? "active" : ""}`}
                onClick={() => setFilter("absent")}
              >
                Absent ({absent})
              </button>
            )}
            <button
              type="button"
              className={`chip-btn ${filter === "present" ? "active" : ""}`}
              onClick={() => setFilter("present")}
            >
              Present ({attended})
            </button>
          </div>

          <div className="att-log-list" role="list">
            {isUpdating && filter === "all" && <ClassSkeletonRow />}
            {filtered.map((c) => {
              const isFlipped = !c.isAttended && Boolean(flippedIndices?.has(c.index));
              const canToggle = !c.isAttended && isCalculatorOpen && Boolean(onToggleAbsent) && (isFlipped || canFlipMore);

              const badge = c.isAttended ? (
                <span className="log-badge present">Present</span>
              ) : isFlipped ? (
                <span className="log-badge edited">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  Edited
                </span>
              ) : (
                <span className="log-badge absent">
                  {canToggle && (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M16 3l4 4-4 4" />
                      <path d="M20 7H4" />
                      <path d="M8 21l-4-4 4-4" />
                      <path d="M4 17h16" />
                    </svg>
                  )}
                  Absent
                </span>
              );

              const info = (
                <div className="att-log-info">
                  <span className="att-log-date">{formatClassDateTime(c.datetime)}</span>
                  {c.type && <span className="att-log-type-tag">{c.type}</span>}
                </div>
              );

              return (
                <div
                  key={c.index}
                  className={`att-log-row ${c.isAttended ? "row-present" : isFlipped ? "row-edited" : "row-absent"} ${canToggle ? "is-interactive" : ""}`}
                  role="listitem"
                >
                  {canToggle ? (
                    <button
                      type="button"
                      className="att-log-toggle"
                      aria-pressed={isFlipped}
                      onClick={() => onToggleAbsent?.(c.index)}
                    >
                      {info}
                      {badge}
                    </button>
                  ) : (
                    <>
                      {info}
                      {badge}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
});

// Calculator and gesture updates are local. They never need to re-read the
// persistent cache or validate the portal snapshot that produced this view.
export function SubjectDetailSheet({
  row, activeDetail, savedBreakdown, detail, recovering, slow, handleClose, isClosing,
}: SheetProps) {
  const isUpdating = detail.loading || detail.refreshing;
  const card = useRef<HTMLDivElement>(null);
  const dragSurface = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; startY: number; startedAt: number } | null>(null);
  const [targets] = useAttendanceTargets();
  const [defaultTarget] = useDefaultAttendanceTarget();
  const [target, setTarget] = useState(defaultTarget);
  const [attendCount, setAttendCount] = useState(0);
  const [bunkCount, setBunkCount] = useState(0);
  const [flippedOrder, setFlippedOrder] = useState<number[]>([]);
  const [unbackedWronglyAbsent, setUnbackedWronglyAbsent] = useState(0);
  const [isCalcOpen, setIsCalcOpen] = useState(false);
  const { name, badge } = subjectName(row.subjectcode);
  const rawCode = row.individualsubjectcode ? String(row.individualsubjectcode).trim() : "";
  const sheetCode = badge || (rawCode && rawCode.toLowerCase() !== name.toLowerCase() ? rawCode : "");
  const attInfo = useMemo(() => combinedAttendance(row, activeDetail, target / 100, savedBreakdown),
    [row, activeDetail, target, savedBreakdown]);
  const emptyHistory = !attInfo.hasHeldClasses && attInfo.pctNum === null && isSubjectDetailComplete(row, activeDetail);

  const combinedLog = useMemo(() => buildCombinedClassLog(activeDetail), [activeDetail]);

  const absentIndices = useMemo(
    () => combinedLog.allClasses.filter((c) => !c.isAttended).map((c) => c.index),
    [combinedLog],
  );
  const actualAbsents = Math.max(0, attInfo.totalClasses - attInfo.totalPresent);
  const maxWronglyAbsent = absentIndices.length > 0 ? Math.min(actualAbsents, absentIndices.length) : actualAbsents;

  useEffect(() => {
    if (actualAbsents === 0) {
      setFlippedOrder((prev) => (prev.length ? [] : prev));
      setUnbackedWronglyAbsent(0);
      return;
    }
    if (absentIndices.length > 0) {
      const valid = new Set(absentIndices);
      setFlippedOrder((prev) => {
        const kept = prev.filter((idx) => valid.has(idx)).slice(0, maxWronglyAbsent);
        if (unbackedWronglyAbsent > 0) {
          const keptSet = new Set(kept);
          const extra = absentIndices
            .filter((idx) => !keptSet.has(idx))
            .slice(0, Math.min(unbackedWronglyAbsent, maxWronglyAbsent - kept.length));
          return [...kept, ...extra];
        }
        return kept.length === prev.length ? prev : kept;
      });
      if (unbackedWronglyAbsent > 0) setUnbackedWronglyAbsent(0);
    } else {
      setUnbackedWronglyAbsent((prev) => Math.min(prev, actualAbsents));
    }
  }, [actualAbsents, absentIndices, maxWronglyAbsent, unbackedWronglyAbsent]);

  const flippedIndices = useMemo(() => new Set(flippedOrder), [flippedOrder]);
  const wronglyAbsentCount = absentIndices.length > 0
    ? Math.min(maxWronglyAbsent, flippedOrder.length)
    : Math.min(actualAbsents, unbackedWronglyAbsent);
  const isSimulated = attendCount > 0 || bunkCount > 0 || wronglyAbsentCount > 0;

  const baseSim = simulateAttendance(attInfo.totalPresent, attInfo.totalClasses, 0, 0, target / 100, 99, 0);
  const sim = simulateAttendance(
    attInfo.totalPresent,
    attInfo.totalClasses,
    attendCount,
    bunkCount,
    target / 100,
    99,
    wronglyAbsentCount,
  );

  const handleResetSimulation = useCallback(() => {
    selectionHaptic();
    setAttendCount(0);
    setBunkCount(0);
    setFlippedOrder([]);
    setUnbackedWronglyAbsent(0);
  }, []);

  const handleWronglyAbsentChange = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(maxWronglyAbsent, next));
    if (absentIndices.length === 0) {
      setUnbackedWronglyAbsent(clamped);
      return;
    }
    setFlippedOrder((prev) => {
      if (clamped === prev.length) return prev;
      if (clamped < prev.length) return prev.slice(0, clamped);
      const flippedSet = new Set(prev);
      const needed = clamped - prev.length;
      const toAdd = absentIndices.filter((idx) => !flippedSet.has(idx)).slice(0, needed);
      return [...prev, ...toAdd];
    });
  }, [absentIndices, maxWronglyAbsent]);

  const handleToggleAbsentRow = useCallback((index: number) => {
    if (!isCalcOpen) return;
    if (!flippedOrder.includes(index) && flippedOrder.length >= maxWronglyAbsent) return;
    selectionHaptic();
    setFlippedOrder((prev) => {
      if (prev.includes(index)) return prev.filter((i) => i !== index);
      if (prev.length >= maxWronglyAbsent) return prev;
      return [...prev, index];
    });
  }, [isCalcOpen, flippedOrder, maxWronglyAbsent]);

  const activeMargin = isSimulated ? sim.margin : attInfo.margin;
  const activeMarginText = formatSheetMargin(activeMargin);
  const displayPresent = isSimulated ? sim.totalPresent : attInfo.totalPresent;
  const displayTotal = isSimulated ? sim.totalClasses : attInfo.totalClasses;
  const displayPct = isSimulated ? sim.pct : attInfo.pct;

  const [announcement, setAnnouncement] = useState("");
  const mountedSimRef = useRef(false);
  useEffect(() => {
    if (!mountedSimRef.current) {
      mountedSimRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      setAnnouncement(isSimulated ? `Simulated attendance ${sim.pct}` : `Attendance ${baseSim.pct}`);
    }, 400);
    return () => clearTimeout(timer);
  }, [isSimulated, sim.pct, baseSim.pct]);

  // Cancel the browser fling on the drag surface. Otherwise Chromium can
  // consume the next tap to stop momentum, even with touch-action: none.
  useEffect(() => {
    const top = dragSurface.current;
    if (!top) return;
    const preventFling = (event: TouchEvent) => {
      if (drag.current && event.cancelable) event.preventDefault();
    };
    top.addEventListener("touchmove", preventFling, { passive: false });
    return () => top.removeEventListener("touchmove", preventFling);
  }, []);

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0 || isClosing ||
        (event.target as HTMLElement)?.closest?.("button") ||
        window.matchMedia("(min-width: 640px)").matches) return;
    drag.current = { pointerId: event.pointerId, startY: event.clientY, startedAt: event.timeStamp };
    event.currentTarget.setPointerCapture(event.pointerId);
    card.current!.setAttribute("data-dragging", "");
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    // Only translation changes during a pull. No layout reads or React work.
    card.current!.style.translate = `0 ${Math.max(0, event.clientY - drag.current.startY)}px`;
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    const distance = Math.max(0, event.clientY - drag.current.startY);
    const speed = distance / Math.max(1, event.timeStamp - drag.current.startedAt);
    drag.current = null;
    card.current!.removeAttribute("data-dragging");
    if (distance >= 96 || (distance >= 24 && speed > 0.65)) {
      card.current!.style.translate = `0 ${Math.max(distance, 600)}px`;
      handleClose();
    } else {
      card.current!.style.translate = "";
    }
  };

  const cancelDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    card.current!.removeAttribute("data-dragging");
    card.current!.style.translate = "";
  };

  const dragHandlers = {
    onPointerDown: startDrag,
    onPointerMove: moveDrag,
    onPointerUp: endDrag,
    onPointerCancel: cancelDrag,
    onLostPointerCapture: cancelDrag,
  };

  return (
    <div className={`att-sheet-backdrop ${isClosing ? "closing" : ""}`} onClick={handleClose} role="presentation">
      <div
        ref={card}
        className={`att-sheet-card ${isClosing ? "closing" : ""}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="att-sheet-title"
      >
        <div className="att-sheet-top" ref={dragSurface}>
          {/* Mobile Drag Indicator Handle */}
          <div className="att-sheet-handle" aria-hidden="true" {...dragHandlers}><span /></div>

          {/* Sheet Header */}
          <div className="att-sheet-header" {...dragHandlers}>
            <div className="att-sheet-title-group">
              <h2 className="att-sheet-title" id="att-sheet-title">
                {name}
              </h2>
              {sheetCode && <span className="att-code att-sheet-code">{sheetCode}</span>}
            </div>
            <button
              type="button"
              className="auth-close-btn"
              onClick={handleClose}
              aria-label="Close subject details"
              title="Close"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Hero KPI + Connected What-If Cluster */}
        <div className="att-sheet-cluster">
          <div className="att-sheet-kpi-card">
            <div className="att-sheet-kpi-hero">
              <div className="att-sheet-kpi-top">
                <span className={`att-sheet-score ${isSimulated ? sim.colorClass : attInfo.colorClass}`}>
                  {displayPct}
                </span>
                {isSimulated && (
                  <button
                    type="button"
                    className="att-sim-reset-btn"
                    onClick={handleResetSimulation}
                    aria-label="Reset what-if simulation"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                      <path d="M3 3v5h5" />
                    </svg>
                    Reset
                  </button>
                )}
              </div>
              {displayTotal > 0 && (
                <div className="att-sheet-ratio-group">
                  <span className="att-sheet-ratio-val">
                    <strong>{displayPresent}</strong> / {displayTotal}
                  </span>
                  <span className="att-sheet-ratio-label">
                    {!isSimulated && savedBreakdown ? "saved attended" : "attended"}
                  </span>
                  {isSimulated && (
                    <span className="att-sheet-score-orig">
                      · was {baseSim.pct}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Interactive Target Selector & Actionable Advice in Same Compact Row */}
            {attInfo.hasHeldClasses && (
              <div className="att-target-row">
                <div className="att-advice-slot">
                  {activeMarginText && (
                    <div className={`att-advice-inline ${activeMargin.type}`}>
                      <span>{activeMarginText}</span>
                    </div>
                  )}
                </div>

                <div className="segmented-pill-toggle att-target-toggle" role="radiogroup" aria-label="Target percentage">
                  {targets.map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="radio"
                      aria-checked={target === t}
                      className={`segmented-pill ${target === t ? "active" : ""}`}
                      onClick={() => { if (target !== t) { selectionHaptic(); setTarget(t); } }}
                    >
                      {t}%
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="sr-only" aria-live="polite" aria-atomic="true">
              {announcement}
            </div>

            {/* Empty state when no classes held yet */}
            {emptyHistory && !detail.loading && !detail.error && (
              <div className="att-empty-held-card">
                <span className="att-empty-icon" aria-hidden="true">📋</span>
                <p>No attendance recorded for this subject.</p>
              </div>
            )}
          </div>

          {/* Connected What-If Simulator (M3 Expressive sliced cluster) */}
          {attInfo.hasHeldClasses && (
            <WhatIfStepper
              presentCount={attendCount}
              absentCount={bunkCount}
              wronglyAbsentCount={wronglyAbsentCount}
              maxWronglyAbsent={maxWronglyAbsent}
              onPresentChange={setAttendCount}
              onAbsentChange={setBunkCount}
              onWronglyAbsentChange={handleWronglyAbsentChange}
              isOpen={isCalcOpen}
              onToggleOpen={() => setIsCalcOpen((prev) => !prev)}
            />
          )}
        </div>

        {/* Detailed Class History Log */}
        <div className="att-sheet-history-section">
          {isUpdating && (
            <>
              <p className="att-breakdown-status" role="status">
                <span className="att-status-spinner" aria-hidden="true" />
                <span className="att-breakdown-status-text">
                  {recovering ? "Reconnecting to JUET's portal…"
                    : slow ? SLOW_PORTAL_MESSAGE
                    : activeDetail ? "Updating breakdown…" : "Loading class breakdown…"}
                </span>
              </p>
              {!activeDetail && (
                <div className="att-log-list is-cold-skeleton" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) => (
                    <ClassSkeletonRow key={i} />
                  ))}
                </div>
              )}
            </>
          )}
          {detail.error && (
            <SectionError label="Subject detail" error={detail.error} retry={detail.retry} />
          )}
          {activeDetail && !emptyHistory && (
            <div className="att-detail-grid">
              <CombinedClassLog
                log={combinedLog}
                flippedIndices={flippedIndices}
                isCalculatorOpen={isCalcOpen}
                canFlipMore={wronglyAbsentCount < maxWronglyAbsent}
                onToggleAbsent={handleToggleAbsentRow}
                isUpdating={isUpdating}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
