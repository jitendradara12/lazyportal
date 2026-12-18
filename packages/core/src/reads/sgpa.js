import { featurePostEndpoints } from "./endpoints.js";
import { asArray } from "./shared.js";

async function catchSgpa500(run, fallback) {
  try {
    return await run();
  } catch (err) {
    if (isSgpa500(err)) return fallback;
    throw err;
  }
}

/** SGPA/CGPA student info. Encrypted {instituteid} -> response.studentInfo[0]. */
export function getSgpaStudentInfo(client, session) {
  return catchSgpa500(async () => {
    const body = await client.post(featurePostEndpoints.cgpa.sgpaInfo, {
      instituteid: session.instituteid,
    });
    return asArray(body.response?.studentInfo)[0] ?? null;
  }, null);
}

/** SGPA/CGPA current semester. Encrypted {instituteid, studentid, name, enrollmentno}. */
export function getSgpaCurrentSem(client, session, { studentid, name, enrollmentno }) {
  return catchSgpa500(async () => {
    const body = await client.post(featurePostEndpoints.cgpa.sgpaCurrent, {
      instituteid: session.instituteid,
      studentid,
      name,
      enrollmentno,
    });
    return body.response?.studentlov?.currentsemester ?? null;
  }, null);
}

function isSgpa500(err) {
  if (!err || typeof err !== "object") return false;
  if (err.name === "AbortError" || err.code === "ABORT_ERR") return false;
  if (err.code === "SESSION_EXPIRED" || err.status === 401 || err.name === "SessionExpiredError") return false;
  if (Number(err.status ?? err.statusCode) === 500) return true;
  const msg = typeof err.message === "string" ? err.message : "";
  const errList = Array.isArray(err.errors) ? err.errors.join(" ") : typeof err.errors === "string" ? err.errors : "";
  return /SQLGrammarException/i.test(`${msg} ${errList}`) || /HTTP\s*500\b|500\s+Internal\s+Server\s+Error/i.test(msg);
}

/** SGPA/CGPA semester list (credit-wise rows with sgpa/cgpa). Encrypted {instituteid, studentid, stynumber}. */
export function getSgpaSemesters(client, session, { studentid, stynumber }) {
  return catchSgpa500(async () => {
    const body = await client.post(featurePostEndpoints.cgpa.sgpaSemesters, {
      instituteid: session.instituteid,
      studentid,
      stynumber,
    });
    return asArray(body.response?.semesterList);
  }, []);
}

/** SGPA/CGPA semester detail (subject rows). Encrypted {instituteid, studentid, stynumber}. Returns response as-is. */
export async function getSgpaDetail(client, session, { studentid, stynumber }) {
  const body = await client.post(featurePostEndpoints.cgpa.sgpaDetail, {
    instituteid: session.instituteid,
    studentid,
    stynumber,
  });
  return body.response;
}

/** SGPA/CGPA in one call: loadData -> checkexist -> currentsem -> semester list. */
export async function getSgpaLatest(client, session) {
  let student;
  try {
    student = await getSgpaStudentInfo(client, session);
  } catch (error) {
    // JUET's result screen interprets this particular loadData rejection
    // as a hold. The separate student grade card can still be published.
    if (error?.code !== "PORTAL_ERROR" || error.errors?.[0] !== "Invalid URL") throw error;
    return { student: null, currentsem: null, semesters: [], onHold: true };
  }
  if (!student) return { student: null, currentsem: null, semesters: [] };
  const currentsem =
    (await getSgpaCurrentSem(client, session, {
      studentid: student.studentid,
      name: student.name,
      enrollmentno: student.enrollmentno,
    })) ?? student.stynumber ?? null;
  const semesters = await getSgpaSemesters(client, session, {
    studentid: student.studentid,
    stynumber: currentsem,
  });
  return { student, currentsem, semesters };
}
