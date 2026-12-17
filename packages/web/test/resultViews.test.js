import { test } from "node:test";
import assert from "node:assert/strict";
import { values, session, sessionCacheKey, semester, cache, selectSemester, render } from "./fixtures/views.js";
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
  assert.doesNotMatch(marksHtml, /Filter marks by test|role="tablist"|score-progress/);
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

test("semester details use published credits and distinguish unknown from non-credit", async () => {
  const { CgpaPanel } = await load("/src/sections/cgpa.tsx");
  cache("marks.cgpa.latest", { student: { studentid: "s" }, currentsem: 1,
    semesters: [{ stynumber: 1, sgpa: 8, cgpa: 8, totalcoursecredit: 4, totalpointsecuredsgpa: 32 }] });
  const course = { subjectcode: "CS", course_credits: 4, earned_credit: 4, gradepoint: 8, sgpapoint: 32, grade: "A" };
  cache("marks.cgpa.detail", { semesterList: [course] }, 1);
  const html = render(CgpaPanel);
  assert.match(html, /32 points ÷ 4 credits/);
  assert.doesNotMatch(html, /Non-credit/);
  cache("marks.cgpa.detail", { semesterList: [course, { subjectcode: "UNKNOWN" }] }, 1);
  assert.match(render(CgpaPanel), /Credits unavailable/);
  assert.doesNotMatch(render(CgpaPanel), /<tfoot>/);
});

test("outages and missing lists preserve the last successful results and schedule", async () => {
  const { features } = await import("@juet/core");
  const { getCached, requestFeature, setCached } = await load("/src/hooks/useFeature.ts");
  const key = sessionCacheKey("marks.cgpa.latest", session);
  const terms = { semesters: [{ stynumber: 1 }] };
  setCached(key, terms);
  const outage = { post: async () => { throw Object.assign(new Error("Busy"), { status: 500 }); } };
  await assert.rejects(requestFeature(key, () => features.getSgpaLatest(outage, session)), /Busy/);
  assert.deepEqual(getCached(key).data, terms);
  const schedule = sessionCacheKey("exams.rows", session, "sem1", "e1");
  const exams = [{ subjectdesc: "Demo" }];
  setCached(schedule, exams);
  const read = response => requestFeature(schedule, () => features.getExamSchedule({ post: async () => ({ response }) }, session, semester));
  await assert.rejects(read({}), { code: "INVALID_RESPONSE" });
  assert.deepEqual(getCached(schedule).data, exams);
  await read({ subjectinfo: [] });
  assert.deepEqual(getCached(schedule).data, []);
});
