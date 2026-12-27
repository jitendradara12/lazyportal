import { computeBunkMargin, subjectName, type AttRow, type CombinedAttResult } from "./attendanceCalc.ts";

export interface WidgetAttendance {
  version: 1;
  title: string;
  badge: string;
  rows: { name: string; pct: string; meta: string }[];
}

type Subject = { row: AttRow; attendance: CombinedAttResult };

export function widgetAttendance(subjects: Iterable<Subject>, target: number, discreet: boolean): WidgetAttendance {
  const message = (badge: string, meta: string): WidgetAttendance => ({
    version: 1, title: "Attendance", badge, rows: [{ name: "Open JUET Portal", pct: "", meta }],
  });
  if (discreet) return message("Discreet", "View attendance in the app");
  const entries: { pctNum: number; display: WidgetAttendance["rows"][number] }[] = [];
  let short = 0;
  let uncertain = false;
  for (const { row, attendance } of subjects) {
    const { pctNum, pct, totalPresent, totalClasses, countsMismatch } = attendance;
    if (pctNum === null || !Number.isFinite(pctNum) || pctNum < 0 || pctNum > 100) continue;
    const name = subjectName(row.subjectcode).name.replace(/[\x00-\x1f\x7f-\x9f]/g, "")
      .replace(/\s+/g, " ").trim().slice(0, 120) || "Subject";
    const estimated = pct.startsWith("~");
    const margin = computeBunkMargin(totalPresent, totalClasses, target / 100);
    if (estimated || countsMismatch) uncertain = true;
    else if (margin.type === "none" ? pctNum < target : margin.type === "attend") short++;
    const meta = estimated ? "Estimated attendance" : countsMismatch ? "Check class counts"
      : margin.text || "Class counts unavailable";
    entries.push({ pctNum, display: { name, pct, meta } });
  }
  if (!entries.length) return message("No data", "Open the app to refresh");
  const badge = uncertain ? (short ? `≥${short} short` : "Check details") : short ? `${short} short` : "All safe";
  const rows = entries.sort((a, b) => a.pctNum - b.pctNum).slice(0, 2).map(entry => entry.display);
  return { version: 1, title: `Attendance · ${target}%`, badge, rows };
}
