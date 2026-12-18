import { PortalError } from "../errors.js";
import { mergeMarkRows, parseMarksReport } from "../marks.js";
import { featurePostEndpoints, isMarksReportPath, marksReportEndpoints } from "./endpoints.js";
import { asArray, isFatalPortalError, isFutureSemester } from "./shared.js";

// Both marks and grades prefer the first registration. Try at most one
// previous term, and only replace the primary result if it has rows.
// A failed PDF backfill belongs to the chosen term and must stay visible.
export async function latestResult(semesters, read, signal) {
  const [first, previous] = semesters;
  function result({ registrationid, registrationcode }, detail) {
    return { semesters, registrationid, registrationcode, ...detail };
  }

  let primary;
  let primaryError;
  try {
    primary = await read(first);
  } catch (error) {
    if (!previous || isFatalPortalError(error, signal)) throw error;
    primaryError = error;
  }
  if (previous && (!primary || (!primary.rows.length && !primary.historyError))) {
    try {
      const fallback = await read(previous);
      if (fallback.rows.length) return result(previous, fallback);
    } catch (error) {
      if (isFatalPortalError(error, signal)) throw error;
    }
  }
  if (!primary) throw primaryError;
  return result(first, primary);
}

/** Grade card student info (branch/program needed for the grade call). Encrypted {instituteid}. */
export async function getGradeStudentInfo(client, session) {
  const body = await client.post(featurePostEndpoints.cgpa.gradeInfo, {
    instituteid: session.instituteid,
  });
  return body.response?.studentinfo ?? null;
}

/** Grade card semester list. Encrypted {instituteid}. */
export async function getGradeRegistrations(client, session) {
  const body = await client.post(featurePostEndpoints.cgpa.gradeRegistrations, {
    instituteid: session.instituteid,
  });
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

/** Grades in one call: info -> latest non-empty registration -> rows. */
export async function getGradesLatest(client, session) {
  const [info, semesters] = await Promise.all([
    getGradeStudentInfo(client, session),
    getGradeRegistrations(client, session),
  ]);
  const sem = semesters[0];
  if (!sem || !info) {
    return {
      info,
      semesters,
      registrationid: sem?.registrationid ?? null,
      registrationcode: sem?.registrationcode ?? null,
      rows: [],
    };
  }
  const grade = await latestResult(semesters, async ({ registrationid }) => ({
    rows: await getGradeCard(client, session, {
      registrationid, branchid: info.branchid, programid: info.programid,
    }),
  }));
  return { info, ...grade };
}

/** Marks LOV: semester list. Encrypted — official app AES-encrypts {instituteid} here. */
export async function getMarksSemesters(client, session, { signal } = {}) {
  const body = await client.post(featurePostEndpoints.marks.semesters, {
    instituteid: session.instituteid,
  }, { signal });
  return asArray(body.response?.semestercode);
}

/** Marks detail rows + display flags. Encrypted {instituteid, registrationid, companyid}. */
export async function getMarks(client, session, { registrationid, registrationcode, registrationdesc, readPdfText, onRows, signal }) {
  const body = await client.post(featurePostEndpoints.marks.rows, {
    instituteid: session.instituteid,
    registrationid,
    companyid: session.companyid,
  }, { signal });
  const detail = {
    // A missing list still allows PDF recovery. One malformed entry must
    // not break the preview or discard other scores, including zero.
    rows: asArray(body.response?.viewmarksbystudent).filter(row =>
      (row?.subjectcode == null || typeof row.subjectcode === "string") &&
      (row?.subjectdesc == null || typeof row.subjectdesc === "string") &&
      (row?.subjectcode?.trim() || row?.subjectdesc?.trim() || row?.obtainedmarks != null)),
    fullMarksFlag: body.response?.fullMarksFlag,
    passingMarksFlag: body.response?.passingMarksFlag,
    weightageMarksFlag: body.response?.weightageMarksFlag,
    obtainedweightagemarksflag: body.response?.obtainedweightagemarksflag,
  };
  if (!readPdfText) return detail;
  if (detail.rows.length === 0 && isFutureSemester({ registrationcode, registrationdesc })) {
    return { ...detail, historyRecovered: true };
  }
  // The report can take seconds. Let the UI show these rows without
  // treating the provisional list as a completed semester or cache write.
  if (signal?.aborted) throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
  onRows?.({ registrationid, rows: detail.rows });
  let recoveryStep = "report request";
  try {
    const history = await getMarksReport(client, session, { registrationid, registrationcode, signal,
      readPdfText: async (data) => {
        recoveryStep = "PDF decoding";
        const pages = await readPdfText(data);
        recoveryStep = "marks table matching";
        return pages;
      },
    });
    return { ...detail, rows: mergeMarkRows(history, detail.rows), historyRecovered: true };
  } catch (error) {
    if (signal?.aborted || error.name === "AbortError" || error.code === "SESSION_EXPIRED") throw error;
    return { ...detail, historyRecovered: false,
      historyError: `Earlier exam marks could not be recovered from the portal's report. Please retry. Failed step: ${recoveryStep}.` };
  }
}

/** The official PDF retains every event even when the JSON read returns only the latest. */
export async function getMarksReport(client, session, { registrationid, registrationcode, readPdfText, signal }) {
  const path = `${marksReportEndpoints.standard}/${session.instituteid}/${registrationid}/${registrationcode}`;
  if (!isMarksReportPath(path)) throw new PortalError("Invalid marks report selection.", { code: "INVALID_RESPONSE" });
  return parseMarksReport(await readPdfText(await client.getReport(path, { signal })), registrationcode);
}

/** Marks in one call: LOV -> latest non-empty registration -> detail rows. */
export async function getMarksLatest(client, session, options = {}) {
  const semesters = await getMarksSemesters(client, session, options);
  options.onSemesters?.(semesters);
  const sem = semesters[0];
  if (!sem)
    return {
      semesters,
      registrationid: null,
      registrationcode: null,
      rows: [],
      fullMarksFlag: null,
      passingMarksFlag: null,
      weightageMarksFlag: null,
      obtainedweightagemarksflag: null,
      historyRecovered: true,
    };
  return latestResult(semesters, ({ registrationid, registrationcode, registrationdesc }) =>
    getMarks(client, session, { ...options, registrationid, registrationcode, registrationdesc }), options.signal);
}
