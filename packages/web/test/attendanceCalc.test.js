import test from "node:test";
import assert from "node:assert/strict";

const {
  isSubjectDetailComplete,
  subjectDetailMatchesOverview,
  combinedAttendance,
  computeBunkMargin,
  formatSheetMargin,
  parseClassLogs,
  simulateAttendance,
} = await import("../src/lib/attendanceCalc.ts");

const history = (present, total) => ({ summary: Array.from({ length: total }, (_, i) => ({ present: i < present ? "Y" : "N" })) });

test("history agreement detects stale portal responses without requiring counts to increase", () => {
  const row = { Lsubjectcomponentid: "lecture", Lpercentage: 94.4, LTpercantage: 94.4 };
  assert.equal(subjectDetailMatchesOverview(row, { L: history(34, 36) }), true);
  assert.equal(subjectDetailMatchesOverview(row, { L: history(30, 32) }), false);
  assert.equal(subjectDetailMatchesOverview({ ...row, Lpercentage: 93.8, LTpercantage: 93.8 }, { L: history(30, 32) }), true);
});

test("explicit attendance counts take precedence over inconsistent overview percentages", () => {
  const row = { Lsubjectcomponentid: "lecture", Ltotalclass: "36", Ltotalpresent: "34", Lpercentage: 93.8 };
  assert.equal(subjectDetailMatchesOverview(row, { L: history(34, 36) }), true);
  assert.equal(subjectDetailMatchesOverview(row, { L: history(30, 32) }), false);
  assert.equal(subjectDetailMatchesOverview({ ...row, Ltotalclass: 32, Ltotalpresent: 30 }, { L: history(30, 32) }), true);
  assert.equal(subjectDetailMatchesOverview({ Lsubjectcomponentid: "lecture", Ltotalclass: 36, Lpercentage: 94.4 }, { L: history(30, 36) }), false);
});

test("overview agreement uses weighted L/T totals and checks practical components separately", () => {
  const row = { Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "tutorial", Psubjectcomponentid: "practical", LTpercantage: 97.1, Ppercentage: 80 };
  const detail = { L: history(30, 31), T: history(3, 3), P: history(4, 5) };
  assert.equal(subjectDetailMatchesOverview(row, detail), true);
  assert.equal(subjectDetailMatchesOverview(row, { ...detail, T: history(2, 3) }), false);
  assert.equal(subjectDetailMatchesOverview(row, { ...detail, P: history(3, 5) }), false);
  assert.equal(subjectDetailMatchesOverview({ ...row, totalclass: 34, totalpresent: 33, LTpercantage: 0 }, detail), true);
});

test("missing metadata and zero percent cannot prove that history is empty", () => {
  const row = { Psubjectcomponentid: "practical" };
  assert.equal(subjectDetailMatchesOverview(row, { P: history(4, 5) }), null);
  assert.equal(subjectDetailMatchesOverview({ ...row, Ppercentage: 0 }, { P: history(0, 0) }), null);
  assert.equal(subjectDetailMatchesOverview({ ...row, Ppercentage: 0 }, { P: history(0, 5) }), true);
  assert.equal(subjectDetailMatchesOverview({ ...row, Ppercentage: 80 }, { P: history(0, 0) }), false);
  assert.equal(subjectDetailMatchesOverview({ ...row, Ptotalclass: 0, Ptotalpresent: 0 }, { P: history(0, 0) }), true);
  assert.equal(subjectDetailMatchesOverview({ ...row, Ppercentage: "broken", Ptotalclass: " " }, { P: history(4, 5) }), null);
  assert.equal(subjectDetailMatchesOverview(row, {}), false);
});

test("history percentages match the precision supplied by the portal", () => {
  const row = { Psubjectcomponentid: "practical" };
  assert.equal(subjectDetailMatchesOverview({ ...row, Ppercentage: "66.67%" }, { P: history(2, 3) }), true);
  assert.equal(subjectDetailMatchesOverview({ ...row, Ppercentage: 66.7 }, { P: history(2, 3) }), true);
  assert.equal(subjectDetailMatchesOverview({ ...row, Ppercentage: "66.70%" }, { P: history(2, 3) }), false);
  assert.equal(subjectDetailMatchesOverview({ ...row, Ppercentage: 100 }, { P: history(9, 10) }), false);
  assert.equal(subjectDetailMatchesOverview({ ...row, Lsubjectcomponentid: "0", LTpercantage: 0, Ppercentage: 80 }, { P: history(4, 5) }), true);
});

const {
  doesSubjectNeedDeepFetch,
  computeSubjectRowChecksum,
} = await import("../src/lib/portalSchedule.ts");

test("isSubjectDetailComplete validates component completeness", () => {
  const rowLT = {
    subjectcode: "MA106",
    Lsubjectcomponentid: "comp_l",
    Tsubjectcomponentid: "comp_t",
  };

  assert.equal(isSubjectDetailComplete(rowLT, null), false, "null detail is incomplete");
  assert.equal(isSubjectDetailComplete(rowLT, undefined), false, "undefined detail is incomplete");
  assert.equal(isSubjectDetailComplete(rowLT, {}), false, "empty detail is incomplete");

  // Only tutorial fetched (the PTRP bug)
  const tutOnly = { T: { summary: [{ present: "Y" }] } };
  assert.equal(isSubjectDetailComplete(rowLT, tutOnly), false, "tut-only detail is incomplete when L is expected");

  // Lecture only fetched
  const lecOnly = { L: { summary: [{ present: "Y" }] } };
  assert.equal(isSubjectDetailComplete(rowLT, lecOnly), false, "lec-only detail is incomplete when T is expected");

  // Both L and T fetched
  const fullLT = {
    L: { summary: [{ present: "Y" }] },
    T: { summary: [{ present: "Y" }] },
  };
  assert.equal(isSubjectDetailComplete(rowLT, fullLT), true, "both L and T present is complete");

  // Practical lab row
  const rowLab = {
    subjectcode: "CS102",
    Psubjectcomponentid: "comp_p",
  };
  assert.equal(isSubjectDetailComplete(rowLab, fullLT), false, "missing P is incomplete for lab");
  assert.equal(isSubjectDetailComplete(rowLab, { P: { summary: [] } }), true, "P present is complete for lab");

  // Invalid/empty component IDs (0, null, undefined) must not require missing detail
  for (const invalidId of ["0", "null", "undefined", "  "]) {
    const rowWithInvalid = {
      subjectcode: "CS103",
      Lsubjectcomponentid: "comp_l",
      Tsubjectcomponentid: invalidId,
    };
    assert.equal(
      isSubjectDetailComplete(rowWithInvalid, { L: { summary: [{ present: "Y" }] } }),
      true,
      `component ID ${JSON.stringify(invalidId)} should not require T detail`
    );
  }
});

test("combinedAttendance falls back to row counts when detail is incomplete", () => {
  // PTRP case: row has 31 L classes and 3 T classes (total 34)
  const rowPTRP = {
    subjectcode: "MA106",
    Lsubjectcomponentid: "comp_l",
    Tsubjectcomponentid: "comp_t",
    Ltotalclass: 31,
    Ltotalpresent: 28,
    Ttotalclass: 3,
    Ttotalpresent: 3,
    totalclass: 34,
    totalpresent: 31,
  };

  // Poisoned detail has only 3 tutorial classes
  const incompleteDetail = {
    T: {
      student_attdsummarylist: [
        { present: "Y", datetime: "01/09/2026 10:00 AM" },
        { present: "Y", datetime: "08/09/2026 10:00 AM" },
        { present: "Y", datetime: "15/09/2026 10:00 AM" },
      ],
    },
  };

  const att = combinedAttendance(rowPTRP, incompleteDetail);
  assert.equal(att.totalClasses, 34, "uses row fallback instead of incomplete 3-class detail");
  assert.equal(att.totalPresent, 31);
  assert.equal(att.pct, "91.2%");
  assert.equal(att.hasHeldClasses, true);
  assert.equal(att.isShort, false);
});

test("saved counts use saved components independently of the latest overview", () => {
  const detail = { L: { summary: Array.from({ length: 8 }, () => ({ present: "Y" })) } };
  for (const row of [
    { Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "new-tutorial", LTpercentage: 80 },
    { Psubjectcomponentid: "new-practical", Ppercentage: 80 },
    { Lsubjectcomponentid: "lecture", totalclass: 10, totalpresent: 8 },
  ]) {
    const result = combinedAttendance(row, detail, true);
    assert.equal(result.totalClasses, 8);
    assert.equal(result.totalPresent, 8);
    assert.equal(result.hasHeldClasses, true);
    const margin = computeBunkMargin(result.totalPresent, result.totalClasses, 0.9);
    assert.equal(margin.type, "bunk");
    assert.equal(margin.count, 0);
    assert.equal(result.pct, "80.0%");
    assert.equal(result.colorClass, "att-normal");
  }
});

test("a fresh explicit zero does not restore a stale saved percentage", () => {
  const detail = { P: { summary: Array.from({ length: 8 }, () => ({ present: "Y" })) } };
  for (const zero of [0, "0.00%"]) {
    const row = { Psubjectcomponentid: "practical", Ppercentage: zero };

    const result = combinedAttendance(row, detail, true);
    assert.equal(result.pct, "—", "fresh 0% is not replaced by the stale saved 100%");
    assert.equal(result.pctNum, null);
    assert.equal(result.isShort, false);
    assert.equal(result.colorClass, "");
    assert.equal(result.totalClasses, 8, "saved counts remain available");
    assert.equal(result.totalPresent, 8);
    assert.equal(result.hasHeldClasses, true);
  }
});

test("an explicit zero overview suppresses the saved percentage for L/T rows too", () => {
  const detail = { L: { summary: Array.from({ length: 8 }, () => ({ present: "Y" })) } };
  const result = combinedAttendance({ Lsubjectcomponentid: "lecture", LTpercantage: 0 }, detail, true);
  assert.equal(result.pct, "—");
  assert.equal(result.pctNum, null);
  assert.equal(result.totalClasses, 8);
});

test("an irrelevant LT percentage does not suppress a lab's saved percentage", () => {
  const detail = { P: { summary: Array.from({ length: 8 }, () => ({ present: "Y" })) } };
  const result = combinedAttendance({ Psubjectcomponentid: "practical", LTpercantage: 50 }, detail, true);
  assert.equal(result.pct, "100.0%", "labs only use Ppercentage");
  assert.equal(result.pctNum, 100);
  assert.equal(result.totalClasses, 8);
});

test("a missing overview percentage still falls back to saved counts", () => {
  const detail = { L: { summary: Array.from({ length: 8 }, () => ({ present: "Y" })) } };
  const row = { Lsubjectcomponentid: "lecture", Tsubjectcomponentid: "new-tutorial" };

  const result = combinedAttendance(row, detail, true);
  assert.equal(result.pct, "100.0%");
  assert.equal(result.pctNum, 100);
  assert.equal(result.totalClasses, 8);
});

test("combinedAttendance displays '—' when 0 classes have been held", () => {
  // Minor Project or Internship with 0 classes and 0% or undefined percentage
  const rowZeroHeld = {
    subjectcode: "PRJ401",
    totalclass: 0,
    totalpresent: 0,
    Ltotalclass: 0,
    Ltotalpresent: 0,
    Lpercentage: "0.00%",
  };

  const att = combinedAttendance(rowZeroHeld, null);
  assert.equal(att.pct, "—", "displays dash instead of 0.0%");
  assert.equal(att.pctNum, null, "pctNum is null to avoid false debar alerts");
  assert.equal(att.isShort, false, "not marked short");
  assert.equal(att.hasHeldClasses, false);
  assert.equal(computeBunkMargin(att.totalPresent, att.totalClasses).type, "none");
});

test("combinedAttendance correctly combines complete L and T detail", () => {
  const rowPTRP = {
    subjectcode: "MA106",
    Lsubjectcomponentid: "comp_l",
    Tsubjectcomponentid: "comp_t",
    totalclass: 34,
    totalpresent: 31,
  };

  const completeDetail = {
    L: {
      student_attdsummarylist: [
        { present: "Y", datetime: "01/09/2026 09:00 AM" },
        { present: "N", datetime: "02/09/2026 09:00 AM" },
      ],
    },
    T: {
      student_attdsummarylist: [
        { present: "Y", datetime: "01/09/2026 10:00 AM" },
      ],
    },
  };

  const att = combinedAttendance(rowPTRP, completeDetail);
  // Detail has 3 total classes, but row totalClasses is 34.
  // When row total classes > detail total classes, detail is considered stale!
  assert.equal(att.totalClasses, 34, "stale detail (3 classes vs row 34) falls back to fresh row count");

  // Now test with detail matching or exceeding row counts:
  const freshRow = {
    subjectcode: "MA106",
    Lsubjectcomponentid: "comp_l",
    Tsubjectcomponentid: "comp_t",
    totalclass: 3,
    totalpresent: 2,
  };
  const attFresh = combinedAttendance(freshRow, completeDetail);
  assert.equal(attFresh.totalClasses, 3);
  assert.equal(attFresh.totalPresent, 2);
  assert.equal(attFresh.pct, "66.7%");
  assert.equal(attFresh.isShort, true, "below 70% is debarred");
  assert.equal(attFresh.colorClass, "att-red");
  assert.equal(attFresh.hasHeldClasses, true);
});

test("computeBunkMargin calculates accurate bunk and attend requirements", () => {
  // 8/10 = 80% (target 70%): can bunk 1 class (8/11 = 72.7%, 8/12 = 66.7%)
  const marginBunk = computeBunkMargin(8, 10, 0.70);
  assert.equal(marginBunk.type, "bunk");
  assert.equal(marginBunk.count, 1);
  assert.match(marginBunk.text, /Can bunk 1 class/);

  // 6/10 = 60% (target 70%): need ceil((0.7*10 - 6) / 0.3) = ceil(1 / 0.3) = 4 classes
  // Attending 4 classes -> 10/14 = 71.4%
  const marginAttend = computeBunkMargin(6, 10, 0.70);
  assert.equal(marginAttend.type, "attend");
  assert.equal(marginAttend.count, 4);
  assert.match(marginAttend.text, /Need 4 classes/);

  // 7/10 = 70%: exact threshold
  const marginEdge = computeBunkMargin(7, 10, 0.70);
  assert.equal(marginEdge.type, "bunk");
  assert.equal(marginEdge.count, 0);
  assert.equal(marginEdge.text, "Cannot bunk more");

  // 0 total classes
  const marginZero = computeBunkMargin(0, 0, 0.70);
  assert.equal(marginZero.type, "none");
  assert.equal(marginZero.count, 0);
});

test("computeBunkMargin does not add an extra class at exact 80% and 90% boundaries", () => {
  assert.equal(computeBunkMargin(7, 10, 0.8).count, 5);
  assert.equal(computeBunkMargin(8, 10, 0.9).count, 10);
  assert.equal(computeBunkMargin(0, 1, 0.8).count, 4);
  assert.equal(computeBunkMargin(0, 1, 0.9).count, 9);
});

test("class advice meets the selected target with the minimum attendance or maximum absence", () => {
  for (const target of [70, 80, 90]) {
    for (let total = 1; total <= 100; total++) {
      for (let present = 0; present <= total; present++) {
        const advice = computeBunkMargin(present, total, target / 100);
        const n = advice.count;
        const context = `${present}/${total} at ${target}%`;
        if (advice.type === "attend") {
          assert.ok((present + n) * 100 >= target * (total + n), context);
          assert.ok((present + n - 1) * 100 < target * (total + n - 1), context);
        } else {
          assert.ok(present * 100 >= target * (total + n), context);
          assert.ok(present * 100 < target * (total + n + 1), context);
        }
      }
    }
  }
});

test("doesSubjectNeedDeepFetch detects incomplete cache and triggers repair", () => {
  const row = {
    subjectid: "101",
    subjectcode: "MA106",
    totalclass: "34",
    totalpresent: "31",
    Lsubjectcomponentid: "c_l",
    Tsubjectcomponentid: "c_t",
  };
  const checksum = computeSubjectRowChecksum(row);
  const now = Date.now();

  // Incomplete cache: only T component present, even with matching checksum
  const incompleteCached = {
    T: { summary: [{ present: "Y" }] },
  };

  const needsDeep = doesSubjectNeedDeepFetch(row, incompleteCached, now, checksum, now);
  assert.equal(needsDeep, true, "incomplete cache forces deep fetch to heal missing components");

  // Complete cache: both L and T present
  const completeCached = {
    L: { totalclass: 31, totalpresent: 28 },
    T: { totalclass: 3, totalpresent: 3 },
  };
  const doesNotNeedDeep = doesSubjectNeedDeepFetch(row, completeCached, now, checksum, now);
  assert.equal(doesNotNeedDeep, false, "complete cache with matching checksum skips deep fetch");
});

test("combinedAttendance prioritizes official portal LTpercantage and calculates accurate isShort", () => {
  // MA106 live portal case: weighted combined attendance is 97.1%, while unweighted average would be 98.4%
  const rowMA106 = {
    subjectcode: "PROBABILITY THEORY AND RANDOM PROCESSES(MA106)",
    individualsubjectcode: "MA106",
    Lsubjectcomponentid: "comp_l",
    Tsubjectcomponentid: "comp_t",
    Lpercentage: 96.8,
    Tpercentage: 100,
    LTpercantage: 97.1,
  };

  const att = combinedAttendance(rowMA106, null);
  assert.equal(att.pct, "97.1%", "uses official weighted LTpercantage, not unweighted average");
  assert.equal(att.pctNum, 97.1);
  assert.equal(att.isShort, false, "above 70% is not debarred");
  assert.equal(att.colorClass, "att-green");

  // Debarred subject before deep fetch detail is loaded
  const rowShort = {
    subjectcode: "THEORY OF COMPUTATION(CS110)",
    individualsubjectcode: "CS110",
    Lpercentage: 64.0,
    Tpercentage: 68.0,
    LTpercantage: 65.5,
  };
  const attShort = combinedAttendance(rowShort, null);
  assert.equal(attShort.pct, "65.5%");
  assert.equal(attShort.pctNum, 65.5);
  assert.equal(attShort.isShort, true, "accurately flagged as short in overview");
  assert.equal(attShort.colorClass, "att-red");

  // Minor project / Summer internship with 0 classes held
  const rowProject = {
    subjectcode: "MINOR PROJECT-1(CS211)",
    individualsubjectcode: "CS211",
    Psubjectcomponentid: "comp_p",
    Ppercentage: 0,
    LTpercantage: 0,
  };
  const attProject = combinedAttendance(rowProject, null);
  assert.equal(attProject.pct, "—", "displays dash for 0 classes");
  assert.equal(attProject.pctNum, null);
  assert.equal(attProject.isShort, false, "not marked as short when no classes held");

  // Pure lab subject where LTpercantage is 0 but Ppercentage is 85.0%
  const rowLab = {
    subjectcode: "COMPUTER NETWORKS LAB(CS212)",
    individualsubjectcode: "CS212",
    Psubjectcomponentid: "comp_p",
    Ppercentage: 85.0,
    LTpercantage: 0,
  };
  const attLab = combinedAttendance(rowLab, null);
  assert.equal(attLab.pct, "85.0%", "uses Ppercentage for pure lab subject when LTpercantage is 0");
  assert.equal(attLab.pctNum, 85.0);
  assert.equal(attLab.isShort, false);
  assert.equal(attLab.colorClass, "att-normal");
});

test("computeSubjectRowChecksum detects updates in official LTpercantage", () => {
  const row1 = {
    individualsubjectcode: "MA106",
    Lpercentage: "96.8",
    Tpercentage: "100",
    LTpercantage: "96.8",
  };
  const row2 = {
    individualsubjectcode: "MA106",
    Lpercentage: "96.8",
    Tpercentage: "100",
    LTpercantage: "97.1",
  };

  const cs1 = computeSubjectRowChecksum(row1);
  const cs2 = computeSubjectRowChecksum(row2);
  assert.notEqual(cs1, cs2, "checksum must change when LTpercantage updates on portal");
});


test("component presence alone cannot mark malformed class records as complete", () => {
  const row = { Psubjectcomponentid: "p1" };
  for (const P of [{}, { summary: "broken" }, { totalclass: "oops", totalpresent: 2 }, { totalclass: 1, totalpresent: 2 }]) {
    assert.equal(isSubjectDetailComplete(row, { P }), false);
  }
  for (const P of [{ summary: [] }, [], { totalclass: 5, totalpresent: 4 }, { totalclass: 0, totalpresent: 0 }]) {
    assert.equal(isSubjectDetailComplete(row, { P }), true);
  }
});


test("malformed history list entries are rejected and safe to render from old caches", () => {
  const row = { Psubjectcomponentid: "p1", Ppercentage: 80 };
  for (const logs of [[null], ["broken"], [[]]]) {
    for (const P of [logs, { summary: logs }]) {
      assert.equal(isSubjectDetailComplete(row, { P }), false);
      assert.equal(parseClassLogs(P), null);
      assert.equal(combinedAttendance(row, { P }).pctNum, 80);
    }
  }
});

test("placeholder lecture/tutorial IDs cannot hide a lab's percentage or cached counts", () => {
  const P = { summary: [{ present: "Y" }, { present: "Y" }, { present: "Y" }, { present: "Y" }, { present: "N" }] };
  for (const id of ["0", " null ", "undefined", "0, null, "]) {
    const row = { Lsubjectcomponentid: id, Tsubjectcomponentid: id, Psubjectcomponentid: "lab", Ppercentage: 80, LTpercantage: 0 };
    assert.equal(isSubjectDetailComplete(row, { P }), true);
    assert.equal(combinedAttendance(row).pctNum, 80);
    assert.equal(combinedAttendance(row, { P }).totalClasses, 5);
    assert.equal(combinedAttendance(row, { P }).totalPresent, 4);
    const withPlaceholders = combinedAttendance(row, { L: { summary: [] }, T: { summary: [] }, P });
    assert.equal(withPlaceholders.totalClasses, 5);
    assert.equal(withPlaceholders.includesPractical, true);
  }
});

test("totals-only parsing matches the full parse without building the class list", () => {
  const logs = [
    { datetime: "01/09/2026 (10:00:AM-11:00:AM)", present: "Y" },
    { datetime: "02/09/2026 (10:00:AM-11:00:AM)", attendance: "N" },
    { date: "03/09/2026", status: "Present" },
  ];
  for (const raw of [logs, { student_attdsummarylist: logs }, { totalclass: 5, totalpresent: 4 }]) {
    const full = parseClassLogs(raw, "L");
    const totals = parseClassLogs(raw, "L", false);
    assert.deepEqual({ ...totals, classes: undefined }, { ...full, classes: undefined });
    assert.deepEqual(totals.classes, []);
  }
  assert.equal(parseClassLogs(logs, "L").classes.length, 3);
  assert.equal(parseClassLogs([], "L", false), null);
});

test("simulateAttendance supports negative adjustments for past edits and clamps to recorded bounds", () => {
  // 20/28 (8 absent): -1 absent + 3 present -> 23/30 (76.7%)
  const editAndFuture = simulateAttendance(20, 28, 3, -1, 0.70);
  assert.equal(editAndFuture.attendCount, 3);
  assert.equal(editAndFuture.missCount, -1);
  assert.equal(editAndFuture.minAttend, -20);
  assert.equal(editAndFuture.minMiss, -8);
  assert.equal(editAndFuture.totalPresent, 23);
  assert.equal(editAndFuture.totalClasses, 30);
  assert.equal(editAndFuture.pct, "76.7%");
  assert.equal(editAndFuture.colorClass, "att-yellow");

  // Converting 1 past absent to present (+1 attend, -1 leave) preserves total classes
  const swapAbsentToPresent = simulateAttendance(20, 28, 1, -1, 0.70);
  assert.equal(swapAbsentToPresent.totalPresent, 21);
  assert.equal(swapAbsentToPresent.totalClasses, 28);
  assert.equal(swapAbsentToPresent.pct, "75.0%");

  // Subtracting beyond recorded present/absent clamps at valid bounds
  const clamped = simulateAttendance(20, 28, -99, -99, 0.70);
  assert.equal(clamped.attendCount, -20);
  assert.equal(clamped.missCount, -8);
  assert.equal(clamped.totalPresent, 0);
  assert.equal(clamped.totalClasses, 0);
  assert.equal(clamped.pct, "—");
  assert.equal(clamped.colorClass, "");
  assert.equal(clamped.margin.type, "none");

  // 100% attendance (28/28, 0 absent) cannot go negative on leave
  const noAbsent = simulateAttendance(28, 28, 0, -2, 0.70);
  assert.equal(noAbsent.minMiss, 0);
  assert.equal(noAbsent.missCount, 0);
  assert.equal(noAbsent.totalPresent, 28);
  assert.equal(noAbsent.totalClasses, 28);
});

test("computeBunkMargin handles custom targets without binary float boundary errors", () => {
  assert.deepEqual(computeBunkMargin(11, 20, 0.55), { type: "bunk", count: 0, text: "Cannot bunk more" });
  assert.deepEqual(computeBunkMargin(12, 20, 0.60), { type: "bunk", count: 0, text: "Cannot bunk more" });
  assert.deepEqual(computeBunkMargin(10, 20, 0.60), { type: "attend", count: 5, text: "Need 5 classes" });
});

test("simulateAttendance handles wronglyAbsent without changing total classes and formatSheetMargin omits class nouns", () => {
  // 41 / 44 -> 1 attend, 2 bunk, 1 wrongly absent => 43 / 47
  const sim = simulateAttendance(41, 44, 1, 2, 0.90, 99, 1);
  assert.equal(sim.wronglyAbsentCount, 1);
  assert.equal(sim.totalPresent, 43);
  assert.equal(sim.totalClasses, 47);
  assert.equal(sim.pct, "91.5%");

  // Clamps wronglyAbsent to actualAbsents (3)
  const clamped = simulateAttendance(41, 44, 0, 0, 0.70, 99, 10);
  assert.equal(clamped.wronglyAbsentCount, 3);
  assert.equal(clamped.totalPresent, 44);
  assert.equal(clamped.totalClasses, 44);

  assert.equal(formatSheetMargin(computeBunkMargin(41, 44, 0.90)), "Can bunk 1");
  assert.equal(formatSheetMargin(computeBunkMargin(6, 10, 0.70)), "Attend 4 more");
  assert.equal(formatSheetMargin(computeBunkMargin(7, 10, 0.70)), "Cannot bunk more");
  assert.equal(formatSheetMargin(computeBunkMargin(0, 0, 0.70)), "");
});

test("overview uses whole count pairs and never turns missing data into absences", () => {
  const partial = combinedAttendance({ Ltotalclass: 10, LTpercantage: 80 });
  assert.equal(partial.pctNum, 80);
  assert.equal(partial.hasHeldClasses, false);
  const corrected = combinedAttendance({ Ltotalclass: 10, Ltotalpresent: 7, totalclass: 12, totalpresent: 5 });
  assert.equal(corrected.totalPresent, 5);
  assert.equal(corrected.totalClasses, 12);
});

test("mixed subjects use the same denominator for history validation, display and advice", () => {
  const detail = { L: history(8, 10), P: history(0, 2) };
  const row = { Lsubjectcomponentid: "l", Psubjectcomponentid: "p", Lpercentage: 80, Ppercentage: 0 };
  const samePct = { L: history(8, 10), P: history(8, 10) };
  const tied = { ...row, Ppercentage: 80, LTpercantage: 80 };
  const uncertain = combinedAttendance(tied, samePct);
  assert.equal(uncertain.pctNum, 80);
  assert.equal(uncertain.hasHeldClasses, true);
  assert.equal(uncertain.totalClasses, 0);
  assert.equal(computeBunkMargin(uncertain.totalPresent, uncertain.totalClasses).type, "none");
  const withTotal = { ...tied, totalclass: 20 };
  assert.equal(subjectDetailMatchesOverview(withTotal, samePct), true);
  assert.equal(combinedAttendance(withTotal, samePct).totalClasses, 20);
  for (const [LTpercantage, total, advice] of [[66.7, 12, "Need 2 classes"], [80, 10, "Can bunk 1 class"]]) {
    const overview = { ...row, LTpercantage };
    assert.equal(subjectDetailMatchesOverview(overview, detail), true);
    const counts = { Ltotalclass: 10, Ltotalpresent: 8, Ptotalclass: 2, Ptotalpresent: 0 };
    for (const att of [combinedAttendance(overview, detail), combinedAttendance({ ...overview, ...counts })]) {
      assert.equal(att.totalClasses, total);
      assert.equal(att.includesPractical, total === 12);
      assert.equal(computeBunkMargin(att.totalPresent, att.totalClasses).text, advice);
    }
  }
});

test("class record periods and invalid summary counts cannot be cached as absences", () => {
  const row = { Lsubjectcomponentid: "l" };
  for (const L of [[{ attendancestatus: "Current" }], [{ present: "?" }], [{}],
    ...[" ", false, 1.5, 11].map(present => ({ totalclass: 10, present }))]) {
    assert.equal(isSubjectDetailComplete(row, { L }), false);
    assert.equal(subjectDetailMatchesOverview(row, { L }), false);
    assert.equal(parseClassLogs(L), null);
  }
  assert.equal(parseClassLogs([{ present: "P", attendancestatus: "Previous" }, { present: "A" }]).attended, 1);
});

test("saved attendance never gives advice from a stale denominator even when percentages tie", () => {
  const L = history(8, 10);
  for (const row of [{ totalclass: 20, LTpercantage: 80 }, { Ltotalclass: 20, Lpercentage: 80 }, { totalclass: 0, totalpresent: 0 }]) {
    const saved = combinedAttendance({ Lsubjectcomponentid: "l", ...row }, { L }, true);
    assert.equal(saved.countsMismatch, true);
  }
  const mixed = combinedAttendance({
    Lsubjectcomponentid: "l", Psubjectcomponentid: "p", totalclass: 20, totalpresent: 14,
  }, { L, P: history(8, 10) }, true);
  assert.equal(mixed.pctNum, 70);
  assert.equal(mixed.totalClasses, 0);
});
