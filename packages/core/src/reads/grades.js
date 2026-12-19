import { PortalError } from "../errors.js";
import { featurePostEndpoints } from "./endpoints.js";
import { asArray, isFutureSemester } from "./shared.js";

/** Grade card student info (branch/program needed for the grade call). Encrypted {instituteid}. */
export async function getGradeStudentInfo(client, session, { signal } = {}) {
  const body = await client.post(featurePostEndpoints.cgpa.gradeInfo, {
    instituteid: session.instituteid,
  }, { signal });
  return body.response?.studentinfo ?? null;
}

/** Grade card semester list. Encrypted {instituteid}. */
export async function getGradeRegistrations(client, session, { signal } = {}) {
  const body = await client.post(featurePostEndpoints.cgpa.gradeRegistrations, {
    instituteid: session.instituteid,
  }, { signal });
  return asArray(body.response?.registrations);
}

/** Grade rows: subjectcode, subjectdesc, grade, earnedcredit, gradepoint, minorsubject. */
export async function getGradeCard(client, session, { registrationid, branchid, programid, signal }) {
  const body = await client.post(featurePostEndpoints.cgpa.grades, {
    instituteid: session.instituteid,
    registrationid,
    branchid,
    programid,
  }, { signal });
  return asArray(body.response?.gradecard);
}

// Keep the portal's registration order. A failed read is distinct from a
// successful empty card (an unpublished semester). Retry only the former.
export async function getGradeHistory(client, session, { signal, retry } = {}) {
  const [info, registrations] = await Promise.all([
    getGradeStudentInfo(client, session, { signal }),
    getGradeRegistrations(client, session, { signal }),
  ]);
  const { branchid, programid } = info ?? {};
  if (registrations.length && (branchid == null || programid == null)) {
    throw new PortalError("Missing grade card student information.", { code: "INVALID_RESPONSE" });
  }

  const unique = new Map();
  for (const term of registrations) {
    if (!String(term?.registrationid ?? "").trim()) {
      throw new PortalError("Missing grade card registration.", { code: "INVALID_RESPONSE" });
    }
    if (!isFutureSemester(term)) unique.set(String(term.registrationid), term);
  }
  const terms = [...unique.values()];
  const saved = new Map();
  if (retry && retry.branchid === branchid && retry.programid === programid) {
    for (const card of retry.cards) saved.set(String(card.registrationid), card.rows);
  }

  // Sliding pool of 2 avoids lockstep pair stalls while capping portal load.
  // Pass the caller's signal through unchanged and reject immediately on the
  // first fatal error (e.g. SESSION_EXPIRED/401) without waiting for siblings.
  if (!terms.length) return { branchid, programid, cards: [] };

  const readTerm = async ({ registrationid, registrationcode, registrationdesc, stynumber }) => {
    signal?.throwIfAborted();
    let rows = saved.get(String(registrationid));
    if (!rows) {
      try {
        rows = await getGradeCard(client, session, { registrationid, branchid, programid, signal });
      } catch (error) {
        if (signal?.aborted || error.name === "AbortError" || error.code === "ABORT_ERR" ||
            error.code === "SESSION_EXPIRED" || error.status === 401) throw error;
        rows = null;
      }
    }
    return { registrationid, registrationcode, registrationdesc, stynumber, rows };
  };

  const cards = new Array(terms.length);
  let nextIndex = 0;
  let settled = false;
  await new Promise((resolve, reject) => {
    let running = Math.min(2, terms.length);
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const worker = async () => {
      while (!settled && nextIndex < terms.length) {
        if (signal?.aborted) {
          fail(signal.reason);
          return;
        }
        const idx = nextIndex++;
        try {
          cards[idx] = await readTerm(terms[idx]);
        } catch (error) {
          fail(error);
          return;
        }
      }
      if (!settled && --running === 0) {
        settled = true;
        resolve();
      }
    };
    for (let i = 0; i < running; i++) worker().catch(fail);
  });
  return { branchid, programid, cards };
}
