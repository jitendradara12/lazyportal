import type { CalendarEvent } from "./calendar.ts";
import { dateFormatter } from "./dateFormat.ts";

export type AcademicCategory = "exam" | "holiday" | "break" | "deadline" | "academic";
export interface AcademicEvent {
  id: string;
  title: string;
  category: AcademicCategory;
  startDate?: string;
  /** Inclusive in JSON; converted to an exclusive date only during export. */
  endDate?: string;
  dateRule?: "before" | "from" | "relative" | "tba";
  timing?: string;
  status?: "tentative";
  audience?: string;
  notes?: string;
  aliases?: string[];
  /** Set by `academicYears`: the semester file this event was published in. */
  semester?: AcademicSemester;
}
export interface AcademicSemester { id: string; term: string; startsOn: string }
export interface AcademicCalendar {
  id: string;
  academicYear: string;
  term: string;
  startsOn: string;
  events: AcademicEvent[];
}

export interface AcademicYear { academicYear: string; startsOn: string; semesters: AcademicSemester[]; events: AcademicEvent[] }

/** One continuous timeline per academic year. Event IDs repeat across semester files, so `semester` tells them apart. */
export function academicYears(calendars: AcademicCalendar[]): AcademicYear[] {
  const years = new Map<string, AcademicYear>();
  for (const { id, term, startsOn, academicYear, events } of [...calendars].sort((a, b) => a.startsOn.localeCompare(b.startsOn))) {
    const semester = { id, term, startsOn };
    const year = years.get(academicYear) ?? { academicYear, startsOn, semesters: [], events: [] };
    year.semesters.push(semester);
    year.events.push(...events.map((event) => ({ ...event, semester })));
    years.set(academicYear, year);
  }
  return [...years.values()];
}

export const academicEventKey = (event: AcademicEvent) => `${event.semester?.id ?? ""}:${event.id}`;

const searchTextCache = new WeakMap<AcademicEvent, string>();
const boundsCache = new WeakMap<AcademicEvent, { start: number; end: number | null } | null>();
const labelYearCache = new WeakMap<AcademicEvent, string>();
const labelNoYearCache = new WeakMap<AcademicEvent, string>();

const normalizeSearch = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

export function matchesAcademicSearch(event: AcademicEvent, query: string): boolean {
  const normalizedQuery = normalizeSearch(query);
  if (!normalizedQuery) return true;
  let text = searchTextCache.get(event);
  if (text === undefined) {
    text = normalizeSearch(
      [event.title, academicCategories[event.category], academicDateLabel(event), event.audience, event.notes, ...(event.aliases ?? [])]
        .filter(Boolean)
        .join(" "),
    );
    searchTextCache.set(event, text);
  }
  return text.includes(normalizedQuery);
}

export type AcademicTone = "exam" | "deadline" | "break" | "academic";
export interface AcademicDay { tone: AcademicTone; events: AcademicEvent[] }

/** Dated events by day for the month grid. Holidays share the break tone; the strongest tone wins a shared day. */
export function academicDays(events: AcademicEvent[]): Map<string, AcademicDay> {
  const order: AcademicTone[] = ["exam", "deadline", "break", "academic"];
  const days = new Map<string, AcademicDay>();
  for (const event of events) {
    if (!event.startDate) continue;
    const tone = event.category === "holiday" ? "break" : event.category;
    const end = event.dateRule ? event.startDate : event.endDate ?? event.startDate;
    for (let date = event.startDate; date <= end; date = nextDate(date)) {
      const day = days.get(date);
      if (!day) days.set(date, { tone, events: [event] });
      else {
        day.events.push(event);
        if (order.indexOf(tone) < order.indexOf(day.tone)) day.tone = tone;
      }
    }
  }
  return days;
}

export function academicSchedule(events: AcademicEvent[], groupHolidays = true, descending = false) {
  const sorted = [...events].sort((a, b) => (descending ? -1 : 1) * a.startDate!.localeCompare(b.startDate!) || a.title.localeCompare(b.title));
  const breaks = sorted.filter((event) => event.category === "break" && !event.dateRule && !event.status);
  const holidays = new Map<AcademicEvent, AcademicEvent[]>();
  const nested = new Set<AcademicEvent>();
  if (groupHolidays) for (const holiday of sorted.filter((event) => event.category === "holiday" && !event.dateRule && !event.status)) {
    const parent = breaks.find((event) => event.startDate! <= holiday.startDate! && (event.endDate ?? event.startDate)! >= (holiday.endDate ?? holiday.startDate)!
      && (event.audience === holiday.audience || (!event.audience && holiday.audience === "Students")));
    if (parent) {
      holidays.set(parent, [...(holidays.get(parent) ?? []), holiday]);
      nested.add(holiday);
    }
  }
  const months = new Map<string, { event: AcademicEvent; holidays: AcademicEvent[] }[]>();
  for (const event of sorted.filter((entry) => !nested.has(entry))) {
    const month = event.startDate!.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push({ event, holidays: holidays.get(event) ?? [] });
  }
  return [...months].map(([month, entries]) => ({ month, entries }));
}

export const academicCategories: Record<AcademicCategory, string> = {
  exam: "Exams", holiday: "Holiday", break: "Break", deadline: "Deadline", academic: "Academic",
};
export const portalDate = (now: number) => new Date(now + 330 * 60_000).toISOString().slice(0, 10);
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const isLeapYear = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysInMonth = (y: number, m: number) => (m === 2 && isLeapYear(y) ? 29 : MONTH_DAYS[m - 1]);
const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));

export const nextDate = (date: string) => {
  let y = Number(date.slice(0, 4));
  let m = Number(date.slice(5, 7));
  let d = Number(date.slice(8, 10)) + 1;
  if (d > daysInMonth(y, m)) {
    d = 1;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return `${y}-${pad2(m)}-${pad2(d)}`;
};

export const prevDate = (date: string) => {
  let y = Number(date.slice(0, 4));
  let m = Number(date.slice(5, 7));
  let d = Number(date.slice(8, 10)) - 1;
  if (d < 1) {
    m -= 1;
    if (m < 1) {
      m = 12;
      y -= 1;
    }
    d = daysInMonth(y, m);
  }
  return `${y}-${pad2(m)}-${pad2(d)}`;
};

export function currentAcademicCalendar(calendars: AcademicCalendar[], now: number): AcademicCalendar {
  const sorted = [...calendars].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  return sorted.filter((calendar) => calendar.startsOn <= portalDate(now)).at(-1) ?? sorted[0];
}

export function academicBounds(event: AcademicEvent): { start: number; end: number | null } | null {
  if (boundsCache.has(event)) return boundsCache.get(event)!;
  if (!event.startDate) {
    boundsCache.set(event, null);
    return null;
  }
  const start = Date.parse(`${event.startDate}T00:00:00+05:30`);
  const bounds = { start, end: event.dateRule === "from" ? null : event.dateRule === "before" ? start : Date.parse(`${nextDate(event.endDate ?? event.startDate)}T00:00:00+05:30`) };
  boundsCache.set(event, bounds);
  return bounds;
}

export function groupAcademicEvents(events: AcademicEvent[], now: number) {
  const dated: { event: AcademicEvent; start: number; end: number | null; startDate: string }[] = [];
  const guidance: AcademicEvent[] = [];
  for (const event of events) {
    const bounds = academicBounds(event);
    if (!bounds) guidance.push(event);
    else if (bounds.end === null && bounds.start <= now) guidance.push(event);
    else dated.push({ event, start: bounds.start, end: bounds.end, startDate: event.startDate! });
  }
  dated.sort((a, b) => a.startDate < b.startDate ? -1 : a.startDate > b.startDate ? 1 : a.event.title.localeCompare(b.event.title));
  const past: AcademicEvent[] = [];
  const upcoming: AcademicEvent[] = [];
  for (const item of dated) {
    if (item.end !== null && item.end <= now) past.push(item.event);
    else upcoming.push(item.event);
  }
  return { past, upcoming, guidance };
}

export function academicCalendarEvent(calendar: { academicYear: string } & Partial<AcademicSemester>, event: AcademicEvent): CalendarEvent | null {
  if (!event.startDate || event.dateRule || event.status === "tentative") return null;
  const source = event.semester ?? calendar;
  return {
    id: `academic:${source.id}:${event.id}`,
    title: event.title,
    allDay: true,
    startDate: event.startDate,
    endDate: nextDate(event.endDate ?? event.startDate),
    description: ["JUET academic calendar", `${calendar.academicYear} · ${source.term} semester`, event.audience, event.notes].filter(Boolean).join("\n"),
  };
}

const dateWithYear = dateFormatter("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const dateWithoutYear = dateFormatter("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const displayDate = (date: string, includeYear: boolean) => (includeYear ? dateWithYear : dateWithoutYear)(new Date(`${date}T00:00:00Z`));
export function academicDateLabel(event: AcademicEvent, includeYear = true): string {
  const cache = includeYear ? labelYearCache : labelNoYearCache;
  const cached = cache.get(event);
  if (cached !== undefined) return cached;
  let label: string;
  if (!event.startDate) label = event.timing ?? "To be announced";
  else {
    const date = displayDate(event.startDate, includeYear);
    if (event.dateRule === "before") label = `Before ${date}`;
    else if (event.dateRule === "from") label = `From ${date} onwards`;
    else label = event.endDate && event.endDate !== event.startDate ? `${date} – ${displayDate(event.endDate, includeYear)}` : date;
  }
  cache.set(event, label);
  return label;
}
