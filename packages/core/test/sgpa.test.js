import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getSgpaStudentInfo, getSgpaCurrentSem, getSgpaSemesters, getSgpaDetail, getSgpaLatest } from "../src/features.js";

describe("sgpa", () => {
  it("getSgpaStudentInfo posts instituteid and returns studentInfo[0]", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return { response: { studentInfo: [{ studentid: "s1", stynumber: "4" }] } };
      },
    };
    const student = await getSgpaStudentInfo(fake, { instituteid: "i1" });
    assert.deepEqual(seen, ["/studentsgpacgpa/loadData", { instituteid: "i1" }]);
    assert.equal(student.studentid, "s1");
  });

  it("getSgpaCurrentSem posts instituteid/studentid/name/enrollmentno", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return { response: { studentlov: { currentsemester: "4" } } };
      },
    };
    const sem = await getSgpaCurrentSem(fake, { instituteid: "i1" }, { studentid: "s1", name: "N", enrollmentno: "E1" });
    assert.deepEqual(seen, [
      "/studentsgpacgpa/checkIfstudentmasterexist",
      { instituteid: "i1", studentid: "s1", name: "N", enrollmentno: "E1" },
    ]);
    assert.equal(sem, "4");
  });

  it("getSgpaSemesters posts instituteid/studentid/stynumber and returns semesterList", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return { response: { semesterList: [{ stynumber: "4", sgpa: "8.5" }] } };
      },
    };
    const rows = await getSgpaSemesters(fake, { instituteid: "i1" }, { studentid: "s1", stynumber: "4" });
    assert.deepEqual(seen, [
      "/studentsgpacgpa/getallsemesterdata",
      { instituteid: "i1", studentid: "s1", stynumber: "4" },
    ]);
    assert.equal(rows.length, 1);
  });

  it("getSgpaDetail posts instituteid/studentid/stynumber and returns response", async () => {
    let seen;
    const fake = {
      async post(endpoint, payload) {
        seen = [endpoint, payload];
        return { response: { semesterList: [{ subjectcode: "S1" }] } };
      },
    };
    const res = await getSgpaDetail(fake, { instituteid: "i1" }, { studentid: "s1", stynumber: "4" });
    assert.deepEqual(seen, [
      "/studentsgpacgpa/getallsemesterdatadetail",
      { instituteid: "i1", studentid: "s1", stynumber: "4" },
    ]);
    assert.equal(res.semesterList.length, 1);
  });

  it("getSgpaLatest chains loadData -> checkexist -> semester list", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        if (endpoint.endsWith("/loadData")) {
          return { response: { studentInfo: [{ studentid: "s1", name: "N", enrollmentno: "E1", stynumber: "3" }] } };
        }
        if (endpoint.endsWith("checkIfstudentmasterexist")) {
          return { response: { studentlov: { currentsemester: "4" } } };
        }
        return { response: { semesterList: [{ stynumber: "4", sgpa: "8.5" }] } };
      },
    };
    const out = await getSgpaLatest(fake, { instituteid: "i1" });
    assert.equal(out.currentsem, "4");
    assert.equal(out.semesters.length, 1);
    assert.deepEqual(calls[2][1], { instituteid: "i1", studentid: "s1", stynumber: "4" });
  });

  it("getSgpaLatest returns empty semesters when no student", async () => {
    const fake = {
      async post(endpoint) {
        if (endpoint.endsWith("/loadData")) return { response: { studentInfo: [] } };
        throw new Error("should not be called");
      },
    };
    const out = await getSgpaLatest(fake, { instituteid: "i1" });
    assert.deepEqual(out.semesters, []);
  });

  it("getSgpaLatest falls back to stynumber when currentsemester is null", async () => {
    const calls = [];
    const fake = {
      async post(endpoint, payload) {
        calls.push([endpoint, payload]);
        if (endpoint.endsWith("/loadData")) {
          return { response: { studentInfo: [{ studentid: "s1", name: "N", enrollmentno: "E1", stynumber: "3" }] } };
        }
        if (endpoint.endsWith("checkIfstudentmasterexist")) {
          return { response: { studentlov: { currentsemester: null } } };
        }
        return { response: { semesterList: [{ stynumber: "3" }] } };
      },
    };
    const out = await getSgpaLatest(fake, { instituteid: "i1" });
    assert.equal(out.currentsem, "3");
    assert.deepEqual(calls[2][1], { instituteid: "i1", studentid: "s1", stynumber: "3" });
  });

  it("rejects changed records while accepting explicit empty lists", async () => {
    for (const semesterList of [null, undefined, {}, [null], [{ other: 2 }]]) {
      const fake = { post: async () => ({ response: { semesterList } }) };
      await assert.rejects(getSgpaSemesters(fake, {}, {}), { code: "INVALID_RESPONSE" });
    }
    assert.deepEqual(await getSgpaSemesters({ post: async () => ({ response: { semesterList: [] } }) }, {}, {}), []);
  });

  it("getSgpaSemesters rethrows AbortError without swallowing it", async () => {
    const fake = {
      async post() {
        const err = new Error("This operation was aborted");
        err.name = "AbortError";
        err.status = 500;
        throw err;
      },
    };
    await assert.rejects(
      () => getSgpaSemesters(fake, { instituteid: "i1" }, { studentid: "s1", stynumber: "4" }),
      (err) => err?.name === "AbortError"
    );
  });

  it("getSgpaSemesters rethrows non-500 non-SQL errors (e.g. 401)", async () => {
    const fake = {
      async post() {
        const err = new Error("Session expired");
        err.status = 401;
        err.code = "SESSION_EXPIRED";
        throw err;
      },
    };
    await assert.rejects(
      () => getSgpaSemesters(fake, { instituteid: "i1" }, { studentid: "s1", stynumber: "4" }),
      (err) => err?.status === 401
    );
  });

  it("semester list failures reach the view without overwriting saved data", async () => {
    const fake = {
      async post(endpoint) {
        if (endpoint.endsWith("/loadData")) {
          return { response: { studentInfo: [{ studentid: "s1", name: "N", enrollmentno: "E1", stynumber: "3" }] } };
        }
        if (endpoint.endsWith("checkIfstudentmasterexist")) {
          return { response: { studentlov: { currentsemester: "4" } } };
        }
        const err = new Error("org.hibernate.exception.SQLGrammarException");
        err.status = 500;
        throw err;
      },
    };
    await assert.rejects(getSgpaLatest(fake, { instituteid: "i1" }), { status: 500 });
  });

  it("getSgpaLatest falls back to stynumber when checkIfstudentmasterexist throws 500", async () => {
    const fake = {
      async post(endpoint) {
        if (endpoint.endsWith("/loadData")) {
          return { response: { studentInfo: [{ studentid: "s1", name: "N", enrollmentno: "E1", stynumber: "3" }] } };
        }
        if (endpoint.endsWith("checkIfstudentmasterexist")) {
          const err = new Error("Internal Server Error");
          err.status = 500;
          throw err;
        }
        return { response: { semesterList: [{ stynumber: "3", sgpa: "8.5" }] } };
      },
    };
    const out = await getSgpaLatest(fake, { instituteid: "i1" });
    assert.equal(out.currentsem, "3");
    assert.equal(out.student.studentid, "s1");
    assert.deepEqual(out.semesters, [{ stynumber: "3", sgpa: "8.5" }]);
  });

  it("getSgpaLatest rethrows 500/502/503/504 gateway outages instead of caching empty data", async () => {
    for (const status of [500, 502, 503, 504]) {
      const fake = {
        async post() {
          const err = new Error("JUET's portal is down (not us).");
          err.status = status;
          throw err;
        },
      };
      await assert.rejects(
        () => getSgpaLatest(fake, { instituteid: "i1" }),
        (err) => err?.status === status
      );
    }
  });
});
