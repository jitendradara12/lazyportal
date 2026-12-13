import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Session } from "../../types";
import { combinedAttendance, rowSubId, type AttRow } from "../../lib/attendanceCalc";
import { getCachedSubjectDetailEntry, getSubjectCacheKey } from "../../lib/subjectHistory";
import { isFeaturePending, subscribeFeatureRequest } from "../../lib/featureCache";
import { doesSubjectNeedDeepFetch } from "../../lib/portalSchedule";
import { useCommitEffect } from "../useCommitEffect";

export type SubjectState = {
  row: AttRow & Record<string, unknown>;
  target: number;
  entry: ReturnType<typeof getCachedSubjectDetailEntry>;
  saved: boolean;
  attendance: ReturnType<typeof combinedAttendance>;
};

// Queued work and a sheet-initiated read can overlap. Keep one indicator
// until both are idle, even if the sheet closes or the queue stops first.
export function useSubjectHistoryPending(subject: SubjectState, queued: boolean) {
  const key = subject.entry.cacheKey;
  const subscribe = useCallback((notify: () => void) => subscribeFeatureRequest(key, notify), [key]);
  return useSyncExternalStore(subscribe, () => queued || isFeaturePending(key), () => queued);
}

function needsHistory(states?: Map<string, SubjectState>) {
  if (!states) return true;
  for (const { row, entry, saved } of states.values()) {
    if (!entry.data) return true;
    // Legacy entries can age out during the same portal day. A provisional
    // result is labelled saved but may already be confirmed for today.
    if (!entry.checksum || entry.provisional) {
      if (doesSubjectNeedDeepFetch(row, entry.data, entry.updatedAt, entry.checksum, Date.now(), entry.provisional)) return true;
    } else if (saved) return true;
  }
  return false;
}

function subjectState(row: SubjectState["row"], entry: SubjectState["entry"], target: number): SubjectState {
  const saved = Boolean(entry.data) && (entry.provisional ||
    doesSubjectNeedDeepFetch(row, entry.data, entry.updatedAt, entry.checksum, Date.now(), entry.provisional));
  return { row, entry, target, saved, attendance: combinedAttendance(row, entry.data, target / 100, saved) };
}

/** A completion replaces one row only in the overview that is still displayed. */
export function useSubjectSnapshots(session: Session, semId: string | null, rows: AttRow[], defaultTarget: number) {
  const detailScope = getSubjectCacheKey(session.username ?? "", semId, "", session.instituteid);
  type Snapshot = { base: Map<string, SubjectState>; states: Map<string, SubjectState> };
  const [updates, setUpdates] = useState<Snapshot | null>(null);
  const displayed = useRef<(Snapshot & { scope: string }) | null>(null);
  const readDetail = useCallback((id: string) => {
    const cached = getCachedSubjectDetailEntry(session.username ?? "", semId, id, session.instituteid);
    const previous = displayed.current?.scope === detailScope ? displayed.current.states.get(id)?.entry : null;
    // A delayed write must not roll back a visible history on the next render.
    if (cached.data && cached.updatedAt && previous?.updatedAt && cached.updatedAt < previous.updatedAt) return previous;
    return cached;
  }, [session.username, session.instituteid, semId, detailScope]);
  // A new overview, target, or sync restart gets a full snapshot. Each
  // completion after that replaces one row in that exact snapshot only.
  const base = useMemo(() => {
    const states = new Map<string, SubjectState>();
    for (const row of rows) {
      const id = rowSubId(row);
      states.set(id, subjectState(row, readDetail(id), defaultTarget));
    }
    return states;
  }, [rows, readDetail, defaultTarget]);
  const subjectStates = updates?.base === base ? updates.states : base;
  useCommitEffect(() => {
    displayed.current = { scope: detailScope, base, states: subjectStates };
  }, [detailScope, base, subjectStates]);

  // A queued worker may reuse a cross-tab cache write without writing here.
  // A sheet can likewise mount from cache without causing a new cache event.
  const detailAvailable = useCallback((id: string) => {
    const visible = displayed.current;
    if (!visible || visible.scope !== detailScope || !visible.states.has(id)) return;
    const entry = readDetail(id);
    setUpdates(current => {
      const states = current?.base === visible.base ? current.states : visible.base;
      const previous = states.get(id)!;
      const old = previous.entry;
      if (entry.updatedAt && old.updatedAt && entry.updatedAt < old.updatedAt) return current;
      if (entry.data === old.data && entry.updatedAt === old.updatedAt &&
          entry.provisional === old.provisional && entry.checksum === old.checksum) return current;
      const next = subjectState(previous.row, entry, previous.target);
      return { base: visible.base, states: new Map(states).set(id, next) };
    });
  }, [readDetail, detailScope]);

  useCommitEffect(() => {
    const ids = new Map(rows.map(row => [
      getSubjectCacheKey(session.username ?? "", semId, row, session.instituteid), rowSubId(row),
    ]));
    const onCacheUpdated = (event: Event) => {
      // Another tab writes the same entry via localStorage, without our custom event.
      const key = event.type === "storage"
        ? (event as StorageEvent).key?.replace(/^juet\.cache\./, "")
        : (event as CustomEvent<{ key?: string }>).detail?.key;
      if (event.type === "storage" && key == null) {
        ids.forEach(id => detailAvailable(id));
        return;
      }
      const id = typeof key === "string" ? ids.get(key) : undefined;
      if (id != null) detailAvailable(id);
    };
    window.addEventListener("juet:cache-updated", onCacheUpdated);
    window.addEventListener("storage", onCacheUpdated);
    return () => {
      window.removeEventListener("juet:cache-updated", onCacheUpdated);
      window.removeEventListener("storage", onCacheUpdated);
    };
  }, [rows, session.username, session.instituteid, semId, detailAvailable]);

  // Read the latest committed rows without restarting a queue on each completion.
  const requiresHistory = useCallback(() => needsHistory(displayed.current?.states), []);
  return { subjectStates, detailAvailable, requiresHistory };
}
