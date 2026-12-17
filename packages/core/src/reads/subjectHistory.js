import { featurePostEndpoints } from "./endpoints.js";

// Background attendance sync and an opened detail sheet can request the same
// subject simultaneously, outside useFeature's hook-level deduplication. Share
// only pending reads: never retain results/errors or coalesce auth/login calls.
const subjectAttendanceRequests = new WeakMap();

function shareSubjectAttendanceRead(client, key, run, signal) {
  let scopes = subjectAttendanceRequests.get(client);
  if (!scopes) {
    scopes = new Map();
    subjectAttendanceRequests.set(client, scopes);
  }
  let pending = scopes.get(signal);
  if (!pending) scopes.set(signal, pending = new Map());
  const existing = pending.get(key);
  if (existing) return existing;

  const request = Promise.resolve().then(run).finally(() => {
    pending.delete(key);
    if (pending.size === 0) scopes.delete(signal);
    if (scopes.size === 0) subjectAttendanceRequests.delete(client);
  });
  pending.set(key, request);
  return request;
}

export function getAttendanceComponentIds(value) {
  return [...new Set(String(value ?? "").split(",").map(s => s.trim())
    .filter(s => s && s !== "0" && s !== "null" && s !== "undefined"))].sort();
}

/** One subject-detail read. `previous` selects the previous-day endpoint.
 * Identical reads with the same cancellation owner share the transport. */
export async function fetchSubjectAttendance(client, session, which, { subjectid, registrationid, components, subjectcode, registrationcode }, { signal } = {}) {
  const endpoint = which === "previous"
    ? featurePostEndpoints.attendance.previous
    : featurePostEndpoints.attendance.current;
  const payload = {
    instituteid: session.instituteid,
    subjectid,
    registrationid,
    cmpidkey: getAttendanceComponentIds(components).map((subjectcomponentid) => ({ subjectcomponentid })),
    subjectcode,
    registrationcode,
  };
  // Client identity + account/token + exact endpoint/payload isolate reads
  // across logins, institutes, semesters, subjects, and L/T/P components.
  const key = JSON.stringify([
    session.username ?? session.enrollmentno,
    session.token,
    endpoint,
    payload,
  ]);
  return shareSubjectAttendanceRead(client, key, async () => {
    const body = await client.post(endpoint, payload, signal ? { signal } : undefined);
    return body.response;
  }, signal);
}

function isNoAttendance(e) {
  if (isAttendanceUnavailable(e) || (e?.status >= 400 && e.status !== 404)) return false;
  const messages = [e?.message, ...(Array.isArray(e?.errors) ? e.errors : [e?.errors])];
  // JUET uses 404 + this business response for subjects without attendance.
  // An HTTP 404 by itself still means the request failed.
  const pattern = e?.status === 404
    ? /^\s*no\s+attendance(?:\s+details?)?\s+found[.!]?\s*$/i
    : /\bno\s+(?:attendance|data|records?)\b|\b(?:attendance|data|records?)\s+not\s+found\b/i;
  return messages.some(message => typeof message === "string" && pattern.test(message));
}

/** Failures that should stop queued history reads instead of hammering JUET. */
export function isAttendanceUnavailable(error) {
  return error?.name === "AbortError" || error?.code === "ABORT_ERR" ||
    ["SESSION_EXPIRED", "NETWORK_ERROR", "REQUEST_TIMEOUT"].includes(error?.code) ||
    error?.status === 401 || error?.status === 429 || error?.status >= 500;
}

function findComponentProp(row, t, name) {
  const keys = [
    `${t}${name}`,
    `${t}${name[0].toUpperCase()}${name.slice(1)}`,
    `${t.toLowerCase()}${name}`,
  ];
  for (const k of keys) {
    if (k in row && row[k] !== undefined) return row[k];
  }
  return undefined;
}

function isComponentKnownEmpty(row, t) {
  const rawTotal = findComponentProp(row, t, "totalclass");
  if (rawTotal == null || String(rawTotal).trim() === "" || Number(rawTotal) !== 0) return false;

  const rawPres = findComponentProp(row, t, "totalpresent");
  if (rawPres !== undefined && rawPres !== null && rawPres !== "") {
    const pres = Number(rawPres);
    if (Number.isFinite(pres) && pres > 0) return false;
  }

  const rawPct = findComponentProp(row, t, "percentage");
  if (Number(String(rawPct ?? "").replace("%", "").trim()) > 0) return false;
  return true;
}

/** Whether this row needs any component reads rather than locally known empties. */
export function hasSubjectAttendanceRequests(row, which = "current") {
  return ["L", "T", "P"].some(type =>
    getAttendanceComponentIds(row[`${type}subjectcomponentid`]).length > 0 &&
    (which !== "current" || !isComponentKnownEmpty(row, type))
  );
}

// Current/Previous describe the reporting period, never an absence.
export function classPresence(item) {
  const value = String(item.present ?? item.attendance ?? item.status ?? item.attendancestatus ?? "").trim();
  if (/^(y|yes|present|p|1|true)$/i.test(value)) return true;
  if (/^(n|no|absent|a|ab|0|false)$/i.test(value)) return false;
  return null;
}

// JUET accepts combined component IDs. Only use the combined response if
// every class can be attributed and verified against exact overview counts.
function combinedIds(row, types) {
  if (types.length < 2) return null;
  const ids = [];
  for (const type of types) {
    const components = getAttendanceComponentIds(row[`${type}subjectcomponentid`]);
    const total = findComponentProp(row, type, "totalclass");
    const present = findComponentProp(row, type, "totalpresent");
    if (!components.length || !/^[1-9]\d*$/.test(total) || !/^\d+$/.test(present) || Number(present) > Number(total)) return null;
    ids.push(...components);
  }
  return new Set(ids).size === ids.length ? ids.join(",") : null;
}

function splitHistory(response, types, row) {
  const list = response?.studentAttdsummarylist;
  if (!Array.isArray(list)) return null;
  const groups = Object.fromEntries(types.map(type => [type, []]));
  for (const item of list) {
    const label = String(item?.classtype ?? "").trim().toUpperCase();
    if (!/^(L|LECTURE|T|TUTORIAL|P|PRACTICAL)$/.test(label) || !groups[label[0]] || classPresence(item) === null) return null;
    groups[label[0]].push(item);
  }
  for (const type of types) {
    if (groups[type].length !== Number(findComponentProp(row, type, "totalclass")) ||
        groups[type].filter(classPresence).length !== Number(findComponentProp(row, type, "totalpresent"))) return null;
  }
  return groups;
}

/** L/T/P detail in parallel. The caller may retain successful components for
 * retries of one exact overview snapshot; completed results stay caller-owned.
 * onUnavailable reports the first outage immediately while siblings finish. */
export async function getSubjectAttendanceAll(client, session, row, { registrationid, registrationcode }, which = "current", { completed, onComponent, onUnavailable, signal } = {}) {
  const out = {};
  const errors = [];
  let unavailable = false;
  const fail = (error) => {
    errors.push(error);
    if (!unavailable && isAttendanceUnavailable(error)) {
      unavailable = true;
      onUnavailable?.(error);
    }
  };
  const publish = (type, data) => {
    out[type] = data;
    completed?.set(type, data);
    onComponent?.(type, data);
  };
  const read = (csv) => ({
    subjectid: row.subjectid,
    registrationid,
    components: csv,
    subjectcode: row.individualsubjectcode ?? row.subjectcode,
    registrationcode,
  });
  const types = ["L", "T", "P"].filter(t => row[`${t}subjectcomponentid`]);
  const combined = which === "current" && !signal?.aborted && !completed?.size && combinedIds(row, types);
  if (combined) {
    const response = await fetchSubjectAttendance(client, session, which, read(combined), { signal }).catch(error => {
      if (isNoAttendance(error)) return null;
      if (isAttendanceUnavailable(error)) onUnavailable?.(error);
      throw error;
    });
    const groups = splitHistory(response, types, row);
    if (groups) {
      for (const type of types) publish(type, { studentAttdsummarylist: groups[type] });
      return out;
    }
  }
  await Promise.all(
    types.map(async (t) => {
      const csv = row[`${t}subjectcomponentid`];
      if (signal?.aborted) { fail(signal.reason ?? new DOMException("The operation was aborted", "AbortError")); return; }
      if (completed?.has(t)) {
        out[t] = completed.get(t);
        return;
      }
      if (!getAttendanceComponentIds(csv).length || (which === "current" && isComponentKnownEmpty(row, t))) {
        publish(t, { summary: [] });
        return;
      }
      try {
        out[t] = await fetchSubjectAttendance(client, session, which, read(csv), { signal });
      } catch (e) {
        if (isNoAttendance(e)) {
          out[t] = { summary: [] };
        } else {
          fail(e);
          return;
        }
      }
      publish(t, out[t]);
    })
  );
  if (errors.length) throw errors.find(isAttendanceUnavailable) ?? errors[0];
  return out;
}
