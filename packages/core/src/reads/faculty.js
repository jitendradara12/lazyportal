import { featurePostEndpoints } from "./endpoints.js";
import { asArray } from "./shared.js";

/** Semesters for the faculty lookup. Encrypted {instituteid}. */
export async function getFacultyRegistrations(client, session) {
  const body = await client.post(featurePostEndpoints.more.facultyRegistrations, {
    instituteid: session.instituteid,
  });
  const regs = body.response?.registrations;
  return Array.isArray(regs) ? regs : asArray(body.response?.registrationList);
}

/** Subject-faculty rows + credit total. Encrypted {instituteid, registrationid}. */
export async function getFaculties(client, session, { registrationid }) {
  const body = await client.post(featurePostEndpoints.more.faculties, {
    instituteid: session.instituteid,
    registrationid,
  });
  return {
    rows: asArray(body.response?.registrations),
    totalcreditpoints: body.response?.totalcreditpoints ?? null,
  };
}
