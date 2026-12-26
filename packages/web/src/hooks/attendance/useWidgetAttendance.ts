import { Capacitor } from "@capacitor/core";
import { useEffect } from "react";
import type { Session } from "../../types";
import { subjectName } from "../../lib/attendanceCalc";
import { syncWidgetAttendance, type WidgetAttendance } from "../../lib/nativeInteractions";
import { getSessionStatus, store } from "../../lib/portal";
import type { SubjectState } from "./useSubjectSnapshots";

function widgetSubjects(states: Map<string, SubjectState>) {
  const subjects: WidgetAttendance["subjects"] = [];
  for (const { row, attendance } of states.values()) {
    const { pctNum: pct, totalClasses: total, totalPresent: present, countsMismatch } = attendance;
    if (pct === null || !Number.isFinite(pct) || pct < 0 || pct > 100) continue;
    const name = subjectName(row.subjectcode).name.replace(/\s+/g, " ").trim().slice(0, 120);
    if (!name) continue;
    const counts = !countsMismatch && Number.isSafeInteger(total) && Number.isSafeInteger(present) &&
      total <= 1_000_000 && present >= 0 && present <= total;
    subjects.push({ name, pct, present: counts ? present : 0, total: counts ? total : 0 });
    if (subjects.length === 40) break;
  }
  return subjects;
}

export function useWidgetAttendance(
  session: Session, states: Map<string, SubjectState>, target: number, discreet: boolean, ready: boolean,
) {
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !session.username || session.token === "demo-token") return;
    // A pending effect from before logout or an institute switch must not repopulate the widget.
    const current = store.load();
    if (!current?.token || current.token !== session.token || current.username !== session.username ||
        current.instituteid !== session.instituteid) return;
    // Hide data immediately, even during a refresh. Only publish settled overview totals.
    if (!discreet && (!ready || getSessionStatus() !== "authenticated")) return;
    syncWidgetAttendance({ subjects: discreet ? [] : widgetSubjects(states), target, discreet });
  }, [session, states, target, discreet, ready]);
}
