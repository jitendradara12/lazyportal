import { test } from "node:test";
import assert from "node:assert/strict";
import { getDegreeProgress, getRegistrationStatus, getStatusSemesters, hasPendingFeedback, getChoiceStatus } from "../src/features.js";
import { decrypt } from "../src/crypto.js";

const session = { instituteid: "i", membertype: "P", enrollmentno: "e", bypassValue: "fixture" };
const client = response => ({ post: async () => ({ response }) });

test("credits use the dashboard's enrollment key and keep registered hours separate", async () => {
  const response = { totalreqcredit: "160", earnedcredit: "116.5", registeredCredits: "20" };
  const read = { async post(path, payload) {
    assert.equal(path, "/feedbackformcontroller/getCreadits");
    assert.deepEqual(payload, { enrollmentNo: "e" });
    return { response };
  } };
  assert.deepEqual(await getDegreeProgress(read, session), { required: 160, earned: 116.5, registered: 20, remaining: 23.5 });
  assert.equal((await getDegreeProgress(client({ ...response, earnedcredit: 155 }), session)).remaining, 0);
  assert.deepEqual(await getDegreeProgress(client({ totalreqcredit: 0 }), session), { required: 0 });
  for (const value of [undefined, "", -1, false, {}]) {
    await assert.rejects(getDegreeProgress(client({ ...response, registeredCredits: value }), session), { code: "INVALID_RESPONSE" });
  }
});

test("term selectors preserve each service's payload and response envelope", async () => {
  const terms = [{ registrationid: "r" }];
  const read = { async post(path, payload) {
    assert.equal(payload.instituteid, "i");
    if (path === "/registrationslip/getStudentInfo") {
      assert.equal(payload.membertype, "P");
      return { response: { registrationList: terms } };
    }
    if (path === "/adddropsubjectstatus/getsemestercodelist") assert.equal(await decrypt(payload.bypassValue), "fixture");
    else {
      assert.equal(path, "/moocsubjectstatus/getsemestercodelist");
      assert.deepEqual(payload, { instituteid: "i" });
    }
    return { response: terms };
  } };
  for (const kind of ["registration", "mooc", "addDrop"]) {
    assert.deepEqual(await getStatusSemesters(read, session, kind), terms);
  }
});

test("confirmation alone does not guarantee a printable slip", async () => {
  const status = (regallow, regconfirmation, datecount) => getRegistrationStatus({
    async post(path, body) {
      assert.equal(path, "/registrationslip/getStudentRegistrationInfo");
      assert.deepEqual(body, { instituteid: "i", studentregistrationid: "r" });
      return { response: { getStudentRegistrationInfo: [{ regallow, regconfirmation, datecount }] } };
    },
  }, session, "r");
  assert.equal(await status("Y", "Y", 1), "ready");
  assert.equal(await status("Y", "Y", "0"), "confirmed");
  assert.equal(await status("N", "Y", 1), "unavailable");
  assert.equal(await status("Y", "N", 1), "pending");
  await assert.rejects(status(), { code: "INVALID_RESPONSE" });
});

test("rejections and feedback use the portal's distinct result fields", async () => {
  const rejected = [{ subjectcode: "M1" }];
  for (const [kind, key] of [["mooc", "totalRejsubjectDetailList"], ["addDrop", "subjectListrejected"]]) {
    const result = await getChoiceStatus(client({ totalsubjectDetailList: [], [key]: rejected }), session, kind, "r");
    assert.deepEqual(result, { choices: [], rejected });
    await assert.rejects(getChoiceStatus(client({ totalsubjectDetailList: [] }), session, kind, "r"), { code: "INVALID_RESPONSE" });
  }
  assert.equal(await hasPendingFeedback(client({ gridData: "1" }), session), true);
  assert.equal(await hasPendingFeedback(client({ gridData: 0 }), session), false);
  await assert.rejects(hasPendingFeedback(client({}), session), { code: "INVALID_RESPONSE" });
});
