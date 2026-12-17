import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getSubjectAttendanceAll } from "../src/features.js";

describe("attendanceComponents", () => {
  it("getSubjectAttendanceAll fans out over L/T/P components", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        return { response: { summary: [] } };
      },
    };
    const row = {
      subjectid: "s1", subjectcode: "SC1", individualsubjectcode: "ISC1",
      Lsubjectcomponentid: "c1,c2", Tsubjectcomponentid: "", Psubjectcomponentid: "c3",
    };
    const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
    assert.deepEqual(Object.keys(out).sort(), ["L", "P"]);
    assert.deepEqual(calls[0][1].cmpidkey, [{ subjectcomponentid: "c1" }, { subjectcomponentid: "c2" }]);
    assert.equal(calls[0][1].subjectcode, "ISC1");
  });

  it("retries only failed components of the exact attendance snapshot", async () => {
    const calls = [];
    let failTutorial = true;
    const fake = { async post(endpoint, payload) {
      const type = payload.cmpidkey[0].subjectcomponentid;
      calls.push(type);
      if (type === "t" && failTutorial) throw new Error("tutorial unavailable");
      return { response: { summary: [{ present: "Y" }] } };
    } };
    const session = { username: "student", instituteid: "i1", token: "token" };
    const row = { subjectid: "s1", Lsubjectcomponentid: "l", Tsubjectcomponentid: "t", Lpercentage: 80 };
    const base = { registrationid: "r1", registrationcode: "RC1" };
    const completed = new Map();
    const read = () => getSubjectAttendanceAll(fake, session, row, base, "current", { completed });
    await assert.rejects(read(), /tutorial unavailable/);
    failTutorial = false;
    const result = await read();
    assert.deepEqual(Object.keys(result).sort(), ["L", "T"]);
    assert.deepEqual(calls, ["l", "t", "t"], "successful lecture must survive tutorial retry");
    assert.deepEqual([...completed.keys()].sort(), ["L", "T"]);
    // A new snapshot gets a new checkpoint from the caller.
    await getSubjectAttendanceAll(fake, session, { ...row, Lpercentage: 90 }, base, "current", { completed: new Map() });
    assert.deepEqual(calls.slice(-2), ["l", "t"]);
  });

  it("getSubjectAttendanceAll handles NO Attendance Found as empty summary", async () => {
    const fake = {
      async post() {
        const err = new Error("NO Attendance Found");
        err.errors = ["NO Attendance Found"];
        throw err;
      },
    };
    const row = {
      subjectid: "s1", subjectcode: "SC1",
      Lsubjectcomponentid: "c1",
    };
    const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
    assert.deepEqual(out, { L: { summary: [] } });
  });

  for (const msg of [
    "No Data Found", "No Record Found", "No data exist", "no attendance detail found",
    "Record Not Found", "Data Not Found", "Attendance Not Found", "No Records Found",
  ]) {
    it(`getSubjectAttendanceAll handles "${msg}" as empty summary`, async () => {
      const fake = {
        async post() {
          const err = new Error(msg);
          err.errors = [msg];
          throw err;
        },
      };
      const row = {
        subjectid: "s1", subjectcode: "SC1",
        Lsubjectcomponentid: "c1",
      };
      const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
      assert.deepEqual(out, { L: { summary: [] } });
    });
  }

  it("getSubjectAttendanceAll reads components with unknown percentages", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        return { response: { summary: [{ present: "Y" }] } };
      },
    };
    const row = {
      subjectid: "s1",
      subjectcode: "SC1",
      Lsubjectcomponentid: "c_lec",
      Lpercentage: 85,
      Tsubjectcomponentid: "c_tut",
      Tpercentage: null,
    };
    const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
    assert.equal(calls.length, 2);
    assert.deepEqual(out.L, { summary: [{ present: "Y" }] });
    assert.deepEqual(out.T, { summary: [{ present: "Y" }] });
  });

  it("getSubjectAttendanceAll does not infer component totals from the subject total", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        return { response: { summary: [] } };
      },
    };
    const row = {
      subjectid: "s1",
      subjectcode: "SC1",
      totalclass: 0,
      totalpresent: 0,
      Lsubjectcomponentid: "c_lec",
      Lpercentage: 0,
      Tsubjectcomponentid: "c_tut",
      Tpercentage: 0,
    };
    const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
    assert.equal(calls.length, 2);
    assert.deepEqual(out.L, { summary: [] });
    assert.deepEqual(out.T, { summary: [] });
  });

  it("getSubjectAttendanceAll does not infer an empty tutorial from lecture totals", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        return { response: { summary: [{ present: "Y" }] } };
      },
    };
    const row = {
      subjectid: "s1",
      subjectcode: "SC1",
      totalclass: 20,
      totalpresent: 17,
      Lsubjectcomponentid: "c_lec",
      Ltotalclass: 20,
      Ltotalpresent: 17,
      Lpercentage: 85,
      Tsubjectcomponentid: "c_tut",
    };
    const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
    assert.equal(calls.length, 2);
    assert.deepEqual(out.L, { summary: [{ present: "Y" }] });
    assert.deepEqual(out.T, { summary: [{ present: "Y" }] });
  });

  it("getSubjectAttendanceAll reads unknown totals even when percentages are blank", async () => {
    for (const emptyPct of ["", "-", " — ", "N/A", null]) {
      const calls = [];
      const fake = {
        async post(endpoint, payload) {
          calls.push([endpoint, payload]);
          return { response: { summary: [{ present: "Y" }] } };
        },
      };
      const row = {
        subjectid: "s1",
        subjectcode: "SC1",
        Lsubjectcomponentid: "c_lec",
        Lpercentage: 85,
        Tsubjectcomponentid: "c_tut",
        Tpercentage: emptyPct,
      };
      const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
      assert.equal(calls.length, 2, `unknown Tpercentage ${JSON.stringify(emptyPct)} is not zero classes`);
      assert.deepEqual(out.L, { summary: [{ present: "Y" }] });
      assert.deepEqual(out.T, { summary: [{ present: "Y" }] });
    }
  });

  it("getSubjectAttendanceAll skips network POST when component ID is 0 or null string", async () => {
    for (const invalidId of ["0", "null", "undefined", "  "]) {
      const calls = [];
      const fake = {
        async post(endpoint, payload) {
          calls.push([endpoint, payload]);
          return { response: { summary: [{ present: "Y" }] } };
        },
      };
      const row = {
        subjectid: "s1",
        subjectcode: "SC1",
        Lsubjectcomponentid: "c_lec",
        Lpercentage: 85,
        Tsubjectcomponentid: invalidId,
      };
      const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
      assert.equal(calls.length, 1, `skips T when Tsubjectcomponentid is ${JSON.stringify(invalidId)}`);
      assert.deepEqual(out.L, { summary: [{ present: "Y" }] });
      assert.deepEqual(out.T, { summary: [] });
    }
  });

  it("getSubjectAttendanceAll skips network POST when row explicitly reports 0 classes for a component", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        return { response: { summary: [{ present: "Y" }] } };
      },
    };
    const row = {
      subjectid: "s1",
      subjectcode: "SC1",
      Lsubjectcomponentid: "c_lec",
      Ltotalclass: 12,
      Ltotalpresent: 10,
      Lpercentage: 83.3,
      Tsubjectcomponentid: "c_tut",
      Ttotalclass: 0,
      Ttotalpresent: 0,
      Tpercentage: 0,
    };
    const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
    assert.equal(calls.length, 1, "only fetches L component, skipping 0-class T component");
    assert.deepEqual(out.L, { summary: [{ present: "Y" }] });
    assert.deepEqual(out.T, { summary: [] });
  });

  it("getSubjectAttendanceAll does not infer empty practicals from L/T totals", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        return { response: { summary: [{ present: "Y" }] } };
      },
    };
    const row = {
      subjectid: "s1",
      subjectcode: "SC1",
      totalclass: 30,
      totalpresent: 25,
      Lsubjectcomponentid: "c_lec",
      Ltotalclass: 20,
      Tsubjectcomponentid: "c_tut",
      Ttotalclass: 10,
      Psubjectcomponentid: "c_prac",
    };
    const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
    assert.equal(calls.length, 3);
    assert.deepEqual(out.P, { summary: [{ present: "Y" }] });
  });

  it("getSubjectAttendanceAll does not skip component if totalpresent > 0 or percentage > 0 even if totalclass is 0", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        return { response: { summary: [{ present: "Y" }] } };
      },
    };
    const row = {
      subjectid: "s1",
      subjectcode: "SC1",
      Lsubjectcomponentid: "c_lec",
      Ltotalclass: 0,
      Ltotalpresent: 1, // skewed or corrupted: classes attended > 0
      Lpercentage: 0,
      Tsubjectcomponentid: "c_tut",
      Ttotalclass: 0,
      Ttotalpresent: 0,
      Tpercentage: "25.0%", // skewed: percentage > 0
    };
    const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
    assert.equal(calls.length, 2, "does not skip L (present > 0) or T (percentage > 0)");
    assert.deepEqual(out.L, { summary: [{ present: "Y" }] });
    assert.deepEqual(out.T, { summary: [{ present: "Y" }] });
  });

  it("getSubjectAttendanceAll rejects if any component fails with an unexpected error even if another succeeds", async () => {
    const fake = {
      async post(endpoint, payload) {
        if (payload.cmpidkey?.[0]?.subjectcomponentid === "c_tut") {
          return { response: { summary: [{ present: "Y" }] } };
        }
        const err = new Error("Database query failed");
        err.status = 500;
        throw err;
      },
    };
    const row = {
      subjectid: "s1", subjectcode: "SC1",
      Lsubjectcomponentid: "c_lec",
      Tsubjectcomponentid: "c_tut",
    };
    await assert.rejects(
      getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" }),
      /Database query failed/
    );
  });

  for (const failure of [
    { code: "NETWORK_ERROR" }, { code: "REQUEST_TIMEOUT" },
    { status: 502 }, { status: 504 }, { status: 500 }, { status: 401 },
  ]) it(`getSubjectAttendanceAll leaves ${JSON.stringify(failure)} retries to the caller`, async () => {
    let calls = 0;
    const error = Object.assign(new Error("Unavailable"), failure);
    const fake = { async post() { calls++; throw error; } };
    const row = { subjectid: "s1", subjectcode: "SC1", Lsubjectcomponentid: "c_lec" };
    const read = () => getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" });
    await assert.rejects(read, (err) => err === error);
    assert.equal(calls, 1);
    fake.post = async () => { calls++; return { response: { summary: [] } }; };
    assert.deepEqual(await read(), { L: { summary: [] } });
    assert.equal(calls, 2);
  });

  it("getSubjectAttendanceAll previous branch hits mirrored endpoint", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        return { response: { summary: [] } };
      },
    };
    const row = { subjectid: "s1", subjectcode: "SC1", Psubjectcomponentid: "c9" };
    const out = await getSubjectAttendanceAll(fake, { instituteid: "i1" }, row, { registrationid: "r1", registrationcode: "RC1" }, "previous");
    assert.deepEqual(Object.keys(out), ["P"]);
    assert.ok(calls.every(([e]) => e.endsWith("getpreviousstudentsubjectpersentage")));
  });

  it("fetchSubjectAttendance current branch posts percentage endpoint", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return { response: { summary: [] } };
      },
    };
    const { fetchSubjectAttendance } = await import("../src/features.js");
    await fetchSubjectAttendance(fake, { instituteid: "i1" }, "current", {
      subjectid: "s1", registrationid: "r1", components: "c1,c2",
      subjectcode: "SC1", registrationcode: "RC1",
    });
    assert.deepEqual(seen, [
      "/StudentClassAttendance/getstudentsubjectpersentage",
      { instituteid: "i1", subjectid: "s1", registrationid: "r1", cmpidkey: [{ subjectcomponentid: "c1" }, { subjectcomponentid: "c2" }], subjectcode: "SC1", registrationcode: "RC1" },
    ]);
  });
});

describe("verified combined attendance", () => {
  const row = {
    Lsubjectcomponentid: "l", Ltotalclass: "2", Ltotalpresent: "1",
    Tsubjectcomponentid: "t", Ttotalclass: 1, Ttotalpresent: 1,
    Psubjectcomponentid: "p", Ptotalclass: 1, Ptotalpresent: 0,
  };
  const list = [
    { classtype: "Lecture", present: "Y" }, { classtype: "Tutorial", present: "Present" },
    { classtype: "L", present: "N" }, { classtype: "P", present: "Absent" },
  ];

  it("reconstructs three independently reusable histories from one verified response", async () => {
    const calls = [];
    const completed = new Map();
    const client = { async post(path, payload) {
      calls.push(payload.cmpidkey.map(c => c.subjectcomponentid));
      return { response: { studentAttdsummarylist: list } };
    } };
    const data = await getSubjectAttendanceAll(client, {}, row, {}, "current", { completed });
    assert.deepEqual(calls, [["l", "p", "t"]]);
    assert.deepEqual(data.L.studentAttdsummarylist, [list[0], list[2]]);
    assert.deepEqual(data.T.studentAttdsummarylist, [list[1]]);
    assert.deepEqual(data.P.studentAttdsummarylist, [list[3]]);
    assert.deepEqual(Object.fromEntries(completed), data);
  });

  it("falls back to single reads before publishing an ambiguous or inconsistent split", async () => {
    for (const change of [{ classtype: "?" }, { present: "N" }, { present: null, attendancestatus: "Current" }]) {
      const calls = [];
      const client = { async post(path, { cmpidkey }) {
        calls.push(cmpidkey.length);
        const logs = cmpidkey.length > 1 ? [{ ...list[0], ...change }, ...list.slice(1)] : [];
        return { response: { studentAttdsummarylist: logs } };
      } };
      const data = await getSubjectAttendanceAll(client, {}, row, {});
      assert.deepEqual(calls, [3, 1, 1, 1]);
      assert.deepEqual(data.L.studentAttdsummarylist, []);
    }
  });

  it("never fans out on an outage or rate limit", async () => {
    for (const status of [401, 429, 503]) {
      let reads = 0, outages = 0;
      const client = { post: async () => { reads++; throw Object.assign(new Error("Unavailable"), { status }); } };
      await assert.rejects(getSubjectAttendanceAll(client, {}, row, {}, "current", {
        onUnavailable: () => outages++,
      }), { status });
      assert.equal(reads, 1);
      assert.equal(outages, 1);
    }
  });
});
