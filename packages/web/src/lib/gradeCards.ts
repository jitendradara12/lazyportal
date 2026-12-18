import type { Semester } from "../types";
import { toCourses, totals } from "./cgpa.ts";

type Row = Record<string, unknown>;

// Registration IDs are opaque. Use consecutive academic periods through
// the selected card, regardless of the order in the picker.
export function gradeHistory(semesters: (Semester & { stynumber?: unknown })[], selected: string) {
  const periods = new Map<string, { period: number; sty?: unknown }>();
  for (const term of semesters) {
    const match = String(term.registrationcode ?? "").trim().match(/^(\d{4})(ODD|EVE|EVEN)(?:SEM)?$/i);
    const id = String(term.registrationid ?? "");
    if (!match || !id || periods.has(id)) return null;
    const period = Number(match[1]) * 2 + Number(match[2].toUpperCase() === "ODD");
    periods.set(id, { period, sty: term.stynumber });
  }
  const end = periods.get(selected)?.period;
  if (end == null) return null;
  const history = [...periods].filter(([, t]) => t.period <= end).sort((a, b) => a[1].period - b[1].period);
  if (history.some(([, { period, sty }], i) =>
    period !== history[0][1].period + i || (sty != null && Number(sty) !== i + 1))) return null;
  // A lone card without a semester number only establishes its own SGPA.
  if (history.length === 1 && history[0][1].sty == null) return [];
  return history.map(([id]) => id);
}

export function gradeCard(rows: Row[] = []) {
  const courses = toCourses(rows);
  const codes = new Set<string>();
  const complete = courses.length === rows.length && courses.every(course => {
    const { points, credits } = course;
    if (credits === 0) return true;
    const code = course.code.trim().toUpperCase();
    if (code && codes.has(code)) return false;
    codes.add(code);
    return credits != null && credits > 0 && points != null && points >= 0 && points <= credits * 10;
  });
  const sum = complete ? totals(courses) : null;
  return { courses, sum: sum?.count ? sum : null };
}

// A missing card can be fetched. An ambiguous repeat or incomplete
// paper needs authoritative results, even if all the cards are loaded.
export function gradeCardSummary(ids: string[], saved: (id: string) => Row[] | null) {
  const missing: string[] = [];
  const codes = new Set<string>();
  let points = 0, credits = 0;
  for (const id of ids) {
    const rows = saved(id);
    if (!rows?.length) {
      missing.push(id);
      continue;
    }
    const { courses, sum } = gradeCard(rows);
    if (!courses.length) {
      missing.push(id);
      continue;
    }
    if (!sum) return { state: "incomplete" } as const;
    for (const course of courses) {
      if (!course.credits) continue;
      const code = course.code.trim().toUpperCase();
      if (!code || codes.has(code) || course.minor) return { state: "incomplete" } as const;
      codes.add(code);
    }
    points += sum.points;
    credits += sum.credits;
  }
  if (missing.length) return { state: "missing", missing } as const;
  if (!credits) return { state: "incomplete" } as const;
  return { state: "ready", points, credits, cgpa: points / credits, count: ids.length } as const;
}
