import { Capacitor } from "@capacitor/core";
import { useEffect, useRef } from "react";
import type { AttData } from "../../lib/attendanceCalc";
import type { Session } from "../../types";
import { widgetAttendance } from "../../lib/widgetAttendance";
import { syncWidgetAttendance } from "../../lib/nativeInteractions";
import { getSessionStatus, store } from "../../lib/portal";
import type { SubjectState } from "./useSubjectSnapshots";

export function useWidgetAttendance(
  session: Session, states: Map<string, SubjectState>, target: number, discreet: boolean,
  overview: AttData | null, isSyncing: boolean,
) {
  const published = useRef<{ session: Session; overview: AttData | null; target: number; discreet: boolean } | null>(null);
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !session.username || session.token === "demo-token") return;
    // A pending effect from before logout or an institute switch must not repopulate the widget.
    const current = store.load();
    if (!current?.token || current.token !== session.token || current.username !== session.username ||
        current.instituteid !== session.instituteid) return;
    // Hide data immediately, even during a refresh. Only publish settled overview totals.
    if (!discreet && (!overview || getSessionStatus() !== "authenticated")) {
      published.current = null;
      return;
    }
    // Coalesce class-by-class writes, but publish the overview and preference changes immediately.
    const last = published.current;
    if (discreet && last?.session === session && last.discreet) return;
    if (isSyncing && last?.session === session && last.overview === overview &&
        last.target === target && last.discreet === discreet) return;
    published.current = { session, overview, target, discreet };
    syncWidgetAttendance(widgetAttendance(states.values(), target, discreet));
  }, [session, states, target, discreet, overview, isSyncing]);
}
