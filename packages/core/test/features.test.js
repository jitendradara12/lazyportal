import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getMarksSemesters, getMarks, getExamSemesters, getExamEvents, getExamSchedule, getGradeRegistrations, getGradeCard, getFacultyRegistrations, getFaculties } from "../src/features.js";

describe("features", () => {
  it("getExamSemesters posts encrypted clientid+instituteid", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return { response: { semesterCodeinfo: { semestercode: [{ registrationid: "r1" }] } } };
      },
    };
    const sems = await getExamSemesters(fake, { clientid: "c", instituteid: "i1" });
    assert.deepEqual(seen, [
      "/studentcommonsontroller/getsemestercode-withstudentexamevents",
      { clientid: "c", instituteid: "i1" },
    ]);
    assert.equal(sems.length, 1);
  });

  it("getExamEvents keeps the backend registationid typo", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return { response: { eventcode: { examevent: [{ exameventid: "e1" }] } } };
      },
    };
    const events = await getExamEvents(fake, { instituteid: "i1" }, { registrationid: "r1" });
    assert.deepEqual(seen, [
      "/studentcommonsontroller/getstudentexamevents",
      { instituteid: "i1", registationid: "r1" },
    ]);
    assert.equal(events.length, 1);
  });

  it("getExamSchedule posts registrationid+exameventid", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return { response: { subjectinfo: [{ subjectdesc: "Math" }] } };
      },
    };
    const rows = await getExamSchedule(fake, { instituteid: "i1" }, { registrationid: "r1", exameventid: "e1" });
    assert.deepEqual(seen, [
      "/studentsttattview/getstudent-examschedule",
      { instituteid: "i1", registrationid: "r1", exameventid: "e1" },
    ]);
    assert.equal(rows.length, 1);
  });

  it("getFacultyRegistrations empty list means no detail call", async () => {
    const fake = {
      async post(endpoint) {
        if (endpoint.endsWith("getregistrationList")) return { response: { registrations: [] } };
        throw new Error("should not be called");
      },
    };
    assert.deepEqual(await getFacultyRegistrations(fake, { instituteid: "i1" }), []);
  });

  it("leaf getters pass through their endpoints", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push(endpoint);
        return { response: { studentattendancelist: [] } };
      },
      async postRaw(endpoint) {
        calls.push(endpoint);
        return { response: { semlist: [] } };
      },
    };
    const { getAttendanceRegistrations: reg, getAttendanceDetail: det, getGradeStudentInfo: gsi,
      getGradeRegistrations: gr, getGradeCard: gc, getFacultyRegistrations: fr, getFaculties: fac } =
      await import("../src/features.js");
    await reg(fake, { instituteid: "i1" });
    await det(fake, { instituteid: "i1" }, { stynumber: "s", registrationid: "r", registrationcode: "c" });
    await gsi(fake, { instituteid: "i1" });
    await gr(fake, { instituteid: "i1" });
    await gc(fake, { instituteid: "i1" }, { registrationid: "r", branchid: "b", programid: "p" });
    await fr(fake, { instituteid: "i1" });
    await fac(fake, { instituteid: "i1" }, { registrationid: "r" });
    for (const e of [
      "/StudentClassAttendance/getstudentInforegistrationforattendence",
      "/StudentClassAttendance/getstudentattendancedetail",
      "/studentgradecard/getstudentinfo",
      "/studentgradecard/getregistrationList",
      "/studentgradecard/showstudentgradecard",
      "/reqsubfaculty/getregistrationList",
      "/reqsubfaculty/getfaculties",
    ]) assert.ok(calls.includes(e), e);
  });

  it("normalizes unexpected non-array shapes to arrays across exam, marks, grades, and faculty reads", async () => {
    const fake = {
      async post() {
        return {
          response: {
            semesterCodeinfo: { semestercode: { notAnArray: true } },
            eventcode: { examevent: "invalid-string" },
            subjectinfo: null,
            semestercode: 12345,
            registrations: { single: "obj" },
            gradecard: null,
            viewmarksbystudent: { bad: true },
          },
        };
      },
    };
    const session = { clientid: "c1", instituteid: "i1", companyid: "co1" };
    assert.deepEqual(await getExamSemesters(fake, session), []);
    assert.deepEqual(await getExamEvents(fake, session, { registrationid: "r1" }), []);
    assert.deepEqual(await getExamSchedule(fake, session, { registrationid: "r1", exameventid: "e1" }), []);
    assert.deepEqual(await getMarksSemesters(fake, session), []);
    assert.deepEqual((await getMarks(fake, session, { registrationid: "r1", registrationcode: "c1" })).rows, []);
    assert.deepEqual(await getGradeRegistrations(fake, session), []);
    assert.deepEqual(await getGradeCard(fake, session, { registrationid: "r", branchid: "b", programid: "p" }), []);
    assert.deepEqual(await getFacultyRegistrations(fake, session), []);
    const facultyRes = await getFaculties(fake, session, { registrationid: "r" });
    assert.deepEqual(facultyRes.rows, []);

    const fallbackFake = {
      async post() {
        return { response: { registrations: { single: "obj" }, registrationList: [{ registrationid: "r2" }] } };
      },
    };
    assert.deepEqual(await getFacultyRegistrations(fallbackFake, session), [{ registrationid: "r2" }]);
  });
});
