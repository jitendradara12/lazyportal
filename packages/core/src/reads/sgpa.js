import { featurePostEndpoints } from "./endpoints.js";
import { records } from "./shared.js";

export async function getSgpaStudentInfo(client, session) {
  const body = await client.post(featurePostEndpoints.more.sgpaInfo, {
    instituteid: session.instituteid,
  });
  return records(body.response?.studentInfo, "student information", "studentid")[0] ?? null;
}

export async function getSgpaCurrentSem(client, session, { studentid, name, enrollmentno }) {
  const body = await client.post(featurePostEndpoints.more.sgpaCurrent, {
    instituteid: session.instituteid, studentid, name, enrollmentno,
  });
  return body.response?.studentlov?.currentsemester ?? null;
}

// This portal sometimes fails on an unavailable result. Let the view fall
// back to a grade card without caching an outage as an empty semester list.
export function isSgpaUnavailable(err) {
  if (!err || err.name === "AbortError" || err.code === "ABORT_ERR" || err.code === "SESSION_EXPIRED") return false;
  return Number(err.status ?? err.statusCode) === 500 ||
    /SQLGrammarException/i.test([err.message, err.errors].join(" "));
}

export async function getSgpaSemesters(client, session, { studentid, stynumber }) {
  const body = await client.post(featurePostEndpoints.more.sgpaSemesters, {
    instituteid: session.instituteid, studentid, stynumber,
  });
  return records(body.response?.semesterList, "semester results", "stynumber");
}

export async function getSgpaDetail(client, session, { studentid, stynumber }) {
  const body = await client.post(featurePostEndpoints.more.sgpaDetail, {
    instituteid: session.instituteid,
    studentid,
    stynumber,
  });
  const detail = body.response;
  const rows = detail?.semesterList ?? detail?.subjectlist ?? detail?.subjectList ?? detail?.gradecard ?? detail?.detail;
  records(rows, "subject grades");
  return detail;
}

/** SGPA/CGPA in one call: loadData -> checkexist -> currentsem -> semester list. */
export async function getSgpaLatest(client, session) {
  const student = await getSgpaStudentInfo(client, session);
  if (!student) return { student: null, currentsem: null, semesters: [] };
  // Only this intermediate call has an independent, usable fallback.
  const currentsem = await getSgpaCurrentSem(client, session, student).catch(error => {
    if (!isSgpaUnavailable(error) || student.stynumber == null) throw error;
    return student.stynumber;
  }) ?? student.stynumber ?? null;
  const semesters = await getSgpaSemesters(client, session, {
    studentid: student.studentid,
    stynumber: currentsem,
  });
  return { student, currentsem, semesters };
}
