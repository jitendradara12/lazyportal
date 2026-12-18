import test from "node:test";
import assert from "node:assert/strict";
import { gradeCard, gradeCardSummary, gradeHistory } from "../src/lib/gradeCards.ts";
import { formatGpa, publishedTerms } from "../src/lib/cgpa.ts";

import { projectForecasts } from "../src/lib/forecast.ts";

const paper = (subjectcode, credits, gradepoint) => ({ subjectcode, credits, gradepoint });
const semesters = [
  { registrationid: "3", registrationcode: "2026ODDSEM" },
  { registrationid: "1", registrationcode: "2025ODDSEM" },
  { registrationid: "2", registrationcode: "2026EVESEM" },
];

test("card history ends at the selected term and rejects gaps, duplicates and uncertain periods", () => {
  const [third, first, second] = semesters;
  assert.deepEqual(gradeHistory(semesters, "1"), []);
  assert.deepEqual(gradeHistory([{ ...first, stynumber: 1 }], "1"), ["1"]);
  assert.deepEqual(gradeHistory(semesters, "2"), ["1", "2"]);
  assert.deepEqual(gradeHistory(semesters, "3"), ["1", "2", "3"]);
  assert.equal(gradeHistory([first, third], "3"), null);
  assert.equal(gradeHistory([third, ...semesters], "3"), null);
  assert.equal(gradeHistory([third, { ...second, stynumber: 2 }], "3"), null);
  assert.equal(gradeHistory([first, { ...second, registrationcode: "Special" }], "2"), null);
});

test("CGPA uses raw points with fractional credits and includes zero-point attempts", () => {
  const cards = {
    1: [paper("A", "1.5", 9), paper("Audit", 0, null)],
    2: [paper("B", 3, 0), { subjectcode: "C", course_credits: 2, sgpapoint: "16" }],
  };
  const result = gradeCardSummary(["1", "2"], id => cards[id]);
  assert.equal(result.credits, 6.5);
  assert.equal(result.points, 29.5);
  assert.equal(formatGpa(result.cgpa), "4.54");
  assert.equal(formatGpa(7.685), "7.69");
  assert.equal(gradeCard(cards[1]).sum.sgpa, 9);
});

test("missing cards are recoverable, ambiguous attempts and partial rows never produce a total", () => {
  const first = paper("A", 4, 8);
  assert.deepEqual(gradeCardSummary(["1", "2"], id => id === "1" ? [first] : []),
    { state: "missing", missing: ["2"] });
  for (const row of [{}, paper(" a ", 1, 6), paper("B", 2, null), paper("B", 1, 12),
    { subjectcode: "B", grade: "F", earnedcredit: 0, gradepoint: 0 }]) {
    assert.equal(gradeCard([first, row]).sum, null);
  }
  for (const row of [paper("a", 4, 9), { ...paper("B", 4, 9), minorsubject: "Y" }]) {
    assert.equal(gradeCardSummary(["1", "2"], id => [id === "1" ? first : row]).state, "incomplete");
  }
});

test("empty numbered terms leave the fallback available and exact points can supply missing SGPA", () => {
  const terms = publishedTerms([{ stynumber: 3 }, { stynumber: 2, sgpa: 0 },
    { stynumber: 1, totalpointsecuredsgpa: 147, totalcoursecredit: 21 }]);
  assert.deepEqual(terms.map(t => t.sgpa), [7, 0]);
});

test("official CGPA takes priority and gaps never inherit a partial average", () => {
  const terms = publishedTerms([
    { stynumber: 1, totalcoursecredit: 20, totalpointsecuredsgpa: 160, cgpa: 8.1 },
    { stynumber: 2, totalcoursecredit: 21, totalpointsecuredsgpa: 147 },
    { stynumber: 4, totalcoursecredit: 18, totalpointsecuredsgpa: 144 },
    { stynumber: 5, sgpa: 7.0, cgpa: 7.8 },
  ]);
  assert.deepEqual(projectForecasts(terms, {}).terms.map(t => t.cgpa), [8.1, 307 / 41, null, 7.8]);
  assert.equal(projectForecasts([{ ...terms[0], credits: null }, terms[1]], {}).terms[1].cgpa, null);
});
