import { encrypt } from "../crypto.js";
import { PortalError } from "../errors.js";
import { featurePostEndpoints } from "./endpoints.js";
import { records } from "./shared.js";

const endpoints = featurePostEndpoints.more;

function nonnegative(value, label) {
  if ((typeof value === "number" || typeof value === "string") && String(value).trim() &&
      Number.isFinite(Number(value)) && Number(value) >= 0) return Number(value);
  throw new PortalError(`The portal returned incomplete ${label}. Please retry.`, { code: "INVALID_RESPONSE" });
}

export async function getDegreeProgress(client, session, { signal } = {}) {
  const { response } = await client.post(endpoints.credits, { enrollmentNo: session.enrollmentno }, { signal });
  const required = nonnegative(response?.totalreqcredit, "credit requirements");
  if (!required) return { required };
  const earned = nonnegative(response.earnedcredit, "earned credits");
  const registered = nonnegative(response.registeredCredits, "registered credits");
  return { required, earned, registered, remaining: Math.max(0, required - earned - registered) };
}

export async function hasPendingFeedback(client, session, { signal } = {}) {
  const { response } = await client.post(endpoints.feedback, { instituteid: session.instituteid }, { signal });
  return nonnegative(response?.gridData, "feedback status") > 0;
}

// These three views use separate semester catalogues, even for the same student.
export async function getStatusSemesters(client, session, kind, { signal } = {}) {
  const payload = { instituteid: session.instituteid };
  if (kind === "registration") payload.membertype = session.membertype || (session.username?.startsWith("P") ? "P" : "S");
  if (kind === "addDrop") {
    const value = session.bypassValue ?? session.bypass;
    payload.bypassValue = value == null || value === "" ? "" : await encrypt(String(value));
  }
  const { response } = await client.post(endpoints[kind + "Terms"], payload, { signal });
  const terms = kind === "registration" ? response?.registrationList : response;
  return records(terms, "registration terms", "registrationid");
}

export async function getRegistrationStatus(client, session, registrationid, { signal } = {}) {
  const { response } = await client.post(endpoints.confirmation, {
    instituteid: session.instituteid, studentregistrationid: registrationid,
  }, { signal });
  const [row] = records(response?.getStudentRegistrationInfo, "registration status");
  if (row?.regallow === "N") return "unavailable";
  if (row?.regconfirmation === "N") return "pending";
  if (row?.regallow === "Y" && row.regconfirmation === "Y") {
    return nonnegative(row.datecount, "slip availability") > 0 ? "ready" : "confirmed";
  }
  throw new PortalError("Registration status unavailable. Please retry.", { code: "INVALID_RESPONSE" });
}

export async function getChoiceStatus(client, session, kind, registrationid, { signal } = {}) {
  const { response } = await client.post(kind === "mooc" ? endpoints.mooc : endpoints.addDrop, {
    instituteid: session.instituteid, registrationid,
  }, { signal });
  return {
    choices: records(response?.totalsubjectDetailList, "subject choices"),
    rejected: records(kind === "mooc" ? response?.totalRejsubjectDetailList : response?.subjectListrejected, "rejected choices"),
  };
}
