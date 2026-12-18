// Pure helpers for the CGPA view. JUET's SGPA/grade-card payloads vary in key
// names between endpoints, so every read goes through a small alias list.

type Row = Record<string, unknown>;

function pick(row: Row | null | undefined, keys: string[]): unknown {
  if (!row) return undefined;
  for (const key of keys) {
    const value = row[key];
    if (value != null && String(value).trim() !== "") return value;
  }
  return undefined;
}

export function toNumber(value: unknown): number | null {
  if ((typeof value !== "number" && typeof value !== "string") || String(value).trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export interface Term {
  sty: number;
  sgpa: number | null;
  cgpa: number | null;
  credits: number | null;
  points?: number | null;
  forecasted?: boolean;
  coursePlan?: { grades: CourseGrade[]; sum: ReturnType<typeof totals> };
  raw: Row;
}

export interface CourseGrade {
  code: string;
  name: string;
  grade: string;
  credits: number | null;
  /** Grade point on the 10-point scale (O = 10, A+ = 9, …). */
  gradePoint: number | null;
  /** Points secured = grade point × credits (JUET's "SGPA points"). */
  points: number | null;
  /** Points available = 10 × credits. */
  maxPoints: number | null;
  minor: boolean;
  fail: boolean;
}

const STY_KEYS = ["stynumber", "semester", "stynumberdesc"];
const TERM_CREDIT_KEYS = ["totalcoursecredit", "earnedcredit", "totalearnedcredit", "registeredcredit"];

// Older responses sometimes put the GPA itself in the points field.
function gpa(value: unknown): number | null {
  const n = toNumber(value);
  return n != null && n >= 0 && n <= 10 ? n : null;
}

function computeTermPoints(sgpa: number | null, credits: number | null): number | null {
  if (sgpa == null || credits == null) return null;
  return Math.round(sgpa * credits * 2) / 2;
}

/** Normalise semester rows into ordered terms, keeping only rows with a semester number. */
export function toTerms(rows: Row[] | null | undefined): Term[] {
  return (rows ?? [])
    .map((raw) => {
      const published = gpa(raw?.sgpa);
      const sgpa = published ?? gpa(raw?.sgpapoints);
      const cgpa = gpa(raw?.cgpa) ?? gpa(raw?.cgpapoints);
      const credits = toNumber(pick(raw, TERM_CREDIT_KEYS));
      const legacyPoints = toNumber(raw?.sgpapoints);
      const points = toNumber(raw?.totalpointsecuredsgpa) ??
        (published != null ? legacyPoints : null) ??
        toNumber(pick(raw, ["pointssecured", "points"])) ??
        (legacyPoints != null && legacyPoints > 10 ? legacyPoints : computeTermPoints(sgpa, credits));
      return {
        sty: toNumber(pick(raw, STY_KEYS)) ?? NaN,
        sgpa: sgpa ?? (points != null && credits != null && credits > 0 ? gpa(points / credits) : null),
        cgpa,
        credits,
        points,
        raw,
      };
    })
    .filter((t) => Number.isFinite(t.sty) && t.sty > 0)
    .sort((a, b) => a.sty - b.sty);
}

// A numbered placeholder alone is not a published result.
export function publishedTerms(rows: Row[] | null | undefined) {
  return toTerms(rows).filter(term => term.sgpa != null || term.cgpa != null);
}

const CODE_KEYS = ["subjectcode", "subjectno"];
const NAME_KEYS = ["subjectdesc", "subjectname", "subject"];
const GRADE_KEYS = ["grade", "gradeawarded", "gradecode"];
const CREDIT_KEYS = ["course_credits", "coursecreditpoint", "coursecredit", "coursecreditpoints", "credits", "credit"];
const GP_KEYS = ["gradepoint", "gradepoints"];
const POINT_KEYS = ["sgpapoint", "sgpapoints", "pointssecured", "points"];

/** Normalise grade-card / semester-detail subject rows. */
export function toCourses(rows: Row[] | null | undefined): CourseGrade[] {
  return (rows ?? [])
    .filter((r) => r && typeof r === "object")
    .map((r) => {
      const grade = String(pick(r, GRADE_KEYS) ?? "—").trim();
      const failFlag = String(pick(r, ["fail", "failflag", "isfail"]) ?? "").toUpperCase();
      const fail = failFlag === "Y" || /^(F|FAIL|FAILED)$/i.test(String(r.passfail ?? "").trim()) || isFail(grade);
      const earned = toNumber(pick(r, ["earned_credit", "earnedcredit"]));
      // A failed paper with no earned credit is not necessarily a zero-credit course.
      const credits = toNumber(pick(r, CREDIT_KEYS)) ?? (fail && earned === 0 ? null : earned);
      const gradePoint = toNumber(pick(r, GP_KEYS));
      const points = toNumber(pick(r, POINT_KEYS)) ?? (gradePoint != null && credits != null ? gradePoint * credits : null);
      return {
        code: String(pick(r, CODE_KEYS) ?? ""),
        name: String(pick(r, NAME_KEYS) ?? ""),
        grade,
        credits,
        gradePoint,
        points,
        maxPoints: credits != null ? credits * 10 : null,
        minor: String(r.minorsubject ?? "").toUpperCase() === "Y",
        fail,
      };
    })
    .filter((c) => c.code || c.name);
}

/** Subject rows from a getSgpaDetail response, whichever list key it uses. */
export function detailRows(response: unknown): Row[] {
  if (!response || typeof response !== "object") return [];
  const r = response as Row;
  for (const key of ["semesterList", "subjectlist", "subjectList", "gradecard", "detail"]) {
    if (Array.isArray(r[key])) return r[key] as Row[];
  }
  return [];
}

export const isFail = (grade: string) => /^(F|E|I|AB|X)$/i.test(grade.trim());

/** Tight Y-range for the chart so small GPA movements stay legible. */
export function gpaRange(terms: Term[]): { min: number; max: number } {
  const values = terms.flatMap((t) => [t.sgpa, t.cgpa]).filter((v): v is number => v != null);
  if (values.length === 0) return { min: 0, max: 10 };
  const min = Math.max(0, Math.floor(Math.min(...values)) - 1);
  return { min, max: 10 };
}

const gpaFormat = new Intl.NumberFormat("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function formatGpa(value: number | null) {
  return value == null ? "—" : gpaFormat.format(value);
}

export function formatCredits(value: number | null) {
  return value == null ? "—" : Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
}

/** Courses that count toward SGPA (audit/pass-only subjects carry no credit). */
export function totals(courses: CourseGrade[]) {
  const graded = courses.filter((c) => (c.credits ?? 0) > 0 && c.points != null);
  const points = graded.reduce((sum, c) => sum + (c.points ?? 0), 0);
  const max = graded.reduce((sum, c) => sum + (c.maxPoints ?? 0), 0);
  const credits = graded.reduce((sum, c) => sum + (c.credits ?? 0), 0);
  return { points, max, credits, sgpa: credits > 0 ? points / credits : null, count: graded.length };
}

const UPPER_TOKENS = new Set([
  "2D", "3D", "4D",
  "DBMS", "RDBMS", "UI", "UX", "AI", "ML", "DL", "NLP", "OS", "COA", "CN",
  "OOP", "OOPS", "DSA", "DAA", "VLSI", "CMOS", "FPGA", "DSP", "PCB",
  "CAD", "CAM", "CNC", "SQL", "PHP", "HTML", "CSS", "XML", "API",
  "TCP", "IP", "HTTP", "AWS", "IT", "ICT", "CS", "CSE", "ECE", "ME", "CE",
  "IPR", "HRM", "ERP",
  "I", "II", "III", "IV", "V", "VI",
]);

const MIXED_TOKENS = new Map<string, string>([
  ["iot", "IoT"],
  ["nosql", "NoSQL"],
]);

const MINOR_WORDS = new Set(["of", "and", "for", "in", "to", "on", "with", "by"]);

function formatSubToken(token: string, forceCap: boolean): string {
  const match = token.match(/^([(\[{"']*)(.*?)([)\]}.,;:?!"']*)$/);
  if (!match) return token;
  const [, lead, core, trail] = match;
  if (!core) return token;

  const upper = core.toUpperCase();
  if (UPPER_TOKENS.has(upper)) return `${lead}${upper}${trail}`;

  const lower = core.toLowerCase();
  const mixed = MIXED_TOKENS.get(lower);
  if (mixed) return `${lead}${mixed}${trail}`;

  if (!forceCap && MINOR_WORDS.has(lower)) return `${lead}${lower}${trail}`;

  return `${lead}${lower.replace(/^[a-z]/, (c) => c.toUpperCase())}${trail}`;
}

/** Smart academic title-caser preserving acronyms, technical tokens, Roman numerals, and minor words. */
export function formatSubjectName(raw: string): string {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(\S)\s+-(?=\S)/g, "$1-")
    .replace(/(\S)-\s+(?=\S)/g, "$1-");
  if (!cleaned) return "";

  const words = cleaned.split(" ");
  let capitalizeNext = true;

  return words
    .map((word) => {
      const parts = word.split(/([/:-])/);
      let cap = capitalizeNext;
      const formatted = parts
        .map((part) => {
          if (!part) return "";
          if (part === "-" || part === ":" || part === "–" || part === "—") {
            cap = true;
            return part;
          }
          if (part === "/") return part;
          const out = formatSubToken(part, cap);
          cap = false;
          return out;
        })
        .join("");
      capitalizeNext = cap;
      return formatted;
    })
    .join(" ");
}

export interface CumulativeStats {
  completedTerms: number;
  credits: number;
  points: number;
  maxPoints: number;
  cgpa: number | null;
  defaultTermCredits: number;
}

export function resolveTermPoints(term: Term): number | null {
  if (term.points !== undefined) return term.points;
  return computeTermPoints(term.sgpa, term.credits);
}

/** Aggregate cumulative credits, grade points, max points, and CGPA across terms (optionally up to `upToSty`). */
export function cumulativeStats(terms: Term[], upToSty?: number): CumulativeStats {
  const slice = (upToSty == null ? terms : terms.filter((t) => t.sty <= upToSty))
    .slice()
    .sort((a, b) => a.sty - b.sty);

  let credits = 0;
  let points = 0;
  let creditSumForAvg = 0;
  let creditTermCount = 0;

  for (const term of slice) {
    const termCredits = term.credits ?? 0;
    if (termCredits > 0) {
      creditSumForAvg += termCredits;
      creditTermCount += 1;
      const pts = resolveTermPoints(term);
      if (pts != null) {
        credits += termCredits;
        points += pts;
      }
    }
  }

  let fallbackCgpa: number | null = null;
  for (let i = slice.length - 1; i >= 0; i--) {
    if (slice[i].cgpa != null) {
      fallbackCgpa = slice[i].cgpa;
      break;
    }
  }

  const maxPoints = credits * 10;
  const cgpa = credits > 0 ? points / credits : fallbackCgpa;
  const defaultTermCredits =
    creditTermCount > 0 ? Math.round((creditSumForAvg / creditTermCount) * 2) / 2 : 21;

  return {
    completedTerms: slice.filter((t) => !t.forecasted).length,
    credits,
    points,
    maxPoints,
    cgpa,
    defaultTermCredits,
  };
}

/** Smooth curve through points (Catmull-Rom as cubic Beziers) in a 0-100 box. */
export function smoothPath(points: [number, number][]): string {
  if (points.length < 2) return "";
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i - 1] ?? points[i];
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const [x3, y3] = points[i + 2] ?? points[i + 1];
    const t = 6;
    d += ` C${x1 + (x2 - x0) / t},${y1 + (y2 - y0) / t} ${x2 - (x3 - x1) / t},${y2 - (y3 - y1) / t} ${x2},${y2}`;
  }
  return d;
}
