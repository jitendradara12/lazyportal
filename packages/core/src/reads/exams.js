import { featurePostEndpoints } from "./endpoints.js";
import { asArray } from "./shared.js";

/** Exam semesters. Encrypted {clientid, instituteid}. */
export async function getExamSemesters(client, session) {
  const body = await client.post(featurePostEndpoints.exams.semesters, {
    clientid: session.clientid,
    instituteid: session.instituteid,
  });
  return asArray(body.response?.semesterCodeinfo?.semestercode);
}

/** Exam events for a semester. Encrypted; backend key has a typo (`registationid`). */
export async function getExamEvents(client, session, { registrationid }) {
  const body = await client.post(featurePostEndpoints.exams.events, {
    instituteid: session.instituteid,
    registationid: registrationid,
  });
  return asArray(body.response?.eventcode?.examevent);
}

/** Exam timetable rows: datetime, datetimeupto, subjectdesc, roomcode, seatno. */
export async function getExamSchedule(client, session, { registrationid, exameventid }) {
  const body = await client.post(featurePostEndpoints.exams.schedule, {
    instituteid: session.instituteid,
    registrationid,
    exameventid,
  });
  return asArray(body.response?.subjectinfo);
}
