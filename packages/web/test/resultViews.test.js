import { test } from "node:test";
import assert from "node:assert/strict";
import { values, semester, cache, selectSemester, render } from "./fixtures/views.js";
import { load } from "./fixtures/ssr.js";

const { MarksSection } = await load("/src/sections/marks.tsx");
const { ExamsSection } = await load("/src/sections/exams.tsx");

test("marks opening and semester-selection gaps show loading rather than No marks", () => {
  values.set("juet.portal.card.marks", "1");
  for (const seeded of [false, true]) {
    if (seeded) cache("marks.latest", { semesters: [semester], rows: [] });
    const html = render(MarksSection);
    assert.match(html, /Loading…/);
    assert.doesNotMatch(html, /No marks/);
  }
  selectSemester("marks");
  assert.match(render(MarksSection), /No marks records found/);

  cache("marks.latest", {
    semesters: [semester],
    rows: [
      { subjectcode: "CS104", subjectdesc: "DATABASE SYSTEMS", eventcode: "TEST-1", obtainedmarks: 9, fullmarks: 15 },
      { subjectcode: "CS104", subjectdesc: "DATABASE SYSTEMS", eventcode: "TEST-2", obtainedmarks: 13, fullmarks: 25 },
      { subjectcode: "CS204", subjectdesc: "DATABASE SYSTEMS LAB", eventcode: "P-1", obtainedmarks: 10, fullmarks: 15 },
    ],
  });
  const marksHtml = render(MarksSection);
  assert.doesNotMatch(marksHtml, /app-bar-sub|Filter marks by test|role="tablist"|score-progress/);
  assert.equal((marksHtml.match(/class="score-card"/g) ?? []).length, 2);
  assert.equal((marksHtml.match(/aria-expanded="false"/g) ?? []).length, 1);
  assert.match(marksHtml, /<h2 class="score-group-title"[^>]*>Courses<\/h2>[\s\S]*Database Systems[\s\S]*<h2 class="score-group-title"[^>]*>Labs<\/h2>[\s\S]*Database Systems Lab/);
  assert.match(marksHtml, /Database Systems exam marks/);
  assert.doesNotMatch(marksHtml, /Database Systems Lab exam marks/);
  assert.match(marksHtml, /<strong>22<\/strong><span class="score-total">\/40<\/span>/);
  assert.match(marksHtml, /<strong>10<\/strong><span class="score-total">\/15<\/span>/);

  // Courses-only semester omits redundant group headings.
  cache("marks.latest", {
    semesters: [semester],
    rows: [
      { subjectcode: "CS104", subjectdesc: "DATABASE SYSTEMS", eventcode: "TEST-1", obtainedmarks: 9, fullmarks: 15 },
    ],
  });
  const coursesOnlyHtml = render(MarksSection);
  assert.doesNotMatch(coursesOnlyHtml, /score-group-title/);
  assert.match(coursesOnlyHtml, /aria-label="Marks by course"/);
});

test("exams stay loading through the semester/events/schedule chain", () => {
  values.set("juet.portal.card.exams", "1");
  for (const stage of [0, 1, 2, 3]) {
    if (stage === 1) cache("exams.sems", [semester]);
    if (stage === 2) selectSemester("exams");
    if (stage === 3) cache("exams.events", [{ exameventid: "event1" }], "sem1");
    const html = render(ExamsSection);
    assert.match(html, /Loading…/);
    assert.doesNotMatch(html, /No exams scheduled/);
  }
  cache("exams.rows", [], "sem1", "event1");
  assert.match(render(ExamsSection), /No exams scheduled/);
});

test("all-past schedules stay collapsed with no extra filters for one event", () => {
  values.set("juet.portal.card.exams", "1");
  selectSemester("exams");
  cache("exams.sems", [semester]);
  cache("exams.events", [{ exameventid: "event1" }], "sem1");
  cache("exams.rows", [{ datetime: "01/01/2000", datetimeupto: "09:00 am to 11:00 am", subjectdesc: "PAST EXAM (CS101)", roomcode: "LT-4: LECTURE THEATER 4", seatno: "A-1" }], "sem1", "event1");
  const html = render(ExamsSection);
  assert.match(html, /class="exam-stop is-past"/);
  assert.match(html, /aria-label="Crushed"/);
  assert.match(html, /<details>/);
  assert.match(html, /Past exams/);
  assert.doesNotMatch(html, /Exam event/);
  assert.doesNotMatch(html, /Export upcoming exams/);
  assert.match(html, /<h3 class="exam-subject">Past Exam<\/h3>/);
  assert.doesNotMatch(html, /CS101|Cs101/);
  assert.match(html, /Room<\/span> LT-4/);
  assert.doesNotMatch(html, /LECTURE THEATER/);
  assert.doesNotMatch(html, /1 scheduled/);
});
