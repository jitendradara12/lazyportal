import test from "node:test";
import assert from "node:assert/strict";
import { parseMarksReport } from "../src/marks.js";
import { getMarks, getMarksReport } from "../src/features.js";

const item = (text, x, y, width = 20) => ({ text, x, y, width });
function table(code = "2026ODDSEM") {
  return [item(`Registration Code: ${code}`, 20, 800),
    ...["P-1", "P-2", "TEST-1", "TEST-2", "TEST-3"].flatMap((event, i) => [
      item(event, 320 + i * 160, 740), item("OM/FM", 280 + i * 160, 720), item("OW/WT", 360 + i * 160, 720),
    ])];
}
const page = [...table(), item("SAMPLE THEORY", 20, 680), item("(CS303)", 20, 665),
  item("7/15", 600, 672), item("7/15", 680, 672),
  item("13/25", 760, 672), item("13/25", 840, 672),
  item("21.5/35", 920, 672), item("21.5/35", 1000, 672),
  item("SAMPLE LAB", 20, 640), item("(CS201)", 20, 625),
  item("0/15", 280, 632), item("0/15", 360, 632),
  item("AB/15", 440, 632), item("0/15", 520, 632)];

test("event-wise report recovers all theory/practical events, fractional/zero/absent marks, ignoring weightage", () => {
  const rows = parseMarksReport([page, [...table(), item("OTHER COURSE", 20, 680), item("(CS999)", 20, 665), item("9/15", 600, 672)]], "2026ODDSEM");
  assert.deepEqual(rows.map(({ subjectcode, eventcode, obtainedmarks, fullmarks }) => [subjectcode, eventcode, obtainedmarks, fullmarks]), [
    ["CS303", "TEST-1", 7, 15], ["CS303", "TEST-2", 13, 25], ["CS303", "TEST-3", 21.5, 35],
    ["CS201", "P-1", 0, 15], ["CS201", "P-2", "AB", 15], ["CS999", "TEST-1", 9, 15],
  ]);
  assert.equal(rows[0].subjectdesc, "SAMPLE THEORY");
  assert.deepEqual(parseMarksReport([table()], "2026ODDSEM"), []);
  assert.throws(() => parseMarksReport([page], "2026EVESEM"), { code: "INVALID_RESPONSE" });
  assert.throws(() => parseMarksReport([[item("Registration Code: 2026ODDSEM", 0, 0)]], "2026ODDSEM"), { code: "INVALID_RESPONSE" });
  assert.deepEqual(parseMarksReport([[item("Registration Code: 2026ODDSEM", 0, 0)]], "2026ODDSEM", { allowEmpty: true }), []);
  assert.deepEqual(parseMarksReport([[item("Subject Marks(Event Wise)", 0, 0)]], "2026ODDSEM", { allowEmpty: true }), []);
  assert.throws(() => parseMarksReport([[]], "2026ODDSEM", { allowEmpty: true }), { code: "INVALID_RESPONSE" });
  assert.throws(() => parseMarksReport([[item("OM/FM", 0, 0)]], "2026ODDSEM", { allowEmpty: true }), { code: "INVALID_RESPONSE" });
  assert.throws(() => parseMarksReport([[item("Registration Code: 2026EVESEM", 0, 0)]], "2026ODDSEM", { allowEmpty: true }), { code: "INVALID_RESPONSE" });
});

test("report parser stitches wrapped two-line OM/FM cells and skips dash columns", () => {
  const headers = [
    item("Registration Code: 2026EVESEM", 20, 800),
    ...["P-2", "TEST-1", "TEST-3", "ASS", "TEST-2", "P-1"].flatMap((event, i) => [
      item(event, 320 + i * 160, 740),
      item("OM/FM", 280 + i * 160, 720),
      item("OW/WT", 360 + i * 160, 720),
    ]),
  ];
  const wrappedPage = [
    ...headers,
    item("COMPUTER ORGANISATION", 20, 690),
    item("AND ARCHITECTURE", 20, 675),
    item("(CS107)", 20, 660),
    item("11.0/", 440, 682),
    item("15.0", 440, 670),
    item("11.0/15.0", 520, 676),
    item("13.0/", 600, 682),
    item("35.0", 600, 670),
    item("13.0/35.0", 680, 676),
    item("-", 760, 676),
    item("-", 840, 676),
    item("17.0/", 920, 682),
    item("25.0", 920, 670),
    item("17.0/25.0", 1000, 676),
    item("ALGORITHMS LAB", 20, 640),
    item("(CS207)", 20, 625),
    item("11.0/", 280, 638),
    item("15.0", 280, 628),
    item("11.0/15.0", 360, 632),
    item("14.0/", 1080, 638),
    item("15.0", 1080, 628),
    item("14.0/15.0", 1160, 632),
  ];
  const rows = parseMarksReport([wrappedPage], "2026EVESEM");
  assert.deepEqual(
    rows.map(({ subjectcode, eventcode, obtainedmarks, fullmarks }) => [subjectcode, eventcode, obtainedmarks, fullmarks]),
    [
      ["CS107", "TEST-1", 11, 15],
      ["CS107", "TEST-3", 13, 35],
      ["CS107", "TEST-2", 17, 25],
      ["CS207", "P-2", 11, 15],
      ["CS207", "P-1", 14, 15],
    ],
  );
});

test("report read uses the selected semester; fresh JSON corrections override report scores", async () => {
  let seen;
  const client = {
    getReport: async (path) => { seen = path; return new Uint8Array([1, 2]); },
    post: async () => ({ response: { viewmarksbystudent: [{ subjectcode: "CS303", eventcode: "T2", obtainedmarks: 14, fullmarks: 25 }] } }),
  };
  const readPdfText = async (bytes) => { assert.deepEqual([...bytes], [1, 2]); return [page]; };
  const params = { registrationid: "sem1", registrationcode: "2026ODDSEM", readPdfText };
  const result = await getMarks(client, { instituteid: "i1" }, params);
  assert.equal(seen, "/studentsexamview/printstudent-exammarks/i1/sem1/2026ODDSEM");
  assert.equal(result.historyRecovered, true);
  assert.equal(result.rows.filter((row) => row.subjectcode === "CS303").length, 3);
  assert.equal(result.rows.find((row) => row.eventcode === "T2").obtainedmarks, 14);
  await assert.rejects(() => getMarksReport(client, { instituteid: "../other" }, params), { code: "INVALID_RESPONSE" });
  client.getReport = async () => { throw new Error("Unavailable"); };
  const partial = await getMarks(client, { instituteid: "i1" }, params);
  assert.equal(partial.historyRecovered, false);
  assert.equal(partial.rows[0].obtainedmarks, 14);
  assert.match(partial.historyError, /could not be recovered/);
});

for (const step of ["report request", "PDF decoding", "marks table matching"]) {
  test(`partial marks identify a failed ${step} without exposing report or account data`, async () => {
    const failure = new Error("private report data and authorization");
    const t2 = { subjectcode: "CS303", eventcode: "TEST-2", obtainedmarks: 13, fullmarks: 25 };
    const client = {
      post: async () => ({ response: { viewmarksbystudent: [t2] } }),
      getReport: async () => {
        if (step === "report request") throw failure;
        return new Uint8Array([1, 2]);
      },
    };
    const result = await getMarks(client, { instituteid: "i1" }, {
      registrationid: "sem1", registrationcode: "2026ODDSEM",
      readPdfText: async () => {
        if (step === "PDF decoding") throw failure;
        return [[]];
      },
    });
    assert.equal(result.historyRecovered, false);
    assert.deepEqual(result.rows, [t2]);
    assert.equal(result.historyError, `Earlier exam marks could not be recovered from the portal's report. Please retry. Failed step: ${step}.`);
  });
}

test("getMarks skips report PDF for empty future semesters while setting historyRecovered: true", async () => {
  for (const selection of [
    { registrationid: "sem-future", registrationcode: "2099EVESEM" },
    { registrationid: "sem-future-desc", registrationdesc: "2099EVESEM" },
    { registrationid: "sem-future-blank", registrationcode: "", registrationdesc: "2099ODDSEM" },
  ]) {
    let reportCalls = 0;
    let pdfReads = 0;
    const client = {
      post: async () => ({
        response: {
          viewmarksbystudent: [],
          fullMarksFlag: "Y",
          passingMarksFlag: "N",
          weightageMarksFlag: "N",
          obtainedweightagemarksflag: "N",
        },
      }),
      getReport: async () => {
        reportCalls++;
        return new Uint8Array([1, 2]);
      },
    };
    const result = await getMarks(client, { instituteid: "i1", companyid: "c1" }, {
      ...selection,
      readPdfText: async () => {
        pdfReads++;
        return [page];
      },
    });
    assert.equal(reportCalls, 0);
    assert.equal(pdfReads, 0);
    assert.deepEqual(result.rows, []);
    assert.equal(result.historyRecovered, true);
    assert.equal("historyError" in result, false);
    assert.equal(result.fullMarksFlag, "Y");
  }
});

test("getMarks still fetches report PDF when future semester already has JSON rows or when semester is not future", async () => {
  const row = { subjectcode: "CS303", eventcode: "TEST-2", obtainedmarks: 14, fullmarks: 25 };
  let futureReportCalls = 0;
  const futureClient = {
    post: async () => ({ response: { viewmarksbystudent: [row] } }),
    getReport: async () => {
      futureReportCalls++;
      return new Uint8Array([1, 2]);
    },
  };
  const futurePopulated = await getMarks(futureClient, { instituteid: "i1" }, {
    registrationid: "sem-future",
    registrationcode: "2099EVESEM",
    readPdfText: async () => [[...table("2099EVESEM"), item("SAMPLE THEORY", 20, 680), item("(CS303)", 20, 665), item("7/15", 600, 672)]],
  });
  assert.equal(futureReportCalls, 1);
  assert.equal(futurePopulated.historyRecovered, true);
  assert.equal(futurePopulated.rows.length, 2);

  let nonFutureReportCalls = 0;
  const nonFutureClient = {
    post: async () => ({ response: { viewmarksbystudent: [] } }),
    getReport: async () => {
      nonFutureReportCalls++;
      return new Uint8Array([1, 2]);
    },
  };
  const nonFutureEmpty = await getMarks(nonFutureClient, { instituteid: "i1" }, {
    registrationid: "sem-curr",
    registrationcode: "2026ODDSEM",
    readPdfText: async () => [page],
  });
  assert.equal(nonFutureReportCalls, 1);
  assert.equal(nonFutureEmpty.historyRecovered, true);
  assert.equal(nonFutureEmpty.rows.length, 5);

  nonFutureClient.getReport = async () => {
    nonFutureReportCalls++;
    throw new Error("PDF unavailable");
  };
  const nonFutureFailed = await getMarks(nonFutureClient, { instituteid: "i1" }, {
    registrationid: "sem-curr",
    registrationcode: "2026ODDSEM",
    readPdfText: async () => [page],
  });
  assert.equal(nonFutureReportCalls, 2);
  assert.equal(nonFutureFailed.historyRecovered, false);
  assert.match(nonFutureFailed.historyError, /Failed step: report request/);
});

test("getMarks confirms a tableless report with no registration label via fallback decoder when JSON is empty, and rejects it when JSON has rows, code mismatches, or text is blank", async () => {
  let fallbackCalls = 0;
  let pagesToReturn = [[item("Subject Marks(Event Wise)", 20, 800)]];
  const readPdfText = Object.assign(async () => pagesToReturn, {
    async fallback() {
      fallbackCalls++;
      return pagesToReturn;
    },
  });
  const emptyClient = {
    post: async () => ({ response: { viewmarksbystudent: [] } }),
    getReport: async () => new Uint8Array([1, 2]),
  };
  const empty = await getMarks(emptyClient, { instituteid: "i1" }, {
    registrationid: "sem-new", registrationcode: "2027EVESEM", readPdfText,
  });
  assert.equal(fallbackCalls, 1);
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.historyRecovered, true);
  assert.equal("historyError" in empty, false);

  const row = { subjectcode: "CS303", eventcode: "TEST-1", obtainedmarks: 10, fullmarks: 15 };
  const populatedClient = {
    post: async () => ({ response: { viewmarksbystudent: [row] } }),
    getReport: async () => new Uint8Array([1, 2]),
  };
  const broken = await getMarks(populatedClient, { instituteid: "i1" }, {
    registrationid: "sem-new", registrationcode: "2027EVESEM", readPdfText,
  });
  assert.equal(fallbackCalls, 2);
  assert.equal(broken.historyRecovered, false);
  assert.deepEqual(broken.rows, [row]);
  assert.match(broken.historyError, /Failed step: marks table matching/);

  pagesToReturn = [[item("Registration Code: 2027EVESEM", 20, 780)]];
  const wrongCode = await getMarks(emptyClient, { instituteid: "i1" }, {
    registrationid: "sem-new", registrationcode: "2026ODDSEM", readPdfText,
  });
  assert.equal(fallbackCalls, 3);
  assert.equal(wrongCode.historyRecovered, false);
  assert.match(wrongCode.historyError, /Failed step: marks table matching/);

  pagesToReturn = [[]];
  const blankPdf = await getMarks(emptyClient, { instituteid: "i1" }, {
    registrationid: "sem-new", registrationcode: "2027EVESEM", readPdfText,
  });
  assert.equal(fallbackCalls, 4);
  assert.equal(blankPdf.historyRecovered, false);
  assert.match(blankPdf.historyError, /Failed step: marks table matching/);
});

test("getMarks returns detail without historyRecovered when readPdfText is omitted", async () => {
  let reportCalls = 0;
  const client = {
    post: async () => ({ response: { viewmarksbystudent: [], fullMarksFlag: "Y" } }),
    getReport: async () => {
      reportCalls++;
      return new Uint8Array([1, 2]);
    },
  };
  const result = await getMarks(client, { instituteid: "i1", companyid: "c1" }, {
    registrationid: "sem-future",
    registrationcode: "2099EVESEM",
  });
  assert.equal(reportCalls, 0);
  assert.deepEqual(result.rows, []);
  assert.equal(result.fullMarksFlag, "Y");
  assert.equal("historyRecovered" in result, false);
  assert.equal("historyError" in result, false);
});

test("cancelling a pending marks report never publishes a completed partial result", async () => {
  const controller = new AbortController();
  const rows = [{ subjectcode: "CS303", eventcode: "T2", obtainedmarks: 14, fullmarks: 25 }];
  const previews = [];
  let cancelReport;
  const reportCancelled = new Promise((_, reject) => {
    cancelReport = () => {
      controller.abort();
      reject(controller.signal.reason);
    };
  });
  const client = {
    post: async (_, body, { signal }) => {
      assert.equal(signal, controller.signal);
      return { response: { viewmarksbystudent: rows } };
    },
    getReport: async (_, { signal }) => {
      assert.equal(signal.aborted, false);
      return reportCancelled;
    },
  };
  await assert.rejects(getMarks(client, { instituteid: "i1" }, {
    registrationid: "sem1", registrationcode: "2026ODDSEM",
    signal: controller.signal,
    onRows: (preview) => {
      previews.push(preview);
      cancelReport();
    },
    readPdfText: () => assert.fail("should not decode"),
  }), { name: "AbortError" });
  assert.deepEqual(previews, [{ registrationid: "sem1", rows }]);
});

test("marks previews respect cancellation in webviews without throwIfAborted", async () => {
  const client = { post: async () => ({ response: { viewmarksbystudent: [{ subjectcode: "CS303" }] } }) };
  await assert.rejects(getMarks(client, { instituteid: "i1" }, {
    registrationid: "sem1", registrationcode: "2026ODDSEM", signal: { aborted: true },
    onRows: () => assert.fail("should not preview"),
    readPdfText: () => assert.fail("should not decode"),
  }), { name: "AbortError" });
});
