import { features } from "@juet/core";
import { client } from "./portal";
import { getCached, setCached, sessionCacheKey, requestFeature, getCacheGeneration, isCacheGenerationCurrent } from "./featureCache";
import { isSubjectDetailComplete, subjectDetailMatchesOverview, rowSubId, type AttRow } from "./attendanceCalc";
import { computeSubjectRowChecksum, computeSubjectComponentChecksum, hasSubjectCountCoverage,
  isCurrentPortalDay, getPortalDayKey } from "./portalSchedule";
import type { Session } from "../types";

export type Detail = Record<string, Record<string, unknown>>;

export function getSubjectCacheKey(
  username: string,
  registrationid: string | undefined | null,
  rowOrId: (AttRow & Record<string, unknown>) | string,
  instituteid?: string | null,
): string {
  const subId = typeof rowOrId === "string" ? rowOrId : rowSubId(rowOrId);
  return sessionCacheKey("att.subject", { username, instituteid }, registrationid ?? "default", subId);
}

export interface SubjectDetailCacheEntry {
  cacheKey: string;
  data: Detail | null;
  updatedAt: number | null;
  checksum?: string | null;
  componentChecksums?: Record<string, string>;
  provisional?: boolean;
}

export function getCachedSubjectDetailEntry(
  username: string,
  registrationid: string | undefined | null,
  rowOrId: (AttRow & Record<string, unknown>) | string,
  instituteid?: string | null,
): SubjectDetailCacheEntry {
  const key = getSubjectCacheKey(username, registrationid, rowOrId, instituteid);
  const cached = getCached<Detail>(key);
  return {
    cacheKey: key,
    data: cached.data,
    updatedAt: cached.updatedAt,
    checksum: typeof cached.checksum === "string" ? cached.checksum : null,
    componentChecksums: cached.componentChecksums as Record<string, string> | undefined,
    provisional: cached.provisional === true,
  };
}

export function subjectDetailRequest(
  session: Session,
  row: AttRow & Record<string, unknown>,
  base: { registrationid?: string | null; registrationcode?: string | null },
) {
  const portalDay = getPortalDayKey();
  const key = sessionCacheKey("att.subject.pending", session, base.registrationid, rowSubId(row));
  const snapshot = JSON.stringify([
    computeSubjectRowChecksum(row),
    base,
    row.individualsubjectcode ?? row.subjectcode,
    ...["L", "T", "P"].map((type) => features.getAttendanceComponentIds(row[`${type}subjectcomponentid`])),
  ]);
  return { key, snapshot, portalDay, version: JSON.stringify([snapshot, portalDay]) };
}

const subjectReads = new Map<string, { active: boolean; unavailable?: unknown; listeners: Set<(error: unknown) => void> }>();

function subjectReadState(request: ReturnType<typeof subjectDetailRequest>) {
  const key = JSON.stringify([getCacheGeneration(), request.key, request.version]);
  let state = subjectReads.get(key);
  if (!state) subjectReads.set(key, state = { active: false, listeners: new Set() });
  const release = () => {
    if (!state!.active && !state!.listeners.size && subjectReads.get(key) === state) subjectReads.delete(key);
  };
  return { state, release };
}

function componentRow(row: AttRow & Record<string, unknown>, type: string) {
  const keys = new RegExp(`^${type}(subjectcomponentid|percentage|totalclass|totalpresent)$`, "i");
  return Object.fromEntries(Object.entries(row).filter(([key]) => keys.test(key)));
}

function componentChecksums(row: AttRow & Record<string, unknown>, base: { registrationcode?: string | null }) {
  return Object.fromEntries(["L", "T", "P"].map((type) => [type, JSON.stringify([
    row.subjectid, row.individualsubjectcode ?? row.subjectcode, base.registrationcode,
    computeSubjectComponentChecksum(row, type),
  ])]));
}

export function detailMetadata(row: AttRow & Record<string, unknown>, base: { registrationcode?: string | null }, provisional: boolean) {
  return {
    checksum: computeSubjectRowChecksum(row),
    provisional,
    ...(!provisional ? { componentChecksums: componentChecksums(row, base) } : {}),
  };
}

export function validSubjectComponent(row: AttRow & Record<string, unknown>, [type, data]: [string, Record<string, unknown>]) {
  return ["L", "T", "P"].includes(type) && features.getAttendanceComponentIds(row[`${type}subjectcomponentid`]).length > 0 &&
    isSubjectDetailComplete({ [`${type}subjectcomponentid`]: row[`${type}subjectcomponentid`] }, { [type]: data });
}

export async function readSubjectDetail(
  session: Session,
  row: AttRow & Record<string, unknown>,
  base: { registrationid?: string | null; registrationcode?: string | null },
  signal?: AbortSignal,
  onProvisional?: () => void,
  schedule?: <T>(run: () => Promise<T>) => Promise<T>,
) {
  const generation = getCacheGeneration();
  const request = subjectDetailRequest(session, row, base);
  const { key, snapshot, portalDay } = request;
  const { state, release } = subjectReadState(request);
  state.active = true;
  const checkpoint = getCached<Detail>(key);
  const saved = getCachedSubjectDetailEntry(session.username ?? "", base.registrationid, row, session.instituteid);
  const checksums = componentChecksums(row, base);
  const validComponent = (entry: [string, Record<string, unknown>]) => validSubjectComponent(row, entry);
  const completed = new Map<string, Record<string, unknown>>();
  const reuse = (data: Detail | null, previous: Record<string, string> | undefined, sameDay: boolean, exact = false) => {
    for (const [type, component] of Object.entries(data ?? {})) {
      if (!validComponent([type, component])) continue;
      const projected = componentRow(row, type);
      const matches = subjectDetailMatchesOverview(projected, { [type]: component });
      if (matches === null && !exact) continue;
      if (matches !== false &&
          (sameDay || hasSubjectCountCoverage(projected)) &&
          (exact || previous?.[type] === checksums[type])) completed.set(type, component);
    }
  };
  // A daily check of an ambiguous component need not reread its count-verified siblings.
  const sameDay = isCurrentPortalDay(saved.updatedAt);
  if (!sameDay || saved.checksum !== computeSubjectRowChecksum(row)) {
    reuse(saved.data, saved.componentChecksums, sameDay);
  }
  const checkpointMatches = checkpoint.snapshot === snapshot && checkpoint.portalDay === portalDay;
  reuse(checkpoint.data, checkpoint.componentChecksums as Record<string, string> | undefined,
    checkpoint.portalDay === portalDay, checkpointMatches);
  if (isSubjectDetailComplete(row, Object.fromEntries(completed)) &&
      subjectDetailMatchesOverview(row, Object.fromEntries(completed)) === false) completed.clear();
  const reused = [...completed.keys()];
  const current = () => !signal?.aborted && isCacheGenerationCurrent(generation) && getPortalDayKey() === portalDay;
  // A complete result is about to be written to the subject cache. Avoid
  // serializing it again as a checkpoint just to clear it one tick later.
  let hasCheckpoint = Object.keys(checkpoint.data ?? {}).length > 0;
  const saveProgress = (provisional = false) => {
    if (!current()) return;
    const partial = Object.fromEntries([...completed].filter(validComponent));
    if (!provisional && isSubjectDetailComplete(row, partial)) return;
    setCached(key, partial, { snapshot, portalDay, componentChecksums: checksums });
    hasCheckpoint = Object.keys(partial).length > 0;
  };
  try {
    const read = () => features.getSubjectAttendanceAll(client, session, row, base, "current", {
      completed, signal, schedule, onComponent: () => saveProgress(),
      onUnavailable: (error: unknown) => {
        if (!current()) return;
        state.unavailable = error;
        for (const notify of state.listeners) notify(error);
      },
    });
    let data = await read();
    if (reused.length && current() && isSubjectDetailComplete(row, data) && subjectDetailMatchesOverview(row, data) === false) {
      for (const type of reused) completed.delete(type);
      saveProgress();
      data = await read();
    }
    if (getPortalDayKey() !== portalDay) throw new Error("The portal day changed while loading. Please retry.");
    if (!isSubjectDetailComplete(row, data)) throw new Error("Portal returned incomplete class records");
    if (subjectDetailMatchesOverview(row, data) === false) {
      // A disagreement can keep the old history on screen. Retain this
      // attempt separately so a subsequent retry can reuse verified parts.
      saveProgress(true);
      onProvisional?.();
      return isSubjectDetailComplete(row, saved.data) ? saved.data! : data;
    }
    if (hasCheckpoint && current()) setCached(key, {}, { snapshot, portalDay });
    return data;
  } finally { state.active = false; release(); }
}

export function refreshSubjectDetail(
  session: Session,
  row: AttRow & Record<string, unknown>,
  base: { registrationid?: string | null; registrationcode?: string | null },
  onUnavailable?: (error: unknown) => void,
  schedule?: <T>(run: () => Promise<T>) => Promise<T>,
) {
  const request = subjectDetailRequest(session, row, base);
  const { state, release } = subjectReadState(request);
  let provisional = false;
  if (onUnavailable) {
    state.listeners.add(onUnavailable);
    if (state.unavailable) onUnavailable(state.unavailable);
  }
  return requestFeature(
    getSubjectCacheKey(session.username ?? "", base.registrationid, row, session.instituteid),
    (signal) => readSubjectDetail(session, row, base, signal, () => { provisional = true; }, schedule),
    () => detailMetadata(row, base, provisional),
    request.version,
  ).finally(() => {
    if (onUnavailable) state.listeners.delete(onUnavailable);
    release();
  });
}
