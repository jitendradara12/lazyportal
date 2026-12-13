import { Fragment, memo, useId, useState } from "react";
import { formatEventCode, getScoreBand, markRowKey, type MarkRow, type SubjectMarks } from "../../lib/marks.ts";
import { titleCase } from "../../components/DataViews";
import { ChevronRight } from "../../components/icons";

function formatMark(value: unknown) {
  if (value == null || String(value).trim() === "") return "—";
  return Number.isFinite(Number(value)) ? Number(value) : String(value);
}

function MarkScore({ row }: { row: MarkRow }) {
  return (
    <span className="score-value" data-band={getScoreBand(row)}>
      <strong>{formatMark(row.obtainedmarks)}</strong>
      <span className="score-total">/{formatMark(row.fullmarks)}</span>
    </span>
  );
}

function CourseHeader({
  course,
  expandable,
  updatedSet,
}: {
  course: SubjectMarks;
  expandable: boolean;
  updatedSet: ReadonlySet<string>;
}) {
  const examItems = course.exams
    .map((exam) => ({
      label: formatEventCode(exam.eventcode),
      isNew: updatedSet.has(markRowKey(exam) ?? ""),
    }))
    .filter((item) => item.label);

  return (
    <>
      <span className="score-info">
        <span className="score-subject">{titleCase(course.subjectdesc || course.subjectcode || "Course")}</span>
        <span className="score-meta">
          {course.subjectcode && <span className="att-code">{course.subjectcode}</span>}
          {course.subjectcode && examItems.length > 0 && (
            <span className="score-meta-sep" aria-hidden="true"> · </span>
          )}
          {examItems.length > 0 && (
            <span className="score-meta-exams">
              {examItems.map((item, idx) => (
                <Fragment key={idx}>
                  {idx > 0 && <span className="score-meta-comma">, </span>}
                  <span className={`score-meta-exam${item.isNew ? " is-new" : ""}`}>{item.label}</span>
                </Fragment>
              ))}
            </span>
          )}
          {expandable && (
            <span className="score-chevron" aria-hidden="true">
              <ChevronRight />
            </span>
          )}
        </span>
      </span>
      <MarkScore row={course} />
    </>
  );
}

function CourseCard({
  course,
  updatedSet,
}: {
  course: SubjectMarks;
  updatedSet: ReadonlySet<string>;
}) {
  const [open, setOpen] = useState(false);
  const breakdownId = useId();
  const expandable = course.exams.length > 1;
  return (
    <li className="score-card">
      <div className={`score-course${expandable && open ? " is-open" : ""}`}>
        {expandable ? (
          <>
            <button
              type="button"
              className="score-header"
              aria-expanded={open}
              aria-controls={breakdownId}
              onClick={() => setOpen((value) => !value)}
            >
              <CourseHeader course={course} expandable updatedSet={updatedSet} />
            </button>
            <div id={breakdownId} className="score-expansion" aria-hidden={!open}>
              <div className="score-expansion-inner">
                <ul className="score-breakdown" aria-label={`${titleCase(course.subjectdesc || course.subjectcode || "Course")} exam marks`}>
                  {course.exams.map((exam, index) => {
                    const isNew = updatedSet.has(markRowKey(exam) ?? "");
                    return (
                      <li key={index} className={`score-exam${isNew ? " is-new" : ""}`}>
                        <span className="score-exam-label">
                          {formatEventCode(exam.eventcode) || "Exam"}
                          {isNew && <span className="score-new-badge">New</span>}
                        </span>
                        <MarkScore row={exam} />
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </>
        ) : (
          <div className="score-header is-static">
            <CourseHeader course={course} expandable={false} updatedSet={updatedSet} />
          </div>
        )}
      </div>
    </li>
  );
}

export const ScoreGroup = memo(function ScoreGroup({
  title,
  headingId,
  items,
  semId,
  updatedSet,
}: {
  title?: string;
  headingId?: string;
  items: SubjectMarks[];
  semId: string | null;
  updatedSet: ReadonlySet<string>;
}) {
  const list = (
    <ul
      className="score-list"
      role="list"
      aria-labelledby={title ? headingId : undefined}
      aria-label={title ? undefined : "Marks by course"}
    >
      {items.map((course, i) => (
        <CourseCard key={`${semId}:${course.subjectcode || course.subjectdesc || i}`} course={course} updatedSet={updatedSet} />
      ))}
    </ul>
  );
  if (!title) return list;
  return (
    <div className="score-group">
      <h2 className="score-group-title" id={headingId}>{title}</h2>
      {list}
    </div>
  );
});
