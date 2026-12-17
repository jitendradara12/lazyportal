import { featurePostEndpoints } from "./endpoints.js";
import { records } from "./shared.js";

/** Semesters for the faculty lookup. JSON {instituteid}. */
export async function getFacultyRegistrations(client, session) {
  const body = await client.post(featurePostEndpoints.more.facultyRegistrations, {
    instituteid: session.instituteid,
  });
  const regs = body.response?.registrations;
  return records(Array.isArray(regs) ? regs : body.response?.registrationList, "faculty registrations", "registrationid");
}

/** Subject-faculty rows + credit total. JSON {instituteid, registrationid}. */
export async function getFaculties(client, session, { registrationid }) {
  const body = await client.post(featurePostEndpoints.more.faculties, {
    instituteid: session.instituteid,
    registrationid,
  });
  return {
    rows: records(body.response?.registrations, "faculty details"),
    totalcreditpoints: body.response?.totalcreditpoints ?? null,
  };
}
