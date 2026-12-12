import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { values, session, semester, cache, selectSemester, render } from "./fixtures/views.js";
import { load } from "./fixtures/ssr.js";

const { FacultySection, groupCoursesAndFaculty } = await load("/src/sections/faculty.tsx");
const { MorePage } = await load("/src/pages/MorePage.tsx");

test("FacultySection unifies course metadata and faculty assignments into one grouped list", () => {
  const grouped = groupCoursesAndFaculty(
    [
      { subjectcode: "CS109", employeename: "DR. AMIT KUMAR", subjectcomponentcode: "L", credits: 4 },
      { subjectcode: "CS109", employeename: "DR. AMIT KUMAR", subjectcomponentcode: "T", credits: 4 },
      { subjectcode: "CS109", employeename: "PROF. NEHA SHARMA", subjectcomponentcode: "P", credits: 4 },
    ],
    new Map([["CS109", { name: "Computer Networks", type: "Core" }]]),
  );
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].courseName, "Computer Networks");
  assert.equal(grouped[0].courseType, "Core");
  assert.equal(grouped[0].credits, "4");
  assert.deepEqual(grouped[0].instructors, [
    { name: "Dr. Amit Kumar", components: ["L", "T"] },
    { name: "Prof. Neha Sharma", components: ["P"] },
  ]);

  values.set("juet.portal.card.faculty", "1");
  selectSemester("faculty");
  cache("faculty.lov", [semester]);
  cache("faculty.detail", {
    totalcreditpoints: 20,
    rows: [
      { subjectcode: "CS109", employeename: "DR. AMIT KUMAR", subjectcomponentcode: "L", credits: 4 },
    ],
  }, "sem1");
  cache("att.initial", {
    semesters: [semester],
    rows: [{ subjectcode: "CS109", subjectdesc: "COMPUTER NETWORKS", subjecttypedesc: "CORE" }],
  });
  const html = render(FacultySection);
  assert.match(html, /Faculty &amp; courses/);
  assert.match(html, /Computer Networks/);
  assert.match(html, /Dr\. Amit Kumar/);
  assert.match(html, /Core/);
  assert.match(html, /4 cr/);
});

test("MorePage renders Appearance theme selector alongside Default attendance target", () => {
  const html = renderToStaticMarkup(createElement(MorePage, {
    session,
    onLogout() {},
    onSelectInstitute() {},
    discreet: false,
    onDiscreetChange() {},
  }));
  assert.match(html, /Appearance/);
  assert.match(html, /aria-label="System"/);
  assert.match(html, /aria-label="Light"/);
  assert.match(html, /aria-label="Dark"/);
  assert.doesNotMatch(html, /Registered subjects/, "duplicate Subjects card is merged into Faculty & courses");
});
