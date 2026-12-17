import { formatCredits, formatGpa, formatSubjectName, totals, type CourseGrade } from "../../lib/cgpa";

export function PointsCell({ course }: { course: Pick<CourseGrade, "credits" | "points" | "maxPoints"> }) {
  if (!course.credits) return <td className="num paper-points is-nil">—</td>;
  return (
    <td className="num paper-points">
      <strong>{formatCredits(course.points)}</strong>
      <span className="paper-of">/{formatCredits(course.maxPoints)}</span>
    </td>
  );
}

export function PointsFooter({ sum }: { sum: ReturnType<typeof totals> }) {
  if (!sum.count) return null;
  return (
    <tfoot>
      <tr>
        <th scope="row">Total</th>
        <td className="grade-col" />
        <td className="num paper-points">
          <strong>{formatCredits(sum.points)}</strong>
          <span className="paper-of">/{formatCredits(sum.max)}</span>
        </td>
      </tr>
      {sum.sgpa != null && (
        <tr className="paper-sum">
          <td colSpan={3}>
            {formatCredits(sum.points)} points ÷ {formatCredits(sum.credits)} credits = <strong>{formatGpa(sum.sgpa)}</strong> SGPA
          </td>
        </tr>
      )}
    </tfoot>
  );
}

export function PaperTable({ caption, courses }: { caption: string; courses: CourseGrade[] }) {
  const sum = totals(courses);
  return (
    <table className="paper-table">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Subject</th>
          <th scope="col" className="grade-col">Grade</th>
          <th scope="col" className="num">Points</th>
        </tr>
      </thead>
      <tbody>
        {courses.map((c, i) => {
          const nonCredit = c.credits === 0;
          const note = [c.minor && "Minor", nonCredit && "Non-credit", c.credits == null && "Credits unavailable", c.fail && "Fail"].filter(Boolean).join(" · ");
          return (
            <tr key={`${c.code}:${i}`} className={`${c.fail ? "is-fail" : ""}${nonCredit ? " is-nil" : ""}`}>
              <th scope="row">
                <span className="paper-subject">{formatSubjectName(c.name || c.code)}</span>
                {note && <span className="paper-note">{note}</span>}
              </th>
              <td className="paper-grade">{c.grade}</td>
              <PointsCell course={c} />
            </tr>
          );
        })}
      </tbody>
      {courses.every(c => c.credits != null && (!c.credits || c.points != null)) && <PointsFooter sum={sum} />}
    </table>
  );
}
