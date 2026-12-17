import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { values, session, semester, sessionCacheKey, cache, selectSemester, render } from "./fixtures/views.js";
import { auditRow, auditLogs, cacheHistory } from "./fixtures/attendanceRows.js";
import { SubjectDetailSheet } from "./fixtures/sheet.js";
import { load } from "./fixtures/ssr.js";

const { AttendancePage } = await load("/src/pages/AttendancePage.tsx");
const { CombinedClassLog, buildCombinedClassLog } = await load("/src/components/attendance/ClassLog.tsx");
const { computeSubjectRowChecksum } = await load("/src/lib/portalSchedule.ts");

test("attendance displays overview percentages before class logs arrive", () => {
  selectSemester("attendance");
  cache("att.initial", { semesters: [semester], rows: [{
    subjectid: "subject1", subjectcode: "TEST SUBJECT(CS101)",
    Psubjectcomponentid: "p1", Ppercentage: 83.3,
  }] });
  const html = render(AttendancePage);
  assert.match(html, /83\.3<span class="att-pct-sign">%<\/span>/);
  assert.doesNotMatch(html, /No attendance recorded/);
  // An empty log response still must not contradict a known overview percent.
  cache("att.subject", { P: { student_attdsummarylist: [] } }, "sem1", "subject1");
  assert.doesNotMatch(render(AttendancePage), /No attendance recorded/);
});

test("attendance keeps cached counts and percentages on returning to the page", () => {
  selectSemester("attendance");
  cache("att.initial", { semesters: [semester], rows: [{
    subjectid: "subject1", subjectcode: "TEST SUBJECT(CS101)",
    Psubjectcomponentid: "p1", Ppercentage: 50,
  }] });
  cache("att.subject", { P: { student_attdsummarylist: [{ present: "Y" }, { present: "N" }] } }, "sem1", "subject1");
  const html = render(AttendancePage);
  assert.match(html, /1\/2 classes/);
  assert.match(html, /50\.0<span class="att-pct-sign">%<\/span>/);
});

test("subject sheet never calls a known attendance percentage No classes held", () => {
  const row = { subjectid: "subject1", subjectcode: "TEST LAB(CS101)", Psubjectcomponentid: "p1", Ppercentage: 83.3 };
  const renderSheet = () => renderToStaticMarkup(createElement(SubjectDetailSheet, {
    row, session, registrationid: "sem1", onClose() {}, onLogout() {},
  }));
  assert.doesNotMatch(renderSheet(), /No attendance recorded for this subject/);
  cache("att.subject", { P: { student_attdsummarylist: [] } }, "sem1", "subject1");
  const html = renderSheet();
  assert.match(html, /83\.3%/);
  assert.doesNotMatch(html, /No attendance recorded for this subject/);
  assert.match(html, /No class records available/);
  row.Ppercentage = 0;
  assert.match(renderSheet(), /No attendance recorded for this subject/);
});

test("changed overview rows retain labeled saved counts alongside the latest percentage", () => {
  selectSemester("attendance");
  const oldRow = auditRow("saved-counts", 100);
  cacheHistory(oldRow, 8);
  cache("att.initial", { semesters: [semester], rows: [{ ...oldRow, Ppercentage: 80 }] });
  const html = render(AttendancePage);
  assert.match(html, /Saved 8\/8 classes/);
  assert.match(html, /80\.0<span class="att-pct-sign">%<\/span>/);
});

test("a fresh zero overview keeps saved counts without a stale percentage", () => {
  selectSemester("attendance");
  const oldRow = auditRow("fresh-zero", 100);
  cacheHistory(oldRow, 8);
  const row = { ...oldRow, Ppercentage: 0 };
  cache("att.initial", { semesters: [semester], rows: [row] });

  const html = render(AttendancePage);
  assert.match(html, /Saved 8\/8 classes/);
  assert.match(html, /<span class="att-row-pct is-empty">--<\/span>/);
  assert.doesNotMatch(html, /100\.0<span class="att-pct-sign">%<\/span>/);

  const sheet = renderToStaticMarkup(createElement(SubjectDetailSheet, {
    session, row, ...semester, onClose() {}, onLogout() {},
  }));
  assert.match(sheet, /<strong>8<\/strong> \/ 8/);
  assert.match(sheet, /<span class="att-sheet-score ">—<\/span>/);
});

test("a changed percentage retains saved counts but pauses stale advice", () => {
  selectSemester("attendance");
  const oldRow = { subjectid: "added-tutorial", subjectcode: "Test(PC1)",
    Lsubjectcomponentid: "lecture", LTpercentage: 100 };
  const detail = { L: auditLogs(8) };
  values.set(`juet.cache.${sessionCacheKey("att.subject", session, "sem1", oldRow.subjectid)}`, JSON.stringify({
    data: detail, updatedAt: Date.now(), checksum: computeSubjectRowChecksum(oldRow),
  }));
  const row = { ...oldRow, Tsubjectcomponentid: "new-tutorial", LTpercentage: 80 };
  cache("att.initial", { semesters: [semester], rows: [row] });
  assert.match(render(AttendancePage), /Saved 8\/8 classes/);
  const html = renderToStaticMarkup(createElement(SubjectDetailSheet, {
    session, row, ...semester, onClose() {}, onLogout() {},
  }));
  assert.match(html, /<strong>8<\/strong> \/ 8/);
  assert.doesNotMatch(html, /Can bunk/);
  assert.match(html, /What-if uses saved classes/);
  assert.match(html, /What-if calculator/);
});

test("attendance rows show bunk/attend margin and move the subject code into SubjectDetailSheet", () => {
  const row = { subjectid: "s1", subjectcode: "COMPUTER NETWORKS(CS109)", Psubjectcomponentid: "p1", Ppercentage: 50 };
  cache("att.initial", {
    header: null,
    semesters: [semester, { registrationid: "sem0", registrationcode: "2025EVENSEM", registrationdesc: "Even 2025" }],
    rows: [row],
  });
  cache("att.subject", { P: { student_attdsummarylist: [{ present: "Y" }, { present: "N" }] } }, "sem1", "s1");
  const listHtml = render(AttendancePage);
  assert.match(listHtml, /1\/2 classes/);
  assert.match(listHtml, /Need 2 classes/);
  assert.doesNotMatch(listHtml, /Select semester|sem-picker/, "attendance page does not render a semester selector");
  assert.doesNotMatch(listHtml, /CS109/, "raw subject code is hidden from main list row when class counts exist");

  const sheetHtml = renderToStaticMarkup(createElement(SubjectDetailSheet, {
    session, row, ...semester, onClose() {}, onLogout() {},
  }));
  assert.match(sheetHtml, /class="att-sheet-top"/);
  assert.match(sheetHtml, /Computer Networks/);
  assert.match(sheetHtml, /CS109/, "subject code is displayed in the detail sheet header");
  assert.doesNotMatch(sheetHtml, /overall attendance/);
  assert.doesNotMatch(sheetHtml, /classes attended/);
  assert.match(sheetHtml, /Attend 2 more/);
});

test("SubjectDetailSheet cold loading renders animated status and 4 class skeleton rows, while updating CombinedClassLog places 1 skeleton row above saved classes", () => {
  const row = { subjectid: "cold-skel", subjectcode: "Materials Science(PH304)", Lsubjectcomponentid: "l1", Lpercentage: 93.2 };
  const coldHtml = renderToStaticMarkup(createElement(SubjectDetailSheet, {
    session, row, ...semester, onClose() {}, onLogout() {},
  }));
  assert.match(coldHtml, /class="att-breakdown-status" role="status"/);
  assert.match(coldHtml, /Loading class breakdown…/);
  assert.match(coldHtml, /class="att-log-list is-cold-skeleton"/);
  assert.equal((coldHtml.match(/class="att-log-skeleton-row"/g) ?? []).length, 4);

  const updatingHtml = renderToStaticMarkup(createElement(CombinedClassLog, {
    log: buildCombinedClassLog({ L: { student_attdsummarylist: [
      { datetime: "26/11/2026 02:00 PM", present: "Y" },
      { datetime: "24/11/2026 12:00 PM", present: "N" },
    ] } }),
    isUpdating: true,
  }));
  assert.match(updatingHtml, /26 Nov, 2:00 PM/);
  assert.equal((updatingHtml.match(/class="att-log-skeleton-row"/g) ?? []).length, 1);
  assert.ok(
    updatingHtml.indexOf('class="att-log-skeleton-row"') < updatingHtml.indexOf('class="att-log-row '),
    "single pending skeleton row must appear before the first saved class row",
  );

  const emptyUpdatingHtml = renderToStaticMarkup(createElement(CombinedClassLog, {
    log: buildCombinedClassLog(null),
    isUpdating: true,
  }));
  assert.equal((emptyUpdatingHtml.match(/class="att-log-skeleton-row"/g) ?? []).length, 1);
  assert.doesNotMatch(emptyUpdatingHtml, /No class records available\./);
});

test("the percentage, advice and editable history use the same mixed-subject denominator", async () => {
  const { SubjectDetailSheet: Sheet } = await load("/src/components/SubjectDetailSheet.tsx");
  const history = (present, total) => ({ studentAttdsummarylist: Array.from({ length: total }, (_, i) => ({
    present: i < present ? "Present" : "Absent", attendanceby: "Instructor", attendancestatus: "Current",
  })) });
  const activeDetail = { L: history(8, 10), P: history(0, 2) };
  const sheet = LTpercantage => renderToStaticMarkup(createElement(Sheet, {
    row: { Lsubjectcomponentid: "l", Psubjectcomponentid: "p", LTpercantage, Lprepercentage: 75 },
    activeDetail, detail: {}, savedBreakdown: false, showPrevious: true,
  }));
  const all = sheet("66.7%");
  assert.match(all, /66\.7%/);
  assert.match(all, /Attend 2 more/);
  assert.match(all, /All \(12\)/);
  assert.match(all, /Instructor/);
  assert.match(all, /Previous · L 75%/);
  const separate = sheet(80);
  assert.match(separate, /All \(10\)/);
  assert.match(separate, /Can bunk 1/);
  assert.match(separate, /Practical · 0\/2/);
  for (const percentage of [undefined, 72]) {
    assert.match(sheet(percentage), /Calculator paused/);
    assert.doesNotMatch(sheet(percentage), /Can bunk|Attend \d+ more|What-if calculator/);
  }
});
