import test from "node:test";
import assert from "node:assert/strict";
import { widgetAttendance } from "../src/lib/widgetAttendance.ts";
import { combinedAttendance } from "../src/lib/attendanceCalc.ts";

function subject(subjectcode, present, total = 10) {
  return { row: { subjectcode }, attendance: {
    pct: (100 * present / total).toFixed(1) + "%", pctNum: 100 * present / total,
    totalPresent: present, totalClasses: total,
  } };
}

test("widget ranks the lowest two, counts all shortages and uses exact margins", () => {
  const subjects = [subject("Networks", 7), subject("Math", 6), subject("Physics", 5)];
  assert.deepEqual(widgetAttendance(subjects, 80, false), {
    version: 1, title: "Attendance · 80%", badge: "3 short",
    rows: [{ name: "Physics", pct: "50.0%", meta: "Need 15 classes" },
      { name: "Math", pct: "60.0%", meta: "Need 10 classes" }],
  });
  for (let target = 1; target <= 99; target++) {
    const model = widgetAttendance([subject("Math", target, 100)], target, false);
    assert.equal(model.badge, "All safe");
    assert.equal(model.rows[0].meta, "Cannot bunk more");
  }
});

test("estimated and mismatched rows cannot certify safety or give bunk advice", () => {
  const row = { subjectcode: "Math", Lsubjectcomponentid: "1", Tsubjectcomponentid: "2", Lpercentage: 50, Tpercentage: 100 };
  const estimate = { row, attendance: combinedAttendance(row) };
  const stale = subject("Physics", 8);
  stale.attendance.countsMismatch = true;
  const model = widgetAttendance([estimate, stale], 70, false);
  assert.equal(model.badge, "Check details");
  assert.deepEqual(model.rows, [
    { name: "Math", pct: "~75.0%", meta: "Estimated attendance" },
    { name: "Physics", pct: "80.0%", meta: "Check class counts" },
  ]);
  assert.equal(widgetAttendance([subject("A", 5), subject("B", 6), stale], 70, false).badge, "≥2 short");
});

test("widget removes controls and hides subjects in discreet and empty states", () => {
  const subjects = [subject("M\x00a\x7ft\x9fh", 9)];
  assert.equal(widgetAttendance(subjects, 70, false).rows[0].name.toLowerCase(), "math");
  const hidden = widgetAttendance(subjects, 70, true);
  assert.equal(hidden.badge, "Discreet");
  assert.deepEqual(hidden, widgetAttendance([], 99, true));
  assert.equal(widgetAttendance([], 70, false).badge, "No data");
});

test("widget cleans the percentage before detecting estimates and sending display text", () => {
  const math = subject("Math", 9);
  math.attendance.pct = "\x01~90.\x7f0%\x85";
  const model = widgetAttendance([math], 70, false);
  assert.equal(model.badge, "Check details");
  assert.deepEqual(model.rows[0], { name: "Math", pct: "~90.0%", meta: "Estimated attendance" });
  assert.doesNotMatch(Object.values(model.rows[0]).join(""), /[\x00-\x1f\x7f-\x9f]/);
});
