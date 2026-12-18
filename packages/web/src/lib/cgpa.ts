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
  points: number | null;
  cumulative: { points: number; credits: number } | null;
  courses?: CourseGrade[];
  sum?: ReturnType<typeof totals>;
  forecasted?: boolean;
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

const CODE_KEYS = ["subjectcode", "subjectno"];
const NAME_KEYS = ["subjectdesc", "subjectname", "subject"];
const GRADE_KEYS = ["grade", "gradeawarded", "gradecode"];
const CREDIT_KEYS = ["course_credits", "coursecreditpoint", "coursecredit", "coursecreditpoints", "credits", "credit"];
const GP_KEYS = ["gradepoint", "gradepoints"];

/** Normalise grade-card subject rows. */
export function toCourses(rows: Row[] | null | undefined): CourseGrade[] {
  return (rows ?? [])
    .filter((r) => r && typeof r === "object")
    .map((r) => {
      const grade = String(pick(r, GRADE_KEYS) ?? "—").trim();
      const failFlag = String(pick(r, ["fail", "failflag", "isfail"]) ?? "").toUpperCase();
      const fail = failFlag === "Y" || /^(F|FAIL|FAILED)$/i.test(String(r.passfail ?? "").trim()) || isFail(grade);
      const earned = toNumber(pick(r, ["earned_credit", "earnedcredit"]));
      // A failed paper with no earned credit is not necessarily a zero-credit course.
      const credit = pick(r, CREDIT_KEYS);
      const weight = credit == null ? (fail && earned === 0 ? null : earned) : toNumber(credit);
      const credits = weight != null && weight >= 0 ? weight : null;
      const gp = toNumber(pick(r, GP_KEYS));
      const gradePoint = gp != null && gp >= 0 && gp <= 10 ? gp : null;
      const points = gradePoint != null && credits != null ? gradePoint * credits : null;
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
  return value == null ? "—" : String(Math.round(value * 100) / 100);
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

export interface GradeCard {
  registrationid: string | number;
  registrationcode?: string;
  registrationdesc?: string;
  stynumber?: number | string;
  rows: Row[] | null;
}

// Every plotted point, including forecasts, extends the same unrounded totals.
// Once a card is missing we can still show later SGPAs, but not a partial CGPA.
export function appendTerm(terms: Term[], term: Omit<Term, "cgpa" | "cumulative">) {
  const previous = terms.at(-1);
  const prior = previous ? previous.cumulative : { points: 0, credits: 0 };
  const cumulative = prior && term.points != null && term.credits != null
    ? { points: prior.points + term.points, credits: prior.credits + term.credits }
    : null;
  const cgpa = cumulative?.credits ? cumulative.points / cumulative.credits : null;
  terms.push({ ...term, cumulative, cgpa });
}

function period(card: GradeCard) {
  const code = String(card.registrationcode ?? "").trim() || String(card.registrationdesc ?? "").trim();
  const match = code.match(/^(\d{4})(ODD|EVE|EVEN)(?:SEM)?$/i);
  return match ? Number(match[1]) * 2 + Number(match[2].toUpperCase() === "ODD") : null;
}

function courseKey(course: CourseGrade) {
  return (course.code || course.name).trim().toUpperCase();
}

// Registrations can overlap. Count a subject once per semester and never
// choose between conflicting grades based on the order JUET returned them.
function semesterGrades(cards: GradeCard[]) {
  const bySubject = new Map<string, CourseGrade>();
  let complete = true;
  for (const { rows } of cards) {
    const courses = toCourses(rows);
    if (courses.length !== rows?.length) complete = false;
    for (const course of courses) {
      const key = courseKey(course);
      const prior = bySubject.get(key);
      if (!prior) {
        bySubject.set(key, course);
      } else if (prior.credits !== course.credits || prior.gradePoint !== course.gradePoint ||
                 prior.grade !== course.grade) {
        complete = false;
        bySubject.set(key, { ...prior, grade: "—", points: null, gradePoint: null,
          credits: null, maxPoints: null, fail: false });
      }
      if (course.credits !== 0 && course.points == null) complete = false;
    }
  }
  const courses = [...bySubject.values()];
  return { courses, sum: complete ? totals(courses) : undefined };
}

interface SemesterCards {
  cards: GradeCard[];
  sty: number | null;
  period: number | null;
}

function sameSemester(a: SemesterCards, b: SemesterCards) {
  if (a.sty != null && b.sty != null) return a.sty === b.sty;
  if (a.period != null && b.period != null) return a.period === b.period;
  return a.cards.some(left => left.registrationid != null &&
    b.cards.some(right => String(left.registrationid) === String(right.registrationid)));
}

function groupCards(cards: GradeCard[]) {
  const groups: SemesterCards[] = [];
  for (const card of cards) {
    const number = toNumber(card.stynumber);
    const sty = number != null && Number.isInteger(number) && number > 0 ? number : null;
    const group = { cards: [card], sty, period: period(card) };
    const existing = groups.find(t => sameSemester(t, group));
    if (existing) {
      existing.cards.push(card);
      existing.sty ??= group.sty;
      existing.period ??= group.period;
    } else {
      groups.push(group);
    }
  }
  return groups;
}

// Earlier registrations can appear later. Match by semester identity, not
// chart position, and accept reordered or corrected grades for the same subjects.
export function losesGrades(saved: GradeCard[], next: GradeCard[]) {
  const incoming = groupCards(next);
  return groupCards(saved).some(group => {
    const before = semesterGrades(group.cards);
    if (!before.courses.length) return false;
    const match = incoming.find(t => sameSemester(t, group));
    if (!match) return true;
    const updated = semesterGrades(match.cards);
    if (before.sum?.count && !updated.sum?.count) return true;
    const subjects = new Set(updated.courses.map(courseKey));
    return before.courses.some(course => !subjects.has(courseKey(course)));
  });
}

export function toTerms(cards: GradeCard[] = []): Term[] {
  // Prefer semester numbers, then academic periods, then JUET's newest-first order.
  const ordered = groupCards(cards);
  const numbered = ordered.every(t => t.sty != null);
  const dated = ordered.every(t => t.period != null);
  if (numbered) ordered.sort((a, b) => a.sty! - b.sty!);
  else if (dated) ordered.sort((a, b) => a.period! - b.period!);
  else ordered.reverse();

  // Empty registrations after the last published result stay forecast slots.
  while (ordered.length && !ordered.at(-1)?.cards.some(card => card.rows?.length)) ordered.pop();
  const terms: Term[] = [];
  for (const { cards, sty, period } of ordered) {
    const slot = numbered ? sty! : dated ? period! - ordered[0].period! + 1 : terms.length + 1;
    // Bound placeholders if a malformed semester number looks like a year.
    while (slot <= 32 && terms.length + 1 < slot) {
      appendTerm(terms, { sty: terms.length + 1, sgpa: null, points: null, credits: null });
    }
    const { courses, sum } = semesterGrades(cards);
    appendTerm(terms, {
      sty: terms.length + 1, courses, sum,
      sgpa: sum?.sgpa ?? null,
      points: sum?.count ? sum.points : null,
      credits: sum?.count ? sum.credits : null,
    });
  }
  return terms;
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
