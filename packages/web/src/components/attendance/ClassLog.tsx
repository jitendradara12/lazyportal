import { memo, useState } from "react";
import { parseIndianDateTime } from "../DataViews";
import { cleanDateTime, parseClassLogs, type ClassRecord } from "../../lib/attendanceCalc";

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

export function buildCombinedClassLog(data: Record<string, unknown> | null | undefined): CombinedClassLogData {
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

export function ClassSkeletonRow() {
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
