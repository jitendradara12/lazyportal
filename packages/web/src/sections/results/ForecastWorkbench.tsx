import { sessionCacheKey, getCached } from "../../hooks/useFeature";
import { selectionHaptic } from "../../lib/nativeInteractions";
import { formatCredits, formatGpa, type Term } from "../../lib/cgpa";
import { type SectionProps, type Semester } from "../../types";
import {
  nearestLetterGrade,
  seedCoursesFromRows,
  type ForecastCourse,
  type ForecastInput,
  type TargetRequirement,
} from "../../lib/forecast";
import { useStableHandler } from "../../hooks/useStableHandler";
import { PlannerRow } from "./PlannerRow";
import { PointsFooter } from "./GradeTable";

type Row = Record<string, unknown>;

function seedCoursesFromCache(
  session: SectionProps["session"],
  sty: number,
  defaultSgpa: number,
): ForecastCourse[] {
  const facultyLatest = getCached<{ rows?: Row[] }>(sessionCacheKey("faculty.latest", session)).data;
  let facultyRows = facultyLatest?.rows ?? [];
  if (facultyRows.length === 0) {
    const lov = getCached<Semester[]>(sessionCacheKey("faculty.lov", session)).data;
    const firstSemId = lov?.[0]?.registrationid;
    if (firstSemId != null) {
      facultyRows = getCached<{ rows?: Row[] }>(sessionCacheKey("faculty.detail", session, String(firstSemId))).data?.rows ?? [];
    }
  }
  const attRows = getCached<{ rows?: Row[] }>(sessionCacheKey("att.initial", session)).data?.rows ?? [];
  return seedCoursesFromRows([...facultyRows, ...attRows], sty, defaultSgpa);
}

export function ForecastWorkbench({
  sty,
  term,
  forecast,
  defaultCredits,
  targets,
  session,
  onUpdate,
  onResetTerm,
}: {
  sty: number;
  term: Term | null;
  forecast: ForecastInput;
  defaultCredits: number;
  targets: TargetRequirement[];
  session: SectionProps["session"];
  onUpdate: (next: ForecastInput) => void;
  onResetTerm: () => void;
}) {
  const useCourses = Boolean(forecast.useCourses);
  const courses = forecast.courses ?? [];
  const courseTotals = term?.coursePlan?.sum;

  const activeCredits = term?.credits ?? forecast.credits ?? defaultCredits;
  const effectiveSgpa = term?.sgpa ?? forecast.sgpa;

  const setSgpa = (nextSgpa: number) => {
    const clamped = Math.min(10, Math.max(4, Math.round(nextSgpa * 100) / 100));
    onUpdate({ ...forecast, sgpa: clamped, useCourses: false });
  };

  const stepSgpa = (delta: number) => {
    selectionHaptic();
    const base = Math.min(10, Math.max(4, effectiveSgpa));
    setSgpa(Math.round((base + delta) * 100) / 100);
  };

  const stepCredits = (delta: number) => {
    if (useCourses) return;
    selectionHaptic();
    const next = Math.min(40, Math.max(1, Math.round((activeCredits + delta) * 2) / 2));
    onUpdate({ ...forecast, credits: next });
  };

  const setPlannerMode = (bySubject: boolean) => {
    if (bySubject === useCourses) return;
    selectionHaptic();
    if (bySubject) {
      const seeded = courses.length > 0 ? courses : seedCoursesFromCache(session, sty, effectiveSgpa);
      onUpdate({ ...forecast, useCourses: true, courses: seeded });
    } else {
      const carriedSgpa =
        courseTotals?.sgpa != null
          ? Math.min(10, Math.max(4, Math.round(courseTotals.sgpa * 100) / 100))
          : forecast.sgpa;
      onUpdate({ ...forecast, useCourses: false, sgpa: carriedSgpa });
    }
  };

  const selectTarget = (req: TargetRequirement) => {
    if (!req.achievable) return;
    selectionHaptic();
    const nextSgpa = Math.min(10, Math.max(0, Math.round(req.requiredSgpa * 1000) / 1000));
    onUpdate({
      ...forecast,
      sgpa: nextSgpa,
      credits: activeCredits || undefined,
      useCourses: false,
    });
  };

  const editCourse = useStableHandler((id: string, patch: Partial<ForecastCourse> | null) => {
    if (!patch && courses.length <= 1) return;
    selectionHaptic();
    const nextCourses = patch
      ? courses.map((c) => (c.id === id ? { ...c, ...patch } : c))
      : courses.filter((c) => c.id !== id);
    onUpdate({ ...forecast, useCourses: true, courses: nextCourses });
  });

  const addCourse = () => {
    selectionHaptic();
    const n = courses.length + 1;
    const nextCourses: ForecastCourse[] = [
      ...courses,
      {
        id: `c-${sty}-${Date.now()}-${n}`,
        name: `Course ${n}`,
        credits: 3,
        grade: nearestLetterGrade(effectiveSgpa),
      },
    ];
    onUpdate({ ...forecast, useCourses: true, courses: nextCourses });
  };

  return (
    <section className="cgpa-term cgpa-forecast-bench" aria-labelledby="cgpa-term-title">
      <div className="cgpa-term-head">
        <div className="cgpa-term-title-group">
          <h2 id="cgpa-term-title">Semester {sty}</h2>
          <span className="cgpa-forecast-badge">Forecast</span>
          <button type="button" className="cgpa-bench-reset" onClick={onResetTerm}>
            Reset
          </button>
        </div>
        <dl className="cgpa-term-stats">
          <div><dt>SGPA</dt><dd>{formatGpa(term?.sgpa ?? effectiveSgpa)}</dd></div>
          <div><dt>CGPA</dt><dd>{formatGpa(term?.cgpa ?? null)}</dd></div>
        </dl>
      </div>

      <div className="cgpa-bench-bar">
        <div className="segmented-pill-toggle cgpa-bench-mode" role="radiogroup" aria-label="Forecast input mode">
          <button
            type="button"
            role="radio"
            aria-checked={!useCourses}
            className={`segmented-pill ${!useCourses ? "active" : ""}`}
            onClick={() => setPlannerMode(false)}
          >
            Quick slider
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={useCourses}
            className={`segmented-pill ${useCourses ? "active" : ""}`}
            onClick={() => setPlannerMode(true)}
          >
            By subject
          </button>
        </div>

        <div className={`cgpa-credits-stepper${useCourses ? " is-disabled" : ""}`} aria-label="Semester credits">
          <button
            type="button"
            className="cgpa-step-btn"
            onClick={() => stepCredits(-0.5)}
            disabled={useCourses || activeCredits <= 1}
            aria-label="Decrease credits"
          >
            −
          </button>
          <span className="cgpa-credits-val">{formatCredits(activeCredits)} cr</span>
          <button
            type="button"
            className="cgpa-step-btn"
            onClick={() => stepCredits(0.5)}
            disabled={useCourses || activeCredits >= 40}
            aria-label="Increase credits"
          >
            +
          </button>
        </div>
      </div>

      {!useCourses && (
        <div className="cgpa-scrubber">
          <div className="cgpa-scrubber-head">
            <label htmlFor={`sgpa-slider-${sty}`}>Expected SGPA</label>
            <span className="cgpa-scrubber-val">{formatGpa(effectiveSgpa)}</span>
          </div>
          <div className="cgpa-scrubber-row">
            <button
              type="button"
              className="cgpa-step-btn"
              onClick={() => stepSgpa(-0.1)}
              disabled={effectiveSgpa <= 4}
              aria-label="Decrease SGPA by 0.10"
            >
              −
            </button>
            <input
              id={`sgpa-slider-${sty}`}
              type="range"
              className="cgpa-slider"
              min={4}
              max={10}
              step={0.05}
              value={Math.min(10, Math.max(4, effectiveSgpa))}
              onChange={(e) => setSgpa(Number(e.target.value))}
              aria-label={`Semester ${sty} expected SGPA`}
            />
            <button
              type="button"
              className="cgpa-step-btn"
              onClick={() => stepSgpa(0.1)}
              disabled={effectiveSgpa >= 10}
              aria-label="Increase SGPA by 0.10"
            >
              +
            </button>
          </div>
        </div>
      )}

      {targets.length > 0 && (
        <div className="cgpa-targets" role="group" aria-label="Target CGPA presets">
          {targets.map((req) => {
            const isKeep = req.label === "Maintain";
            const isActive =
              !useCourses &&
              req.achievable &&
              Math.abs(effectiveSgpa - req.requiredSgpa) < 0.025;
            const chipText = !req.achievable
              ? req.alreadyMet && req.requiredSgpa < 0
                ? `${formatGpa(req.targetCgpa)} CGPA (already met)`
                : `${formatGpa(req.targetCgpa)} CGPA (needs >10 in 1 sem)`
              : isKeep
              ? `Keep ${formatGpa(req.targetCgpa)} → ${formatGpa(req.requiredSgpa)} SGPA`
              : `${formatGpa(req.targetCgpa)} CGPA → ${formatGpa(req.requiredSgpa)} SGPA`;

            return (
              <button
                key={`${req.label}:${req.targetCgpa}`}
                type="button"
                disabled={!req.achievable}
                className={`cgpa-target-chip${isActive ? " is-active" : ""}${!req.achievable ? " is-unreachable" : ""}`}
                onClick={() => selectTarget(req)}
              >
                {chipText}
              </button>
            );
          })}
        </div>
      )}

      {useCourses && (
        <table className="paper-table planner-table">
          <caption className="sr-only">Semester {sty} subject grade planner</caption>
          <thead>
            <tr>
              <th scope="col">Subject</th>
              <th scope="col" className="grade-col">Grade</th>
              <th scope="col" className="num">Points</th>
            </tr>
          </thead>
          <tbody>
            {term?.coursePlan?.grades.map((grade, idx) => {
              const c = courses[idx];
              return (
                <PlannerRow
                  key={c.id}
                  course={c}
                  fail={grade.fail}
                  points={grade.points}
                  maxPoints={grade.maxPoints}
                  canRemove={courses.length > 1}
                  onEdit={editCourse}
                />
              );
            })}
            <tr className="planner-add-row">
              <td colSpan={3}>
                <button type="button" className="planner-add-btn" onClick={addCourse}>
                  + Add subject
                </button>
              </td>
            </tr>
          </tbody>
          {courseTotals && <PointsFooter sum={courseTotals} />}
        </table>
      )}
    </section>
  );
}
