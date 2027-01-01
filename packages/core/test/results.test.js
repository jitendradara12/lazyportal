import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getMarksSemesters, getMarks, getMarksLatest } from "../src/features.js";

describe("results", () => {
  it("keeps a zero mark without an event when other entries are malformed", async () => {
    const valid = { subjectcode: "CS101", obtainedmarks: 0 };
    const anonymous = { obtainedmarks: 2 };
    const fake = { post: async () => ({ response: { viewmarksbystudent: [null, {}, { subjectcode: 1 }, valid, anonymous] } }) };
    const result = await getMarks(fake, {}, { registrationid: "r1" });
    assert.deepEqual(result.rows, [valid, anonymous]);
  });

  it("getMarksLatest falls back to semesters[1] when upcoming semesters[0] has no rows", async () => {
    const fake = {
      async post(endpoint, payload) {
        if (endpoint.includes("getsemestercode")) {
          return {
            response: {
              semestercode: [
                { registrationid: "r2099", registrationcode: "2099EVEN" },
                { registrationid: "r2026", registrationcode: "2026ODD" },
              ],
            },
          };
        }
        if (payload.registrationid === "r2099") return { response: { viewmarksbystudent: [] } };
        return { response: { viewmarksbystudent: [{ subjectcode: "CS101", obtainedmarks: 18 }] } };
      },
    };
    const out = await getMarksLatest(fake, { instituteid: "i1", companyid: "c1" });
    assert.equal(out.registrationid, "r2026");
    assert.equal(out.registrationcode, "2026ODD");
    assert.equal(out.semesters[0].registrationid, "r2099");
    assert.equal(out.rows.length, 1);
  });

  it("getMarksLatest falls back to semesters[1] when upcoming semesters[0] throws future-facility error", async () => {
    const fake = {
      async post(endpoint, payload) {
        if (endpoint.includes("getsemestercode")) {
          return {
            response: {
              semestercode: [
                { registrationid: "r2099", registrationcode: "2099EVESEM" },
                { registrationid: "r2026", registrationcode: "2026ODDSEM" },
              ],
            },
          };
        }
        if (payload.registrationid === "r2099") {
          throw new Error("This facility will be available from 01-January-2099");
        }
        return { response: { viewmarksbystudent: [{ subjectcode: "CS101", obtainedmarks: 18 }] } };
      },
    };
    const out = await getMarksLatest(fake, { instituteid: "i1", companyid: "c1" });
    assert.equal(out.registrationid, "r2026");
    assert.equal(out.registrationcode, "2026ODDSEM");
    assert.equal(out.rows.length, 1);
  });

  it("getMarksLatest falls back to semesters[1] without fetching future PDF report when readPdfText is provided", async () => {
    const reportPaths = [];
    const fake = {
      async post(endpoint, payload) {
        if (endpoint.includes("getsemestercode")) {
          return {
            response: {
              semestercode: [
                { registrationid: "r2099", registrationdesc: "2099EVESEM" },
                { registrationid: "r2026", registrationcode: "2026ODDSEM" },
              ],
            },
          };
        }
        if (payload.registrationid === "r2099") return { response: { viewmarksbystudent: [] } };
        return { response: { viewmarksbystudent: [{ subjectcode: "CS303", eventcode: "TEST-2", obtainedmarks: 13, fullmarks: 25 }] } };
      },
      async getReport(path) {
        reportPaths.push(path);
        if (path.endsWith("/r2099/undefined")) throw new Error("Should not request future PDF");
        return new Uint8Array([1]);
      },
    };
    const item = (text, x, y, width = 20) => ({ text, x, y, width });
    const readPdfText = async () => [[
      item("Registration Code: 2026ODDSEM", 20, 800),
      item("TEST-1", 320, 740),
      item("OM/FM", 280, 720),
      item("SAMPLE", 20, 680),
      item("(CS303)", 20, 665),
      item("7/15", 280, 672),
    ]];
    const out = await getMarksLatest(fake, { instituteid: "i1", companyid: "c1" }, { readPdfText });
    assert.deepEqual(reportPaths, ["/studentsexamview/printstudent-exammarks/i1/r2026/2026ODDSEM"]);
    assert.equal(out.registrationid, "r2026");
    assert.equal(out.registrationcode, "2026ODDSEM");
    assert.equal(out.historyRecovered, true);
    assert.equal(out.rows.length, 2);
  });

  it("getMarksLatest returns historyRecovered: true for single or all-empty future semester without requesting PDF", async () => {
    const reportPaths = [];
    const fakeSingle = {
      async post(endpoint) {
        if (endpoint.includes("getsemestercode")) {
          return { response: { semestercode: [{ registrationid: "r2099", registrationcode: "2099EVESEM" }] } };
        }
        return { response: { viewmarksbystudent: [] } };
      },
      async getReport(path) {
        reportPaths.push(path);
        throw new Error("Should not request future PDF");
      },
    };
    const singleOut = await getMarksLatest(fakeSingle, { instituteid: "i1", companyid: "c1" }, {
      readPdfText: async () => { throw new Error("Should not decode PDF"); },
    });
    assert.deepEqual(reportPaths, []);
    assert.equal(singleOut.registrationid, "r2099");
    assert.equal(singleOut.registrationcode, "2099EVESEM");
    assert.deepEqual(singleOut.rows, []);
    assert.equal(singleOut.historyRecovered, true);
    assert.equal("historyError" in singleOut, false);

    // When semesters[1] also has no rows (even if its PDF fails), returns future primary cleanly
    const fakeBothEmpty = {
      async post(endpoint) {
        if (endpoint.includes("getsemestercode")) {
          return {
            response: {
              semestercode: [
                { registrationid: "r2099", registrationcode: "2099EVESEM" },
                { registrationid: "r2026", registrationcode: "2026ODDSEM" },
              ],
            },
          };
        }
        return { response: { viewmarksbystudent: [] } };
      },
      async getReport(path) {
        reportPaths.push(path);
        throw new Error("No marks report");
      },
    };
    const bothEmptyOut = await getMarksLatest(fakeBothEmpty, { instituteid: "i1", companyid: "c1" }, {
      readPdfText: async () => [],
    });
    assert.deepEqual(reportPaths, ["/studentsexamview/printstudent-exammarks/i1/r2026/2026ODDSEM"]);
    assert.equal(bothEmptyOut.registrationid, "r2099");
    assert.equal(bothEmptyOut.historyRecovered, true);
    assert.equal("historyError" in bothEmptyOut, false);
  });

  it("getMarksLatest preserves PDF recovery error on non-future empty semesters[0] instead of hiding behind semesters[1]", async () => {
    const fake = {
      async post(endpoint, payload) {
        if (endpoint.includes("getsemestercode")) {
          return {
            response: {
              semestercode: [
                { registrationid: "r2026", registrationcode: "2026ODDSEM" },
                { registrationid: "r2025", registrationcode: "2025EVESEM" },
              ],
            },
          };
        }
        if (payload.registrationid === "r2026") return { response: { viewmarksbystudent: [] } };
        return { response: { viewmarksbystudent: [{ subjectcode: "CS101", obtainedmarks: 18 }] } };
      },
      async getReport() {
        throw new Error("Report service down");
      },
    };
    const out = await getMarksLatest(fake, { instituteid: "i1", companyid: "c1" }, {
      readPdfText: async () => [],
    });
    assert.equal(out.registrationid, "r2026");
    assert.equal(out.historyRecovered, false);
    assert.match(out.historyError, /could not be recovered/);
  });

  it("getMarksLatest falls back to semesters[1] when non-future semesters[0] has empty JSON and a tableless report", async () => {
    const fake = {
      async post(endpoint, payload) {
        if (endpoint.includes("getsemestercode")) {
          return {
            response: {
              semestercode: [
                { registrationid: "r2027", registrationcode: "2027EVESEM" },
                { registrationid: "r2026", registrationcode: "2026ODDSEM" },
              ],
            },
          };
        }
        if (payload.registrationid === "r2027") return { response: { viewmarksbystudent: [] } };
        return { response: { viewmarksbystudent: [{ subjectcode: "CS303", eventcode: "TEST-1", obtainedmarks: 10, fullmarks: 15 }] } };
      },
      async getReport(path) {
        return new Uint8Array([path.endsWith("/2027EVESEM") ? 1 : 2]);
      },
    };
    const item = (text, x, y, width = 20) => ({ text, x, y, width });
    const readPdfText = async ([kind]) => [[
      item(kind === 1 ? "Subject Marks(Event Wise)" : "Registration Code: 2026ODDSEM", 20, 800),
      ...(kind === 2 ? [item("TEST-1", 320, 740), item("OM/FM", 280, 720), item("(CS303)", 20, 665), item("10/15", 280, 672)] : []),
    ]];
    const out = await getMarksLatest(fake, { instituteid: "i1", companyid: "c1" }, { readPdfText });
    assert.equal(out.registrationid, "r2026");
    assert.equal(out.registrationcode, "2026ODDSEM");
    assert.equal(out.historyRecovered, true);
    assert.equal("historyError" in out, false);
    assert.equal(out.rows.length, 1);
  });

  it("getMarksSemesters posts encrypted instituteid and returns list", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return { response: { semestercode: [{ registrationid: "r1" }] } };
      },
    };
    const sems = await getMarksSemesters(fake, { instituteid: "i1" });
    assert.deepEqual(seen, ["/studentcommonsontroller/getsemestercode-exammarks", { instituteid: "i1" }]);
    assert.equal(sems.length, 1);
  });

  it("getMarks posts encrypted instituteid/registrationid/companyid and returns rows+flags", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return {
          response: {
            viewmarksbystudent: [{ subjectcode: "S1" }],
            fullMarksFlag: "Y",
            passingMarksFlag: "N",
            weightageMarksFlag: "N",
            obtainedweightagemarksflag: "N",
          },
        };
      },
    };
    const detail = await getMarks(fake, { instituteid: "i1", companyid: "c1" }, { registrationid: "r1" });
    assert.deepEqual(seen, [
      "/studentsexamview/getstudent-exammarks",
      { instituteid: "i1", registrationid: "r1", companyid: "c1" },
    ]);
    assert.equal(detail.rows.length, 1);
    assert.equal(detail.fullMarksFlag, "Y");
  });

  it("getMarksLatest chains LOV default semester into detail", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        if (endpoint.endsWith("getsemestercode-exammarks")) {
          return {
            response: {
              semestercode: [{ registrationid: "r1", registrationcode: "REG-1" }],
            },
          };
        }
        return {
          response: {
            viewmarksbystudent: [{ subjectcode: "S1" }],
            fullMarksFlag: "Y",
            passingMarksFlag: "N",
            weightageMarksFlag: "N",
            obtainedweightagemarksflag: "N",
          },
        };
      },
    };
    const out = await getMarksLatest(fake, { instituteid: "i1", companyid: "c1" });
    assert.equal(out.rows.length, 1);
    assert.equal(out.registrationcode, "REG-1");
    assert.deepEqual(calls[1][1], { instituteid: "i1", registrationid: "r1", companyid: "c1" });
  });

  it("getMarksLatest returns empty rows when no semesters", async () => {
    const fake = {
      async post(endpoint) {
        if (endpoint.endsWith("getsemestercode-exammarks")) return { response: { semestercode: [] } };
        throw new Error("should not be called");
      },
    };
    const { rows } = await getMarksLatest(fake, {});
    assert.deepEqual(rows, []);
  });

  it("getMarks starts the PDF report alongside JSON marks and aborts it if JSON fails", async () => {
    const events = [];
    let reportAborted = false;
    let finishPost;
    const postGate = new Promise((r) => { finishPost = r; });
    const fake = {
      async post() {
        events.push("post-start");
        await postGate;
        events.push("post-fail");
        throw new Error("marks 503");
      },
      async getReport(_path, { signal }) {
        events.push("report-start");
        await new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            reportAborted = true;
            reject(signal.reason);
          }, { once: true });
        });
      },
    };
    const pending = getMarks(fake, { instituteid: "i1", companyid: "c1" }, {
      registrationid: "r2026",
      registrationcode: "2026ODDSEM",
      readPdfText: async () => [],
    });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(events, ["post-start", "report-start"]);
    finishPost();
    await assert.rejects(pending, /marks 503/);
    assert.equal(reportAborted, true);
  });

  it("getMarks rejects after cancellation even when the parallel PDF finished first", async () => {
    const controller = new AbortController();
    let finishPost;
    const postGate = new Promise((r) => { finishPost = r; });
    const fake = {
      async post() {
        await postGate;
        return { response: { viewmarksbystudent: [{ subjectcode: "CS101", eventcode: "T2", obtainedmarks: 15, fullmarks: 20 }] } };
      },
      async getReport() {
        return new Uint8Array([1, 2, 3]);
      },
    };
    let readCalled = false;
    const pending = getMarks(fake, { instituteid: "i1", companyid: "c1" }, {
      registrationid: "r2026",
      registrationcode: "2026ODDSEM",
      signal: controller.signal,
      onRows() { controller.abort(new DOMException("cancelled", "AbortError")); },
      readPdfText: async () => { readCalled = true; return []; },
    });
    await new Promise((r) => setImmediate(r));
    finishPost();
    await assert.rejects(pending, (err) => err.name === "AbortError");
    assert.equal(readCalled, false);
  });

  it("getMarks falls back when fast PDF extraction returns partial header-only pages", async () => {
    const fake = {
      async post() {
        return { response: { viewmarksbystudent: [] } };
      },
      async getReport() {
        return new Uint8Array([1, 2, 3]);
      },
    };
    let fallbackCalled = 0;
    const readPdfText = Object.assign(
      async () => [[{ text: "Registration Code: 2026ODDSEM", x: 10, y: 780, width: 100 }]],
      {
        fallback: async () => {
          fallbackCalled++;
          return [[
            { text: "Registration Code: 2026ODDSEM", x: 10, y: 780, width: 100 },
            { text: "T1", x: 200, y: 740, width: 20 },
            { text: "OM/FM", x: 200, y: 720, width: 30 },
            { text: "(CS101)", x: 20, y: 680, width: 40 },
            { text: "18/20", x: 200, y: 680, width: 30 },
          ]];
        },
      },
    );
    const out = await getMarks(fake, { instituteid: "i1", companyid: "c1" }, {
      registrationid: "r2026",
      registrationcode: "2026ODDSEM",
      readPdfText,
    });
    assert.equal(fallbackCalled, 1);
    assert.equal(out.historyRecovered, true);
    assert.equal(out.rows.length, 1);
    assert.equal(out.rows[0].obtainedmarks, 18);
  });

  it("getMarksLatest notifies onSemesters before detail read fails", async () => {
    let seen = null;
    const fake = {
      async post(endpoint) {
        if (endpoint.endsWith("getsemestercode-exammarks")) {
          return { response: { semestercode: [{ registrationid: "r2" }, { registrationid: "r1" }] } };
        }
        throw new Error("marks down");
      },
    };
    await assert.rejects(
      () => getMarksLatest(fake, { instituteid: "i1" }, { onSemesters: (s) => { seen = s; } }),
      /marks down/,
    );
    assert.deepEqual(seen, [{ registrationid: "r2" }, { registrationid: "r1" }]);
  });
});

for (const failure of ["empty", "unpublished", "REQUEST_TIMEOUT"]) {
  it(`getMarksLatest preserves the primary error unless fallback fails fatally (${failure})`, async () => {
    const registrations = ["first", "second", "third"].map(registrationid => ({ registrationid }));
    const primary = new Error("not published");
    const fallback = Object.assign(new Error("previous failed"), { code: failure });
    const reads = [];
    const client = {
      async post(path, { registrationid }) {
        if (!registrationid) return { response: { semestercode: registrations } };
        reads.push(registrationid);
        if (registrationid === "first") throw primary;
        if (failure !== "empty") throw fallback;
        return { response: { viewmarksbystudent: [] } };
      },
    };
    const expected = failure === "REQUEST_TIMEOUT" ? fallback : primary;
    await assert.rejects(getMarksLatest(client, {}), error => error === expected);
    assert.deepEqual(reads, ["first", "second"]);
  });
}
