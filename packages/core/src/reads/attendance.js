import { featurePostEndpoints } from "./endpoints.js";
import { asArray, records, isFatalPortalError, isFutureSemester } from "./shared.js";

/** Attendance LOV: header (stynumber) + semester list. Plain JSON (unencrypted) — official app stringifies without AES here. */
export async function getAttendanceRegistrations(client, session, { signal } = {}) {
  const body = await client.postRaw(featurePostEndpoints.attendance.registrations, {
    instituteid: session.instituteid,
  }, { signal });
  return {
    header: asArray(body.response?.headerlist)[0] ?? null,
    semesters: records(body.response?.semlist, "attendance registrations", "registrationid"),
  };
}

/** Attendance detail rows carry L/T/P percentages already (no per-subject call needed). */
export async function getAttendanceDetail(client, session, { stynumber, registrationid, registrationcode }, { signal } = {}) {
  const body = await client.post(featurePostEndpoints.attendance.overview, {
    instituteid: session.instituteid,
    stynumber,
    registrationid,
    registrationcode,
  }, { signal });
  const rows = records(body.response?.studentattendancelist, "attendance records");
  return { rows, currentSem: body.response?.currentSem };
}

/** Daily attendance in one call: LOV -> latest active registration -> detail rows.
 * When JUET adds an upcoming semester (e.g. next term before classes start) at
 * semlist[0] with zero attendance rows or a future-date portal error, fall back
 * one slot to semlist[1] while keeping semesters in portal order. */
export async function getAttendance(client, session, cachedLov, { signal } = {}) {
  const usedCache = Array.isArray(cachedLov?.semesters) && cachedLov.semesters.length > 0;
  const lov = usedCache ? cachedLov : await getAttendanceRegistrations(client, session, { signal });
  const sems = asArray(lov?.semesters);
  const sem = sems[0];
  if (!sem) return { header: lov?.header ?? null, semesters: sems, registrationid: null, registrationcode: null, rows: [], currentSem: null };

  async function read({ registrationid, registrationcode }) {
    const detail = await getAttendanceDetail(client, session, {
      stynumber: lov?.header?.stynumber, registrationid, registrationcode,
    }, { signal });
    return { header: lov?.header ?? null, semesters: sems, registrationid, registrationcode, ...detail };
  }

  let result;
  try {
    result = await read(sem);
  } catch (error) {
    if (isFatalPortalError(error, signal)) throw error;
    // A cached active term may have gone stale. Refresh its registration
    // list once before probing older data. Future terms can skip that read.
    if (isFutureSemester(sem) || !usedCache) {
      const previous = await readPrevious();
      if (previous) return previous;
    }
    if (usedCache) return getAttendance(client, session, undefined, { signal });
    throw error;
  }
  if (result.rows.length || !isFutureSemester(sem)) return result;
  return (await readPrevious()) ?? result;

  async function readPrevious() {
    if (!sems[1]) return null;
    try {
      const previous = await read(sems[1]);
      return previous.rows.length ? previous : null;
    } catch (error) {
      if (isFatalPortalError(error, signal)) throw error;
      return null;
    }
  }
}
