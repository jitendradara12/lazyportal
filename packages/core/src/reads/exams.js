import { featurePostEndpoints } from "./endpoints.js";
import { records } from "./shared.js";

/** Exam semesters. JSON {clientid, instituteid}. */
export async function getExamSemesters(client, session) {
  const body = await client.post(featurePostEndpoints.exams.semesters, {
    clientid: session.clientid,
    instituteid: session.instituteid,
  });
  return records(body.response?.semesterCodeinfo?.semestercode, "exam semesters", "registrationid");
}

/** Exam events for a semester. The backend key has a typo (`registationid`). */
export async function getExamEvents(client, session, { registrationid }) {
  const body = await client.post(featurePostEndpoints.exams.events, {
    instituteid: session.instituteid,
    registationid: registrationid,
  });
  return records(body.response?.eventcode?.examevent, "exam events", "exameventid");
}

/** Exam timetable rows: datetime, datetimeupto, subjectdesc, roomcode, seatno. */
export async function getExamSchedule(client, session, { registrationid, exameventid }) {
  const body = await client.post(featurePostEndpoints.exams.schedule, {
    instituteid: session.instituteid,
    registrationid,
    exameventid,
  });
  return records(body.response?.subjectinfo, "exam schedules");
}
