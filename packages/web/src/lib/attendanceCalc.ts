// Pure calculation and parsing logic for attendance data.
// No React or browser APIs, so it can be tested directly in Node.
import { features } from "@juet/core";
import type { Semester } from "../types";

export interface AttRow {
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
}

export interface AttData {
  currentSem?: string | number;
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
  markedBy?: string;
  period?: string;
}

export interface CombinedAttResult {
  pct: string;
  pctNum: number | null;
  isShort: boolean;
  colorClass: AttColorClass;
  totalClasses: number;
  totalPresent: number;
  hasHeldClasses: boolean;
  scope?: "separate" | "uncertain";
  savedMismatch?: boolean;
  components: {
    L?: { total: number; present: number; pct?: string | number | null };
    T?: { total: number; present: number; pct?: string | number | null };
    P?: { total: number; present: number; pct?: string | number | null };
  };
}

export function cleanDateTime(dt?: string): string {
  if (!dt) return "—";
  return dt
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

// Current/Previous describe the reporting period, never an absence.
function presence(item: Record<string, unknown>): boolean | null {
  const value = String(item.present ?? item.attendance ?? item.status ?? item.attendancestatus ?? "").trim();
  if (/^(y|yes|present|p|1|true)$/i.test(value)) return true;
  if (/^(n|no|absent|a|ab|0|false)$/i.test(value)) return false;
  return null;
}

function isClassRecordList(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.every((item) => item !== null && typeof item === "object" && !Array.isArray(item) && presence(item) !== null);
}

export function isSubjectDetailComplete(
  row: Record<string, unknown>,
  detail?: Record<string, unknown> | null,
): boolean {
  if (!detail || typeof detail !== "object") return false;
  for (const type of ["L", "T", "P"] as const) {
    if (!features.getAttendanceComponentIds(row[`${type}subjectcomponentid`]).length) continue;
    const component = detail[type];
    if (!component || typeof component !== "object") return false;
    if (Array.isArray(component)) {
      if (!isClassRecordList(component)) return false;
      continue;
    }
    const record = component as Record<string, unknown>;
    const logs = record.student_attdsummarylist ?? record.attdsummarylist ??
      record.studentAttdsummarylist ?? record.summary ?? record.rows;
    if (Array.isArray(logs)) {
      if (!isClassRecordList(logs)) return false;
      continue;
    }
    // Some portal responses expose totals instead of individual class logs.
    const total = record.totalclass ?? record.totalclasses ?? record.Totalclass;
    const present = record.totalpresent ?? record.present ?? record.Totalpresent;
    if (logs != null || total == null || present == null || total === "" || present === "" ||
      !Number.isFinite(Number(total)) || !Number.isFinite(Number(present)) ||
      Number(total) < 0 || Number(present) < 0 || Number(present) > Number(total)) return false;
  }
  return true;
}

/**
 * `withClasses: false` returns the same counts with an empty `classes` list, skipping the per-class
 * date normalisation that totals-only callers (the subject list) never read.
 */
export function parseClassLogs(raw: unknown, type?: string, withClasses = true): {
  total: number;
  attended: number;
  absent: number;
  pct: string | null;
  classes: ClassRecord[];
} | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const list = (
    Array.isArray(raw)
      ? raw
      : (obj.student_attdsummarylist ??
        obj.attdsummarylist ??
        obj.studentAttdsummarylist ??
        obj.summary ??
        obj.rows ??
        [])
  ) as Record<string, unknown>[];

  // Old caches may predate validation; never let malformed list entries crash
  // the history sheet while a replacement read is pending.
  if (!Array.isArray(list)) return null;

  if (list.length === 0) {
    const total = Number(obj.totalclass ?? obj.totalclasses ?? obj.Totalclass);
    const present = Number(obj.totalpresent ?? obj.present ?? obj.Totalpresent);
    if (Number.isInteger(total) && total > 0 && Number.isInteger(present) && present >= 0 && present <= total) {
      const p = present;
      const a = Math.max(0, total - p);
      return { total, attended: p, absent: a, pct: ((p / total) * 100).toFixed(1), classes: [] };
    }
    return null;
  }

  const total = list.length;
  const classes: ClassRecord[] = [];
  let attended = 0;

  for (const item of list) {
    if (!item || typeof item !== "object") return null;
    const isAttended = presence(item);
    if (isAttended === null) return null;
    if (isAttended) attended++;

    if (withClasses) {
      classes.push({
        datetime: cleanDateTime(String(item.datetime ?? item.date ?? "")),
        isAttended,
        type,
        markedBy: typeof item.attendanceby === "string" ? item.attendanceby.trim() : undefined,
        period: typeof item.attendancestatus === "string" && /^previous$/i.test(item.attendancestatus) ? "Previous" : undefined,
      });
    }
  }

  const absent = total - attended;
  const percentage = total > 0 ? ((attended / total) * 100).toFixed(1) : null;
  return { total, attended, absent, pct: percentage, classes };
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
  const count = (...keys: string[]) => {
    for (const key of keys) {
      const value = row[key];
      if (value == null || typeof value === "boolean" || String(value).trim() === "") continue;
      const n = Number(value);
      if (Number.isInteger(n) && n >= 0) return n;
    }
    return null;
  };
  return type ? [
    count(`${type}totalclass`, `${type}Totalclass`, `${type.toLowerCase()}totalclass`),
    count(`${type}totalpresent`, `${type}Totalpresent`, `${type.toLowerCase()}totalpresent`),
  ] : [
    count("totalclass", "totalclasses", "Totalclass"),
    count("totalpresent", "totalpresents", "Totalpresent"),
  ];
}

// A mixed row may describe L+T or L+T+P. Use an exact pair first,
// then the reported precision. Equal percentages do not identify a denominator.
function countedClasses(row: Record<string, unknown>, { L, T, P }: CombinedAttResult["components"]) {
  const lt = (L?.total ?? 0) + (T?.total ?? 0);
  const attended = (L?.present ?? 0) + (T?.present ?? 0);
  const total = lt + (P?.total ?? 0);
  const present = attended + (P?.present ?? 0);
  if (!lt || !P?.total) return { total, present };
  const [classes, visits] = overviewCounts(row);
  const raw = row.LTpercantage ?? row.LTpercentage;
  const matches = (n: number, p: number) => {
    if (classes !== null && n !== classes || visits !== null && p !== visits) return false;
    if (classes !== null && visits !== null) return true;
    return pct(raw) === null || Number((p * 100 / n).toFixed(percentagePrecision(raw))) === pct(raw);
  };
  const separate = matches(lt, attended);
  const together = matches(total, present);
  if (separate === together) return { total, present, scope: "uncertain" as const, conflict: !together };
  return separate ? { total: lt, present: attended, scope: "separate" as const } : { total, present };
}

/** True/false means agreement/disagreement; null means the overview cannot verify the history. */
export function subjectDetailMatchesOverview(
  row: Record<string, unknown>,
  detail?: Record<string, unknown> | null,
): boolean | null {
  if (!isSubjectDetailComplete(row, detail)) return false;
  const compare = (total: number, present: number, expectedTotal: number | null, expectedPresent: number | null, rawPercentage: unknown): boolean | null => {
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
        const decimals = percentagePrecision(rawPercentage);
        if (Number(((present / total) * 100).toFixed(decimals)) !== percentage) return false;
        known = true;
      }
    }
    return known ? true : null;
  };
  let known = false;
  const components: CombinedAttResult["components"] = {};
  let exactComponents = true;
  for (const type of ["L", "T", "P"] as const) {
    if (!features.getAttendanceComponentIds(row[`${type}subjectcomponentid`]).length) continue;
    const parsed = parseClassLogs(detail![type], type, false);
    const [expectedTotal, expectedPresent] = overviewCounts(row, type);
    const result = compare(parsed?.total ?? 0, parsed?.attended ?? 0, expectedTotal, expectedPresent, row[`${type}percentage`]);
    if (result === false) return false;
    known ||= result === true;
    components[type] = { total: parsed?.total ?? 0, present: parsed?.attended ?? 0 };
    exactComponents &&= expectedTotal !== null && expectedPresent !== null;
  }
  if (Object.keys(components).length) {
    const { total, present, conflict } = countedClasses(row, components);
    if (conflict) return false;
    const percentage = exactComponents ? undefined : isLabRow(row) ? row.Ppercentage : row.LTpercantage ?? row.LTpercentage;
    const result = compare(total, present, ...overviewCounts(row), percentage);
    if (result === false) return false;
    known ||= result === true;
  }
  return known ? true : null;
}

function hasExplicitOverviewPercentage(r: Record<string, unknown>): boolean {
  // Mirror the percentage sources used by the overview calculation below.
  return [
    r.Lpercentage,
    r.Tpercentage,
    r.Ppercentage,
    isLabRow(r) ? null : r.LTpercantage ?? r.LTpercentage,
  ].some((value) => pct(value) !== null);
}

export function combinedAttendance(
  r: Record<string, unknown>,
  detail?: Record<string, Record<string, unknown>> | null,
  preferOverviewPercentage = false,
): CombinedAttResult {
  if (detail && preferOverviewPercentage) {
    const saved = combinedAttendance({}, detail);
    const overview = combinedAttendance(r);
    // A missing percentage may fall back to saved counts. An explicit fresh
    // 0% is rendered as "—" and must not resurrect the saved percentage.
    return overview.pctNum === null && !hasExplicitOverviewPercentage(r) ? saved : {
      ...saved, pct: overview.pct, pctNum: overview.pctNum,
      savedMismatch: saved.pct !== overview.pct || (!!overview.totalClasses && saved.totalClasses !== overview.totalClasses),
      isShort: overview.isShort, colorClass: overview.colorClass,
    };
  }
  const isLab = isLabRow(r);
  const types = ["L", "T", "P"] as const;
  const overview: CombinedAttResult["components"] = {};
  const history: CombinedAttResult["components"] = {};
  const complete = isSubjectDetailComplete(r, detail);
  for (const type of types) {
    const [total, present] = overviewCounts(r, type);
    const percentage = r[`${type}percentage`] as string | number | null;
    if (total || percentage != null) {
      overview[type] = { total: total ?? 0, present: present ?? 0, pct: percentage };
    }
    const stats = complete && parseClassLogs(detail?.[type], type, false);
    if (stats) history[type] = { total: stats.total, present: stats.attended, pct: stats.pct };
  }
  const [topTotal, topPresent] = overviewCounts(r);
  const row = countedClasses(r, overview);
  const logs = countedClasses(r, history);
  const useLogs = logs.total > 0 && logs.total >= Math.max(topTotal ?? 0, row.total);
  const components = useLogs ? history : overview;
  const counts = useLogs ? logs : row;
  const useTop = !useLogs && topTotal !== null && topPresent !== null && topTotal >= counts.total;
  const totalClasses = useTop ? topTotal : counts.total;
  const totalPresent = useTop ? topPresent : counts.present;

  if (totalClasses > 0 && totalPresent <= totalClasses) {
    const val = (counts.scope === "uncertain" ? pct(r.LTpercantage ?? r.LTpercentage) : null)
      ?? (totalPresent / totalClasses) * 100;
    return {
      pct: `${val.toFixed(1)}%`,
      pctNum: val,
      isShort: val < 70.0,
      colorClass: getColorClass(val),
      totalClasses,
      totalPresent,
      hasHeldClasses: true,
      components,
      scope: counts.scope,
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
    const isZeroWithoutClasses = val === 0 && totalClasses === 0;
    return {
      pct: isZeroWithoutClasses ? "—" : (isExact ? `${val.toFixed(1)}%` : `~${val.toFixed(1)}%`),
      pctNum: isZeroWithoutClasses ? null : val,
      isShort: !isZeroWithoutClasses && val < 70.0,
      colorClass: !isZeroWithoutClasses && val > 0 ? getColorClass(val) : "",
      totalClasses: 0,
      totalPresent: 0,
      hasHeldClasses: false,
      components,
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
    components,
  };
}
