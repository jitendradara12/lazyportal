import { PortalError } from "../errors.js";

// Only an explicit empty list means there are no records. A changed response
// must reject before requestFeature can replace a working offline snapshot.
export function records(value, label, requiredKey) {
  const valid = row => {
    if (!row || typeof row !== "object" || Array.isArray(row)) return false;
    if (!requiredKey) return Object.keys(row).length > 0;
    const id = row[requiredKey];
    return Number.isFinite(id) || (typeof id === "string" && id.trim() !== "");
  };
  if (!Array.isArray(value) || !value.every(valid)) {
    throw new PortalError(`The portal returned incomplete ${label}. Please retry.`, { code: "INVALID_RESPONSE" });
  }
  return value;
}

export function asArray(val) {
  return Array.isArray(val) ? val : [];
}

/** True when a JUET semester code (e.g. 2027EVESEM in Nov 2026) has not started yet. */
export function isFutureSemester(semester, now = new Date()) {
  if (!semester || typeof semester !== "object") return false;
  const raw = String(semester.registrationcode ?? "").trim() || String(semester.registrationdesc ?? "").trim();
  const match = raw.match(/^(\d{4})(ODD|EVE|EVEN)(?:SEM)?$/i);
  if (!match) return false;
  const semYear = Number(match[1]);
  const isOdd = match[2].toUpperCase() === "ODD";
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth(); // 0 = Jan, 6 = Jul
  return isOdd
    ? currentYear < semYear || (currentYear === semYear && currentMonth < 6)
    : currentYear < semYear;
}

export function isFatalPortalError(err, signal) {
  return Boolean(
    signal?.aborted || err?.name === "AbortError" || err?.code === "ABORT_ERR" ||
    err?.code === "SESSION_EXPIRED" ||
    err?.code === "NETWORK_ERROR" ||
    err?.code === "REQUEST_TIMEOUT" ||
    err?.code === "INVALID_RESPONSE" ||
    err?.status === 401 ||
    (typeof err?.status === "number" && err.status >= 500)
  );
}
