// Pure calculation and parsing logic for attendance data.
// No React or browser APIs, so it can be tested directly in Node.
import { features } from "@juet/core";
import type { Semester } from "../types";

export type AttRow = {
  subjectcode?: string;
  subjectid?: string | number;
  individualsubjectcode?: string;
  Lsubjectcomponentid?: string;
  Tsubjectcomponentid?: string;
  Psubjectcomponentid?: string;
  Lpercentage?: string | number;
  Tpercentage?: string | number;
  Ppercentage?: string | number;
  LTpercantage?: string | number;
  LTpercentage?: string | number;
};

export interface AttData {
  header: { stynumber?: string } | null;
  semesters: Semester[];
  registrationid?: string | null;
  registrationcode?: string | null;
  rows: AttRow[];
}

/** Title-case a string: "COMPUTER NETWORKS" -> "Computer Networks" */
export function titleCase(s: unknown): string {
  if (s == null) return "";
  const str = String(s);
  if (!str) return "";
  return str
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .replace(/\b(And|Or|Of|The|In|For|To|A|An)\b/g, (w) => w.toLowerCase())
    .replace(/^./, (c) => c.toUpperCase());
}

export function subjectName(code?: string): { name: string; badge: string } {
  if (!code) return { name: "", badge: "" };
  const m = code.match(/^(.+?)\(([^)]+)\)$/);
  if (m) return { name: titleCase(m[1].trim()), badge: m[2] };
  return { name: titleCase(code), badge: "" };
}

/** Stable per-row subject id for cache keys, sync sets, and React keys. */
export function rowSubId(r?: Record<string, unknown> | null): string {
  if (!r) return "";
  return String(r.subjectid ?? r.individualsubjectcode ?? r.subjectcode ?? "");
}

export type AttColorClass = "att-red" | "att-yellow" | "att-normal" | "att-green" | "";

export interface BunkMargin {
  type: "bunk" | "attend" | "none";
  count: number;
  text: string;
}

export interface ClassRecord {
  datetime: string;
  isAttended: boolean;
  type?: string;
}

export interface CombinedAttResult {
  pct: string;
  pctNum: number | null;
  isShort: boolean;
  colorClass: AttColorClass;
  totalClasses: number;
  totalPresent: number;
  hasHeldClasses: boolean;
  includesPractical: boolean;
  countsMismatch?: boolean;
}

const NEEDS_CLEAN_DATETIME_RE = /:[AP]M|[()\-]|\s\s/i;

export function cleanDateTime(dt?: string): string {
  if (!dt) return "—";
  const trimmed = dt.trim();
  if (!trimmed) return "—";
  if (!NEEDS_CLEAN_DATETIME_RE.test(trimmed)) return trimmed;
  return trimmed
    .replace(/:([AP]M)/gi, " $1")
    .replace(/[()]/g, " ")
    .replace(/\s*-\s*/g, " – ")
    .replace(/\s+/g, " ")
    .trim();
}

export function percentagePrecision(value: unknown): number {
  const decimals = String(value).replace("%", "").trim().split(".")[1]?.length ?? 0;
  return Math.min(100, Math.max(1, decimals));
}

export function pct(v: unknown): number | null {
  if (v == null) return null;
  const s = String(v).replace("%", "").trim();
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function getColorClass(val: number | null): AttColorClass {
  if (val === null) return "";
  if (val < 70) return "att-red";
  if (val < 80) return "att-yellow";
  if (val < 90) return "att-normal";
  return "att-green";
}

export interface SimulatedAttendance {
  attendCount: number;
  missCount: number;
  wronglyAbsentCount: number;
  minAttend: number;
  minMiss: number;
  totalPresent: number;
  totalClasses: number;
  pct: string;
  pctNum: number | null;
  colorClass: AttColorClass;
  margin: BunkMargin;
}

/** Simulate future classes (+) or past attendance corrections (-), clamped to valid totals. */
export function simulateAttendance(
  totalPresent: number,
  totalClasses: number,
  attendDelta: number,
  missDelta: number,
  target = 0.70,
  maxDelta = 99,
  wronglyAbsentDelta = 0,
): SimulatedAttendance {
  const safePresent = Math.max(0, totalPresent);
  const safeClasses = Math.max(safePresent, totalClasses);
  const actualAbsents = safeClasses - safePresent;
  const wronglyAbsentCount = Math.min(actualAbsents, Math.max(0, wronglyAbsentDelta));
  const minAttend = safePresent > 0 ? -safePresent : 0;
  const minMiss = safeClasses > safePresent ? -(safeClasses - safePresent) : 0;
  const attendCount = Math.min(maxDelta, Math.max(minAttend, attendDelta));
  const missCount = Math.min(maxDelta, Math.max(minMiss, missDelta));
  const simPresent = safePresent + attendCount + wronglyAbsentCount;
  const simClasses = safeClasses + attendCount + missCount;
  const pctNum = simClasses > 0 ? (simPresent / simClasses) * 100 : null;
  return {
    attendCount,
    missCount,
    wronglyAbsentCount,
    minAttend,
    minMiss,
    totalPresent: simPresent,
    totalClasses: simClasses,
    pct: pctNum !== null ? `${pctNum.toFixed(1)}%` : "—",
    pctNum,
    colorClass: getColorClass(pctNum),
    margin: computeBunkMargin(simPresent, simClasses, target),
  };
}

export function formatSheetMargin(margin: BunkMargin): string {
  if (margin.type === "none") return "";
  if (margin.type === "attend") return `Attend ${margin.count} more`;
  return margin.count > 0 ? `Can bunk ${margin.count}` : "Cannot bunk more";
}

export function computeBunkMargin(present: number, total: number, target = 0.70): BunkMargin {
  if (total <= 0) return { type: "none", count: 0, text: "" };
  // Calculate in percentage units so targets such as 80% do not introduce
  // 1 - 0.8 rounding errors before ceil/floor at exact class boundaries.
  const targetPercent = Math.round(target * 10000) / 100;
  // Criteria is strictly debar below 70% (even 69.9% is debarred)
  if (present * 100 < targetPercent * total) {
    const needed = Math.max(1, Math.ceil((targetPercent * total - present * 100) / (100 - targetPercent)));
    return {
      type: "attend",
      count: needed,
      text: `Need ${needed} ${needed === 1 ? "class" : "classes"}`,
    };
  }

  const canBunk = Math.max(0, Math.floor((present * 100 - targetPercent * total) / targetPercent));
  if (canBunk > 0) {
    return {
      type: "bunk",
      count: canBunk,
      text: `Can bunk ${canBunk} ${canBunk === 1 ? "class" : "classes"}`,
    };
  }

  return {
    type: "bunk",
    count: 0,
    text: "Cannot bunk more",
  };
}

function count(value: unknown): number | null {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function presence(item: Record<string, unknown>): boolean | null {
  // JUET also sends "Current"/"Previous" in attendancestatus. Those describe
  // the record, never whether the student attended.
  const value = item.present ?? item.attendance ?? item.status ?? item.attendancestatus;
  if (value === "Y") return true;
  if (value === "N") return false;
  switch (String(value).trim().toUpperCase()) {
    case "Y": case "YES": case "PRESENT": case "P": case "1": case "TRUE": return true;
    case "N": case "NO": case "ABSENT": case "A": case "AB": case "0": case "FALSE": return false;
    default: return null;
  }
}

// The cache and the UI must agree on what is usable. An explicit empty
// list is valid, but a missing count or an unknown mark is not an absence.
function readComponent(raw: unknown, type: string | undefined, withClasses: boolean) {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const list = Array.isArray(raw) ? raw : obj.student_attdsummarylist ?? obj.attdsummarylist ??
    obj.studentAttdsummarylist ?? obj.summary ?? obj.rows;
  const classes: ClassRecord[] = [];
  let total = 0;
  let attended = 0;
  if (Array.isArray(list) && list.length) {
    total = list.length;
    for (const item of list) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      const isAttended = presence(item);
      if (isAttended === null) return null;
      if (isAttended) attended++;
      if (withClasses) classes.push({
        datetime: cleanDateTime(String(item.datetime ?? item.date ?? "")), isAttended, type,
      });
    }
  } else {
    if (list != null && !Array.isArray(list)) return null;
    const held = obj.totalclass ?? obj.totalclasses ?? obj.Totalclass;
    const present = obj.totalpresent ?? obj.present ?? obj.Totalpresent;
    if (list == null || held != null || present != null) {
      const n = count(held);
      const p = count(present);
      if (n === null || p === null || p > n) return null;
      total = n;
      attended = p;
    }
  }
  const pct = total > 0 ? ((attended / total) * 100).toFixed(1) : null;
  return { total, attended, absent: total - attended, pct, classes };
}

export function isSubjectDetailComplete(
  row: Record<string, unknown>,
  detail?: Record<string, unknown> | null,
): boolean {
  if (!detail || typeof detail !== "object") return false;
  return ["L", "T", "P"].every(type =>
    !features.getAttendanceComponentIds(row[`${type}subjectcomponentid`]).length ||
    readComponent(detail[type], type, false) !== null);
}

/** Totals-only callers skip normalizing individual class dates. */
export function parseClassLogs(raw: unknown, type?: string, withClasses = true) {
  const parsed = readComponent(raw, type, withClasses);
  return parsed?.total ? parsed : null;
}

export function isLabRow(r: Record<string, unknown>): boolean {
  return Boolean(
    (features.getAttendanceComponentIds(r.Psubjectcomponentid).length || r.Ppercentage) &&
    !features.getAttendanceComponentIds(r.Lsubjectcomponentid).length &&
    !features.getAttendanceComponentIds(r.Tsubjectcomponentid).length
  );
}

/** Read exact overview counts across the field spellings used by the portal. */
export function overviewCounts(row: Record<string, unknown>, type?: string): [number | null, number | null] {
  const firstCount = (...keys: string[]) => {
    for (const key of keys) {
      const n = count(row[key]);
      if (n !== null) return n;
    }
    return null;
  };
  return type ? [
    firstCount(`${type}totalclass`, `${type}Totalclass`, `${type.toLowerCase()}totalclass`),
    firstCount(`${type}totalpresent`, `${type}Totalpresent`, `${type.toLowerCase()}totalpresent`),
  ] : [
    firstCount("totalclass", "totalclasses", "Totalclass"),
    firstCount("totalpresent", "totalpresents", "Totalpresent"),
  ];
}

type Counts = { total: number; present: number };
type Components = Partial<Record<"L" | "T" | "P", Counts>>;

function matchesPercentage({ total, present }: Counts, value: unknown) {
  return total > 0 && Number((present / total * 100).toFixed(percentagePrecision(value))) === pct(value);
}

// Some mixed subjects publish a separate practical percentage. Only add
// practicals to L/T when the overall counts or percentage distinguish them.
function combinedCounts(row: Record<string, unknown>, { L, T, P }: Components) {
  const lt = { total: (L?.total ?? 0) + (T?.total ?? 0), present: (L?.present ?? 0) + (T?.present ?? 0) };
  if (!P?.total) return { ...lt, includesPractical: false, ambiguous: false };
  const all = { total: lt.total + P.total, present: lt.present + P.present };
  const [total, present] = overviewCounts(row);
  const percentage = row.LTpercantage ?? row.LTpercentage;
  const matches = (counts: Counts) => {
    if (total !== null || (present !== null && P.present > 0)) {
      return (total === null || total === counts.total) && (present === null || present === counts.present);
    }
    return matchesPercentage(counts, percentage);
  };
  const withPractical = matches(all);
  const withoutPractical = matches(lt);
  const includesPractical = !lt.total || (withPractical && !withoutPractical);
  return {
    ...(includesPractical ? all : lt), includesPractical,
    ambiguous: lt.total > 0 && withPractical === withoutPractical,
  };
}

function compareCountsAgainstOverview(
  total: number,
  present: number,
  expectedTotal: number | null,
  expectedPresent: number | null,
  rawPercentage: unknown,
): boolean | null {
  if ((expectedTotal !== null && total !== expectedTotal) ||
    (expectedPresent !== null && present !== expectedPresent)) return false;
  let known = expectedTotal !== null || expectedPresent !== null;
  if (expectedTotal !== null && expectedPresent !== null) return true;
  const percentage = pct(rawPercentage);
  if (percentage !== null && percentage >= 0 && percentage <= 100) {
    if (total === 0) {
      if (percentage > 0) return false;
      // A portal 0% can mean either no classes or all classes missed.
    } else {
      if (!matchesPercentage({ total, present }, rawPercentage)) return false;
      known = true;
    }
  }
  return known ? true : null;
}

/** True/false means agreement/disagreement; null means the overview cannot verify the history. */
export function subjectDetailMatchesOverview(
  row: Record<string, unknown>,
  detail?: Record<string, unknown> | null,
): boolean | null {
  if (!detail) return false;
  let known = false;
  let exactComponents = true;
  const parts: Components = {};
  for (const type of ["L", "T", "P"] as const) {
    if (!features.getAttendanceComponentIds(row[`${type}subjectcomponentid`]).length) continue;
    const parsed = readComponent(detail[type], type, false);
    if (!parsed) return false;
    const { total, attended: present } = parsed;
    parts[type] = { total, present };
    const [expectedTotal, expectedPresent] = overviewCounts(row, type);
    const result = compareCountsAgainstOverview(total, present, expectedTotal, expectedPresent, row[`${type}percentage`]);
    if (result === false) return false;
    known ||= result === true;
    exactComponents &&= expectedTotal !== null && expectedPresent !== null;
  }
  if (parts.L || parts.T || parts.P) {
    const { total, present } = combinedCounts(row, parts);
    const percentage = exactComponents ? undefined : isLabRow(row) ? row.Ppercentage : row.LTpercantage ?? row.LTpercentage;
    const result = compareCountsAgainstOverview(total, present, ...overviewCounts(row), percentage);
    if (result === false) return false;
    known ||= result === true;
  }
  return known ? true : null;
}

function historyMatchesOverviewParsed(
  row: Record<string, unknown>,
  expected: Record<"L" | "T" | "P", boolean>,
  overviewPairs: Record<"L" | "T" | "P", [number | null, number | null]>,
  history: Components,
  overallPair: [number | null, number | null],
  lab: boolean,
): boolean | null {
  let known = false;
  let exactComponents = true;
  const parts: Components = {};
  for (const type of ["L", "T", "P"] as const) {
    if (!expected[type]) continue;
    const part = history[type];
    if (!part) return false;
    parts[type] = part;
    const [expectedTotal, expectedPresent] = overviewPairs[type];
    const result = compareCountsAgainstOverview(part.total, part.present, expectedTotal, expectedPresent, row[`${type}percentage`]);
    if (result === false) return false;
    known ||= result === true;
    exactComponents &&= expectedTotal !== null && expectedPresent !== null;
  }
  if (parts.L || parts.T || parts.P) {
    const { total, present } = combinedCounts(row, parts);
    const percentage = exactComponents ? undefined : lab ? row.Ppercentage : row.LTpercantage ?? row.LTpercentage;
    const result = compareCountsAgainstOverview(total, present, overallPair[0], overallPair[1], percentage);
    if (result === false) return false;
    known ||= result === true;
  }
  return known ? true : null;
}

function overviewFallbackAttendance(
  r: Record<string, unknown>,
  isLab: boolean,
  summary: { total: number; present: number; includesPractical: boolean } | null,
): CombinedAttResult {
  if (summary && summary.total > 0) {
    const val = (summary.present / summary.total) * 100;
    return {
      pct: `${val.toFixed(1)}%`, pctNum: val, isShort: val < 70, colorClass: getColorClass(val),
      totalClasses: summary.total, totalPresent: summary.present, hasHeldClasses: true,
      includesPractical: summary.includesPractical,
    };
  }
  // Fallback when component percentages or official overall percentage are available without class count breakdown
  const officialPct = isLab
    ? pct(r.Ppercentage)
    : pct(r.LTpercantage ?? r.LTpercentage);
  const l = pct(r.Lpercentage);
  const t = pct(r.Tpercentage);
  const p = pct(r.Ppercentage);
  const presentPcts = [l, t, p].filter((x): x is number => x !== null);

  if (officialPct !== null || presentPcts.length > 0) {
    const val = officialPct !== null
      ? officialPct
      : presentPcts.reduce((sum, v) => sum + v, 0) / presentPcts.length;
    const isExact = officialPct !== null || presentPcts.every((x) => x === presentPcts[0]);
    // When no classes have been held (e.g. project/internship), 0% should display as '—'
    const isZeroWithoutClasses = val === 0;
    return {
      pct: isZeroWithoutClasses ? "—" : (isExact ? `${val.toFixed(1)}%` : `~${val.toFixed(1)}%`),
      pctNum: isZeroWithoutClasses ? null : val,
      isShort: !isZeroWithoutClasses && val < 70.0,
      colorClass: !isZeroWithoutClasses && val > 0 ? getColorClass(val) : "",
      totalClasses: 0,
      totalPresent: 0,
      hasHeldClasses: false,
      includesPractical: false,
    };
  }

  // No detail, no embedded class counts, and no component percentages -> truly no classes yet
  return {
    pct: "—",
    pctNum: null,
    isShort: false,
    colorClass: "",
    totalClasses: 0,
    totalPresent: 0,
    hasHeldClasses: false,
    includesPractical: false,
  };
}

function hasExplicitOverviewPercentage(r: Record<string, unknown>, isLab = isLabRow(r)): boolean {
  // Mirror the percentage sources used by the overview calculation below.
  return [
    r.Lpercentage,
    r.Tpercentage,
    r.Ppercentage,
    isLab ? null : r.LTpercantage ?? r.LTpercentage,
  ].some((value) => pct(value) !== null);
}

export function combinedAttendance(
  r: Record<string, unknown>,
  detail?: Record<string, Record<string, unknown>> | null,
  preferOverviewPercentage = false,
): CombinedAttResult {
  const isLab = isLabRow(r);
  const overallPair = overviewCounts(r);
  const [total, present] = overallPair;
  const overview: Components = {};
  const history: Components = {};
  const expected: Record<"L" | "T" | "P", boolean> = { L: false, T: false, P: false };
  const overviewPairs: Record<"L" | "T" | "P", [number | null, number | null]> = {
    L: [null, null], T: [null, null], P: [null, null],
  };
  let complete = Boolean(detail);
  let incompleteCounts = false;
  for (const type of ["L", "T", "P"] as const) {
    const pair = overviewCounts(r, type);
    overviewPairs[type] = pair;
    const [held, attended] = pair;
    const isExpected = features.getAttendanceComponentIds(r[`${type}subjectcomponentid`]).length > 0;
    expected[type] = isExpected;
    if (held != null && attended != null && attended <= held) {
      overview[type] = { total: held, present: attended };
    } else if (isExpected || held != null || attended != null) {
      incompleteCounts = true;
    }
    if (!detail) continue;
    const parsed = readComponent(detail[type], type, false);
    if (parsed) history[type] = { total: parsed.total, present: parsed.attended };
    else if (isExpected) complete = false;
  }

  // Never splice the numerator of a component into a different summary.
  const parts = combinedCounts(r, overview);
  const summary = total != null && present != null && present <= total
    ? { total, present, includesPractical: parts.includesPractical, ambiguous: false }
    : incompleteCounts ? null : parts;
  const logs = detail ? combinedCounts(r, history) : { total: 0, present: 0, includesPractical: false, ambiguous: false };
  const saved = preferOverviewPercentage && logs.total > 0;
  const useHistory = complete && logs.total > 0 && logs.total >= (summary?.total ?? 0);
  const counts = saved || useHistory ? logs : summary;
  // 8/10 lectures and 8/10 practicals both give 80%, as does 16/20.
  // Without a denominator, keep the log and percentage but withhold advice.
  if (counts?.ambiguous) {
    const value = total != null && present != null && total > 0 && present <= total
      ? present / total * 100 : pct(r.LTpercantage ?? r.LTpercentage);
    return {
      pct: value === null ? "—" : `${value.toFixed(1)}%`, pctNum: value,
      isShort: value !== null && value < 70, colorClass: getColorClass(value),
      totalClasses: 0, totalPresent: 0, hasHeldClasses: true, includesPractical: false,
    };
  }
  if (counts && counts.total > 0) {
    const val = (counts.present / counts.total) * 100;
    const result = {
      pct: `${val.toFixed(1)}%`, pctNum: val, isShort: val < 70, colorClass: getColorClass(val),
      totalClasses: counts.total, totalPresent: counts.present, hasHeldClasses: true,
      includesPractical: counts.includesPractical,
    };
    if (!saved) return result;
    const fresh = summary?.ambiguous
      ? combinedAttendance(r)
      : overviewFallbackAttendance(r, isLab, summary);
    const mismatch = historyMatchesOverviewParsed(r, expected, overviewPairs, history, overallPair, isLab) === false;
    if (fresh.pctNum === null && !hasExplicitOverviewPercentage(r, isLab) && total !== 0) {
      return { ...result, countsMismatch: mismatch };
    }
    return {
      ...result, pct: fresh.pct, pctNum: fresh.pctNum, isShort: fresh.isShort, colorClass: fresh.colorClass,
      countsMismatch: mismatch || fresh.pct !== result.pct || (fresh.hasHeldClasses && fresh.totalClasses !== result.totalClasses),
    };
  }

  return overviewFallbackAttendance(r, isLab, summary);
}
