import { memo, useState } from "react";
import { parseIndianDateTime } from "../DataViews";
import { cleanDateTime, parseClassLogs, type ClassRecord } from "../../lib/attendanceCalc";

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const INDIAN_DT_RE = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2})\s*(AM|PM)?)?$/i;

function parseAndFormatClassDateTime(dt?: string): { ts: number; dateLabel: string } {
  if (!dt) return { ts: 0, dateLabel: "—" };
  const m = INDIAN_DT_RE.exec(dt);
  if (m) {
    const day = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const year = parseInt(m[3], 10);
    let hours = 0;
    let minutes = 0;
    if (m[4]) {
      hours = parseInt(m[4], 10);
      minutes = parseInt(m[5], 10);
      const ampm = m[6]?.toUpperCase();
      if (ampm === "PM" && hours < 12) hours += 12;
      if (ampm === "AM" && hours === 12) hours = 0;
    }
    const ts = new Date(year, month - 1, day, hours, minutes).getTime();
    const ampmOut = hours >= 12 ? "PM" : "AM";
    const h12 = hours % 12 || 12;
    const minStr = minutes < 10 ? `0${minutes}` : String(minutes);
    return { ts, dateLabel: `${day} ${MONTH_NAMES[month - 1] ?? month}, ${h12}:${minStr} ${ampmOut}` };
  }
  const ms = parseIndianDateTime(dt) ?? 0;
  if (!ms) return { ts: 0, dateLabel: cleanDateTime(dt) };
  const d = new Date(ms);
  const day = d.getDate();
  const month = MONTH_NAMES[d.getMonth()];
  let hours = d.getHours();
  const minutes = d.getMinutes();
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  const minStr = minutes < 10 ? `0${minutes}` : String(minutes);
  return { ts: ms, dateLabel: `${day} ${month}, ${hours}:${minStr} ${ampm}` };
}

type IndexedClassRecord = ClassRecord & { index: number; dateLabel: string; counted: boolean };

interface CombinedClassLogData {
  total: number;
  attended: number;
  absent: number;
  allClasses: IndexedClassRecord[];
}

export function buildCombinedClassLog(data: Record<string, unknown> | null | undefined, includesPractical = true): CombinedClassLogData {
  if (!data) return { total: 0, attended: 0, absent: 0, allClasses: [] };
  let tot = 0;
  let att = 0;
  const classes: { record: ClassRecord; ts: number; dateLabel: string }[] = [];

  for (const [type, raw] of Object.entries(data)) {
    const stats = parseClassLogs(raw, type);
    if (!stats) continue;
    tot += stats.total;
    att += stats.attended;
    for (const c of stats.classes) {
      const parsed = parseAndFormatClassDateTime(c.datetime);
      classes.push({ record: c, ts: parsed.ts, dateLabel: parsed.dateLabel });
    }
  }

  classes.sort((a, b) => b.ts - a.ts);

  return {
    total: tot,
    attended: att,
    absent: tot - att,
    allClasses: classes.map(({ record, dateLabel }, index) => ({
      ...record, index, dateLabel,
      counted: record.type !== "P" || includesPractical,
    })),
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

  const filtered = filter === "all" ? allClasses : allClasses.filter(c => c.isAttended === (filter === "present"));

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
              const canToggle = c.counted && !c.isAttended && isCalculatorOpen && (isFlipped || canFlipMore);

              return <ClassLogRow key={c.index} record={c} isFlipped={isFlipped} onToggle={canToggle ? onToggleAbsent : undefined} />;
            })}
          </div>
        </>
      )}
    </div>
  );
});

const ClassLogRow = memo(function ClassLogRow({ record: c, isFlipped, onToggle }: {
  record: IndexedClassRecord;
  isFlipped: boolean;
  onToggle?: (index: number) => void;
}) {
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
      {onToggle && (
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
      <span className="att-log-date">{c.dateLabel}</span>
      {c.type && <span className="att-log-type-tag">{c.type}</span>}
    </div>
  );

  return (
    <div
      className={`att-log-row ${c.isAttended ? "row-present" : isFlipped ? "row-edited" : "row-absent"} ${onToggle ? "is-interactive" : ""}`}
      role="listitem"
    >
      {onToggle ? (
        <button
          type="button"
          className="att-log-toggle"
          aria-pressed={isFlipped}
          onClick={() => onToggle(c.index)}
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
});
