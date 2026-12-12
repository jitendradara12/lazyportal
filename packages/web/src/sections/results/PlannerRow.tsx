import { memo } from "react";
import { formatCredits } from "../../lib/cgpa";
import { ChevronDown } from "../../components/icons";
import { GRADE_SCALE, nextCredit, type ForecastCourse, type LetterGrade } from "../../lib/forecast";
import { PointsCell } from "./GradeTable";

export const PlannerRow = memo(function PlannerRow({
  course: c, points, maxPoints, fail, canRemove, onEdit,
}: {
  course: ForecastCourse;
  points: number | null;
  maxPoints: number | null;
  fail: boolean;
  canRemove: boolean;
  onEdit: (id: string, patch: Partial<ForecastCourse> | null) => void;
}) {
  return (
    <tr className={`${fail ? "is-fail" : ""}${!c.credits ? " is-nil" : ""}`}>
      <th scope="row">
        <span className="paper-subject">{c.name}</span>
        <span className="planner-row-controls">
          <button
            type="button"
            className="planner-credit-btn"
            onClick={() => onEdit(c.id, { credits: nextCredit(c.credits) })}
            aria-label={`Change credits for ${c.name}, currently ${formatCredits(c.credits)}`}
          >
            {formatCredits(c.credits)} cr
          </button>
          <button
            type="button"
            className="planner-remove-btn"
            onClick={() => onEdit(c.id, null)}
            disabled={!canRemove}
            aria-label={`Remove ${c.name}`}
          >
            ×
          </button>
        </span>
      </th>
      <td className="paper-grade">
        <div className="planner-grade-wrap">
          <select
            className="planner-grade-select"
            value={c.grade}
            onChange={(e) => onEdit(c.id, { grade: e.target.value as LetterGrade })}
            aria-label={`Grade for ${c.name}`}
          >
            {GRADE_SCALE.map((entry) => (
              <option key={entry.grade} value={entry.grade}>
                {entry.grade}
              </option>
            ))}
          </select>
          <ChevronDown className="planner-grade-caret" size={12} />
        </div>
      </td>
      <PointsCell course={{ credits: c.credits, points, maxPoints }} />
    </tr>
  );
});
