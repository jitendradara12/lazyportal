import { PortalError } from "../errors.js";
import { mergeMarkRows, parseMarksReport } from "../marks.js";
import { featurePostEndpoints, isMarksReportPath, marksReportEndpoints } from "./endpoints.js";
import { asArray, isFatalPortalError, isFutureSemester } from "./shared.js";

// Marks prefer the first registration. Try at most one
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

/** Marks LOV: semester list. Encrypted — official app AES-encrypts {instituteid} here. */
export async function getMarksSemesters(client, session, { signal } = {}) {
  const body = await client.post(featurePostEndpoints.marks.semesters, {
    instituteid: session.instituteid,
  }, { signal });
  return asArray(body.response?.semestercode);
}

/** Marks detail rows + display flags. Encrypted {instituteid, registrationid, companyid}. */
export async function getMarks(client, session, { registrationid, registrationcode, registrationdesc, readPdfText, onRows, signal }) {
  const reportPath = `${marksReportEndpoints.standard}/${session.instituteid}/${registrationid}/${registrationcode}`;
  const canParallelReport = Boolean(
    readPdfText &&
    registrationcode &&
    !signal?.aborted &&
    typeof client.getReport === "function" &&
    !isFutureSemester({ registrationcode, registrationdesc }) &&
    isMarksReportPath(reportPath),
  );
  // Start the slow PDF report alongside JSON marks for non-future terms:
  // same request count, cuts cold marks wall time up to ~2x.
  let reportController = null;
  let reportPromise = null;
  const forwardAbort = () => reportController?.abort(signal?.reason);
  if (canParallelReport) {
    reportController = new AbortController();
    signal?.addEventListener?.("abort", forwardAbort, { once: true });
    reportPromise = Promise.resolve().then(() => client.getReport(reportPath, { signal: reportController.signal }))
      .finally(() => signal?.removeEventListener?.("abort", forwardAbort));
    reportPromise.catch(() => {});
  }

  let body;
  try {
    body = await client.post(featurePostEndpoints.marks.rows, {
      instituteid: session.instituteid,
      registrationid,
      companyid: session.companyid,
    }, { signal });
  } catch (error) {
    reportController?.abort(error);
    throw error;
  }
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
    reportController?.abort();
    return { ...detail, historyRecovered: true };
  }
  // The report can take seconds. Let the UI show these rows without
  // treating the provisional list as a completed semester or cache write.
  const throwIfAborted = () => {
    if (!signal?.aborted) return;
    reportController?.abort(signal.reason);
    throw signal.reason ?? new DOMException("The operation was aborted", "AbortError");
  };
  throwIfAborted();
  onRows?.({ registrationid, rows: detail.rows });
  throwIfAborted();
  let recoveryStep = "report request";
  try {
    const pdfBytes = reportPromise
      ? await reportPromise
      : await (() => {
          if (!isMarksReportPath(reportPath)) throw new PortalError("Invalid marks report selection.", { code: "INVALID_RESPONSE" });
          return client.getReport(reportPath, { signal });
        })();
    throwIfAborted();
    recoveryStep = "PDF decoding";
    const pages = await readPdfText(pdfBytes);
    throwIfAborted();
    recoveryStep = "marks table matching";
    // Confirm with fallback decoder before treating an empty JSON + tableless report as unpublished.
    const allowEmpty = detail.rows.length === 0;
    let history;
    try {
      history = parseMarksReport(pages, registrationcode);
    } catch (parseError) {
      let targetPages = pages;
      if (typeof readPdfText.fallback === "function") {
        recoveryStep = "PDF decoding";
        const fallbackPages = await readPdfText.fallback(pdfBytes, pages);
        throwIfAborted();
        recoveryStep = "marks table matching";
        if (fallbackPages) targetPages = fallbackPages;
      }
      if (!allowEmpty && targetPages === pages) throw parseError;
      history = parseMarksReport(targetPages, registrationcode, { allowEmpty });
    }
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
  const pdfBytes = await client.getReport(path, { signal });
  const pages = await readPdfText(pdfBytes);
  try {
    return parseMarksReport(pages, registrationcode);
  } catch (parseError) {
    if (typeof readPdfText.fallback !== "function") throw parseError;
    const fallbackPages = await readPdfText.fallback(pdfBytes, pages);
    if (!fallbackPages) throw parseError;
    return parseMarksReport(fallbackPages, registrationcode);
  }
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
