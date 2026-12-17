import { useStableHandler } from "../hooks/useStableHandler";
import { SheetFrame } from "./attendance/SheetFrame";
import { buildCombinedClassLog, ClassSkeletonRow, CombinedClassLog } from "./attendance/ClassLog";
import "./subject-sheet.css";
import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { SectionError } from "./DataViews";
import type { SheetProps } from "./SubjectHistory";
import {
  combinedAttendance,
  computeBunkMargin,
  formatSheetMargin,
  isSubjectDetailComplete,
  simulateAttendance,
  subjectName,
  pct,
} from "../lib/attendanceCalc";
import { WhatIfStepper } from "./WhatIfStepper";
import { useAttendanceTargets } from "../hooks/useAttendanceTargets";
import { selectionHaptic } from "../lib/nativeInteractions";
import { SLOW_PORTAL_MESSAGE } from "../hooks/useSlowRequest";

// Calculator and gesture updates are local. They never need to re-read the
// persistent cache or validate the portal snapshot that produced this view.
export function SubjectDetailSheet({
  row, showPrevious, activeDetail, savedBreakdown, detail, recovering, slow, handleClose, isClosing,
}: SheetProps) {
  const isUpdating = detail.loading || detail.refreshing;
  const { targets, defaultTarget } = useAttendanceTargets();
  const [target, setTarget] = useState(defaultTarget);
  const [attendCount, setAttendCount] = useState(0);
  const [bunkCount, setBunkCount] = useState(0);
  const [flippedOrder, setFlippedOrder] = useState<number[]>([]);
  const [unbackedWronglyAbsent, setUnbackedWronglyAbsent] = useState(0);
  const [isCalcOpen, setIsCalcOpen] = useState(false);
  const { name, badge } = subjectName(row.subjectcode);
  const rawCode = row.individualsubjectcode ? String(row.individualsubjectcode).trim() : "";
  const sheetCode = badge || (rawCode && rawCode.toLowerCase() !== name.toLowerCase() ? rawCode : "");
  const attInfo = useMemo(() => combinedAttendance(row, activeDetail, savedBreakdown),
    [row, activeDetail, savedBreakdown]);
  const emptyHistory = !attInfo.hasHeldClasses && attInfo.pctNum === null && isSubjectDetailComplete(row, activeDetail);

  const separate = attInfo.scope === "separate";
  const uncertain = attInfo.scope === "uncertain";
  const canCalculate = attInfo.hasHeldClasses && !uncertain;
  const combinedLog = useMemo(() => buildCombinedClassLog(separate
    ? { L: activeDetail?.L, T: activeDetail?.T } : activeDetail), [activeDetail, separate]);
  const practicalLog = useMemo(() => separate && buildCombinedClassLog({ P: activeDetail?.P }),
    [activeDetail, separate]);
  const previous = !showPrevious ? [] : ["L", "T", "P"].flatMap(type => {
    const value = pct(row[`${type}prepercentage`]);
    return value === null || !row[`${type}subjectcomponentid`] ? [] : [`${type} ${value}%`];
  });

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
  const isSimulated = canCalculate && (attendCount > 0 || bunkCount > 0 || wronglyAbsentCount > 0);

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

  const handleToggleAbsentRow = useStableHandler((index: number) => {
    if (!isCalcOpen) return;
    if (!flippedOrder.includes(index) && flippedOrder.length >= maxWronglyAbsent) return;
    selectionHaptic();
    setFlippedOrder((prev) => {
      if (prev.includes(index)) return prev.filter((i) => i !== index);
      if (prev.length >= maxWronglyAbsent) return prev;
      return [...prev, index];
    });
  });

  const activeMargin = isSimulated ? sim.margin : computeBunkMargin(attInfo.totalPresent, attInfo.totalClasses, target / 100);
  const activeMarginText = attInfo.savedMismatch ? "" : formatSheetMargin(activeMargin);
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

  return (
    <SheetFrame name={name} sheetCode={sheetCode} handleClose={handleClose} isClosing={isClosing}>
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
            {displayTotal > 0 && !uncertain && (
              <div className="att-sheet-ratio-group">
                <span className="att-sheet-ratio-val">
                  <strong>{displayPresent}</strong> / {displayTotal}
                </span>
                <span className="att-sheet-ratio-label">
                  {separate ? "theory attended" : !isSimulated && savedBreakdown ? "saved attended" : "attended"}
                </span>
                {isSimulated && (
                  <span className="att-sheet-score-orig">
                    · was {baseSim.pct}
                  </span>
                )}
              </div>
            )}
          </div>

          {previous.length > 0 && <small className="muted">Previous · {previous.join(" · ")}</small>}
          {uncertain ? (
            <p className="muted">JUET’s totals don’t confirm which classes count. Calculator paused.</p>
          ) : attInfo.savedMismatch && (
            <p className="muted">What-if uses saved classes. JUET’s latest percentage differs.</p>
          )}
          {/* Interactive Target Selector & Actionable Advice in Same Compact Row */}
          {canCalculate && (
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
        {canCalculate && (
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
              flippedIndices={canCalculate ? flippedIndices : undefined}
              isCalculatorOpen={canCalculate && isCalcOpen}
              canFlipMore={wronglyAbsentCount < maxWronglyAbsent}
              onToggleAbsent={handleToggleAbsentRow}
              isUpdating={isUpdating}
            />
            {practicalLog && practicalLog.total > 0 && (
              <details>
                <summary>Practical · {practicalLog.attended}/{practicalLog.total} attended separately</summary>
                <CombinedClassLog log={practicalLog} />
              </details>
            )}
          </div>
        )}
      </div>
    </SheetFrame>
  );
}
