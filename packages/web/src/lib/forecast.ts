import {
  cumulativeStats,
  formatGpa,
  formatSubjectName,
  isFail,
  resolveTermPoints,
  toNumber,
  totals,
  type CourseGrade,
  type Term,
} from "./cgpa.ts";

type Row = Record<string, unknown>;

export const GRADE_SCALE = [
  { grade: "O", gp: 10 },
  { grade: "A+", gp: 9 },
  { grade: "A", gp: 8 },
  { grade: "B+", gp: 7 },
  { grade: "B", gp: 6 },
  { grade: "C", gp: 5 },
  { grade: "P", gp: 4 },
  { grade: "F", gp: 0 },
] as const;

export type LetterGrade = (typeof GRADE_SCALE)[number]["grade"];

const GRADE_POINT_MAP = new Map<string, number>(GRADE_SCALE.map((entry) => [entry.grade, entry.gp]));

/** Map a letter grade (e.g. "O", "A+", "F") to its 10-point grade point, or null if unknown. */
export function gradeToPoint(grade: string): number | null {
  const normalized = String(grade ?? "").trim().toUpperCase();
  const gp = GRADE_POINT_MAP.get(normalized);
  return gp !== undefined ? gp : null;
}

export interface ForecastCourse {
  id: string;
  name: string;
  credits: number;
  grade: LetterGrade;
}

export interface ForecastInput {
  sgpa: number;
  credits?: number;
  courses?: ForecastCourse[];
  useCourses?: boolean;
}

/** Convert forecasted subject rows into CourseGrade entries for `totals()` and table rendering. */
export function forecastCoursesToGrades(courses: ForecastCourse[]): CourseGrade[] {
  return (courses ?? []).map((c) => {
    const credits = Number.isFinite(c.credits) && c.credits >= 0 ? c.credits : 0;
    const gradePoint = gradeToPoint(c.grade);
    return {
      code: "",
      name: c.name,
      grade: c.grade,
      credits,
      gradePoint,
      points: gradePoint != null ? gradePoint * credits : null,
      maxPoints: credits * 10,
      minor: false,
      fail: isFail(c.grade),
    };
  });
}

/** Drop forecasted terms at or below the latest published semester so upstream updates supersede old forecasts. */
export function pruneForecasts(
  actualTerms: Term[],
  forecasts: Record<number, ForecastInput>,
): Record<number, ForecastInput> {
  const maxActualSty = actualTerms.reduce((m, t) => Math.max(m, t.sty), 0);
  // Preserve identity when nothing needs writing back to storage.
  let next: Record<string, ForecastInput> = forecasts ?? {};
  for (const [key, input] of Object.entries(next)) {
    const sty = Number(key);
    if (Number.isInteger(sty) && sty > maxActualSty && input) continue;
    if (next === forecasts) next = { ...forecasts };
    delete next[key];
  }

  return next;
}

/** Merge actual completed terms with forecasted future terms and compute running CGPA. */
export function projectForecasts(actualTerms: Term[], forecasts: Record<number, ForecastInput>) {
  const baseStats = cumulativeStats(actualTerms);
  const pruned = pruneForecasts(actualTerms, forecasts);
  const combined = actualTerms.slice();

  for (const [key, input] of Object.entries(pruned)) {
    const sty = Number(key);

    let coursePlan: Term["coursePlan"];
    let credits: number | null;
    let points: number | null;
    let sgpa: number | null;

    if (input.useCourses && input.courses && input.courses.length > 0) {
      const grades = forecastCoursesToGrades(input.courses);
      const sum = totals(grades);
      coursePlan = { grades, sum };
      credits = sum.credits;
      points = sum.points;
      sgpa = sum.sgpa;
    } else {
      credits =
        input.credits != null && Number.isFinite(input.credits)
          ? Math.max(0, input.credits)
          : baseStats.defaultTermCredits;
      sgpa = Math.min(10, Math.max(0, Number.isFinite(input.sgpa) ? input.sgpa : 0));
      points = sgpa * credits;
    }

    combined.push({
      sty,
      sgpa,
      cgpa: null,
      credits,
      points,
      forecasted: true,
      coursePlan,
      raw: {},
    });
  }

  combined.sort((a, b) => a.sty - b.sty);

  let runningPoints = 0;
  let runningCredits = 0;

  const terms = combined.map((t) => {
    const pts = resolveTermPoints(t);
    if ((t.credits ?? 0) > 0 && pts != null) {
      runningPoints += pts;
      runningCredits += t.credits!;
    }
    const computedCgpa = runningCredits > 0 ? runningPoints / runningCredits : t.cgpa;
    const cgpa = t.forecasted || t.cgpa == null ? computedCgpa : t.cgpa;
    return {
      ...t,
      points: pts,
      cgpa,
    };
  });
  return { terms, forecasts: pruned, actualStats: baseStats };
}

export interface TargetRequirement {
  targetCgpa: number;
  label: string;
  requiredSgpa: number;
  achievable: boolean;
  alreadyMet: boolean;
}

const DEFAULT_TARGETS = [7.5, 8.0, 8.5, 9.0];

/** Calculate SGPA required in the next semester (`futureCredits`) to reach target CGPAs. */
export function requiredSgpaForTargets(
  actualTerms: Term[],
  futureCredits?: number,
  targets?: number[],
): TargetRequirement[] {
  const stats = cumulativeStats(actualTerms);
  const cr = futureCredits ?? stats.defaultTermCredits;
  if (!Number.isFinite(cr) || cr <= 0) return [];

  const currentCgpa = stats.cgpa;
  const entries: Array<{ targetCgpa: number; label: string }> = (targets ?? DEFAULT_TARGETS).map(
    (targetCgpa) => ({
      targetCgpa,
      label: formatGpa(targetCgpa),
    }),
  );

  if (targets == null && currentCgpa != null) {
    const maintain = Math.round(currentCgpa * 100) / 100;
    if (!entries.some((e) => Math.abs(e.targetCgpa - maintain) < 0.005)) {
      entries.push({ targetCgpa: maintain, label: "Maintain" });
    }
  }

  return entries
    .map(({ targetCgpa, label }) => {
      const rawRequired = (targetCgpa * (stats.credits + cr) - stats.points) / cr;
      const requiredSgpa = rawRequired === 0 ? 0 : rawRequired;
      return {
        targetCgpa,
        label,
        requiredSgpa,
        achievable: requiredSgpa <= 10 && requiredSgpa >= 0,
        alreadyMet: currentCgpa != null && currentCgpa >= targetCgpa,
      };
    })
    .sort((a, b) => a.targetCgpa - b.targetCgpa);
}

export const CGPA_SLOTS = 8;
const CREDIT_CYCLE = [4, 3, 2, 1.5, 1] as const;

const DEFAULT_COURSE_TEMPLATE: ReadonlyArray<{ name: string; credits: number }> = [
  { name: "Theory Course 1", credits: 4 },
  { name: "Theory Course 2", credits: 4 },
  { name: "Theory Course 3", credits: 4 },
  { name: "Theory Course 4", credits: 3 },
  { name: "Theory Course 5", credits: 3 },
  { name: "Lab 1", credits: 1 },
  { name: "Lab 2", credits: 1 },
  { name: "Lab 3", credits: 1 },
];

export function nextCredit(current: number): number {
  const idx = CREDIT_CYCLE.findIndex((c) => Math.abs(c - current) < 0.01);
  return CREDIT_CYCLE[(idx + 1) % CREDIT_CYCLE.length];
}

export function nearestLetterGrade(sgpa: number): LetterGrade {
  let best: LetterGrade = "A";
  let bestDiff = Infinity;
  for (const entry of GRADE_SCALE) {
    if (entry.gp === 0) continue;
    const diff = Math.abs(entry.gp - sgpa);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = entry.grade;
    }
  }
  return best;
}

export function parseForecasts(raw: string | null): Record<number, ForecastInput> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const validGrades = new Set<string>(GRADE_SCALE.map((g) => g.grade));
    const out: Record<number, ForecastInput> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const sty = Number(k);
      if (!Number.isInteger(sty) || sty <= 0 || !v || typeof v !== "object") continue;
      const item = v as Record<string, unknown>;
      const sgpa = typeof item.sgpa === "number" && Number.isFinite(item.sgpa) ? item.sgpa : 8.0;
      const credits =
        typeof item.credits === "number" && Number.isFinite(item.credits) && item.credits > 0
          ? item.credits
          : undefined;
      const useCourses = typeof item.useCourses === "boolean" ? item.useCourses : undefined;
      const courses = Array.isArray(item.courses)
        ? item.courses
            .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
            .map((c, idx) => ({
              id: typeof c.id === "string" && c.id ? c.id : `c-${sty}-${idx}`,
              name: typeof c.name === "string" && c.name.trim() ? c.name : `Course ${idx + 1}`,
              credits: typeof c.credits === "number" && Number.isFinite(c.credits) && c.credits >= 0 ? c.credits : 3,
              grade: (typeof c.grade === "string" && validGrades.has(c.grade) ? c.grade : "A") as LetterGrade,
            }))
        : undefined;
      out[sty] = { sgpa, credits, useCourses, courses };
    }
    return out;
  } catch {
    return {};
  }
}

export function seedCoursesFromRows(cachedRows: Row[], sty: number, defaultSgpa: number): ForecastCourse[] {
  const grade = nearestLetterGrade(defaultSgpa);
  if (cachedRows.length > 0) {
    const seen = new Map<string, { name: string; credits: number | null; lab: boolean }>();
    for (const row of cachedRows) {
      const rawSubjectCode = String(row.subjectcode ?? "").trim();
      const parenMatch = rawSubjectCode.match(/^(.+?)\(([^)]+)\)$/);
      const rawCode = (parenMatch ? parenMatch[2] : rawSubjectCode).trim().toUpperCase();
      const rawName = String(row.subjectdesc ?? row.subjectname ?? row.subject ?? (parenMatch ? parenMatch[1] : rawSubjectCode)).trim();
      if (!rawCode && !rawName) continue;
      const formatted = formatSubjectName(rawName || rawCode);
      const key = rawCode || formatted.toUpperCase();
      const cr = toNumber(row.credits ?? row.coursecredit ?? row.coursecreditpoint ?? row.credit);
      const hasPracticalOnly = Boolean(row.Psubjectcomponentid) && !row.Lsubjectcomponentid && !row.Tsubjectcomponentid;
      const prev = seen.get(key);
      if (!prev) {
        seen.set(key, { name: formatted, credits: cr != null && cr > 0 ? cr : null, lab: hasPracticalOnly });
      } else {
        if (!prev.name && formatted) prev.name = formatted;
        if (prev.credits == null && cr != null && cr > 0) prev.credits = cr;
        if (hasPracticalOnly) prev.lab = true;
      }
    }
    if (seen.size > 0) {
      let idx = 0;
      return [...seen.values()].map((entry) => {
        const isLab = entry.lab || /\blab\b/i.test(entry.name);
        const credits = entry.credits ?? (isLab ? 1 : idx < 3 ? 4 : 3);
        const item: ForecastCourse = {
          id: `c-${sty}-${idx}`,
          name: entry.name,
          credits,
          grade,
        };
        idx += 1;
        return item;
      });
    }
  }

  return DEFAULT_COURSE_TEMPLATE.map((t, idx) => ({
    id: `c-${sty}-${idx}`,
    name: t.name,
    credits: t.credits,
    grade,
  }));
}
