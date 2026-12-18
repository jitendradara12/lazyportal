import test from "node:test";
import assert from "node:assert/strict";

const {
  toNumber,
  toTerms,
  losesGrades,
  toCourses,
  isFail,
  gpaRange,
  formatGpa,
  formatCredits,
  totals,
  formatSubjectName,
} = await import("../src/lib/cgpa.ts");
const {
  GRADE_SCALE,
  gradeToPoint,
  forecastCoursesToGrades,
  pruneForecasts,
  projectForecasts,
} = await import("../src/lib/forecast.ts");

test("toNumber parses numbers and filters out empty or invalid values", () => {
  assert.equal(toNumber(42), 42);
  assert.equal(toNumber("8.75"), 8.75);
  assert.equal(toNumber(" 9.1 "), 9.1);
  assert.equal(toNumber(0), 0);
  assert.equal(toNumber("0"), 0);
  assert.equal(toNumber(null), null);
  assert.equal(toNumber(undefined), null);
  assert.equal(toNumber(""), null);
  assert.equal(toNumber("   "), null);
  assert.equal(toNumber("abc"), null);
  assert.equal(toNumber(Infinity), null);
  assert.equal(toNumber(-Infinity), null);
  assert.equal(toNumber(NaN), null);
});

test("toCourses normalizes course rows, computing points, maxPoints, and fail state", () => {
  assert.deepEqual(toCourses(null), []);
  assert.deepEqual(toCourses([]), []);

  const rows = [
    {
      subjectcode: "18B11CI311",
      subjectdesc: "DATA STRUCTURES",
      grade: "A",
      coursecredit: "4",
      gradepoint: "9",
    },
    {
      subjectno: "18B17CI371",
      subjectname: "DATA STRUCTURES LAB",
      gradeawarded: "A+",
      coursecreditpoint: 1.5,
      gradepoint: 10,
      minorsubject: "Y",
    },
    {
      subject: "PROJECT",
      gradecode: "F",
      credits: 3,
      gradepoint: 0,
      failflag: "Y",
    },
    {
      // empty row without code or name should be dropped
      grade: "A",
    },
  ];

  const courses = toCourses(rows);
  assert.equal(courses.length, 3);

  assert.deepEqual(courses[0], {
    code: "18B11CI311",
    name: "DATA STRUCTURES",
    grade: "A",
    credits: 4,
    gradePoint: 9,
    points: 36,
    maxPoints: 40,
    minor: false,
    fail: false,
  });

  assert.deepEqual(courses[1], {
    code: "18B17CI371",
    name: "DATA STRUCTURES LAB",
    grade: "A+",
    credits: 1.5,
    gradePoint: 10,
    points: 15,
    maxPoints: 15,
    minor: true,
    fail: false,
  });

  assert.deepEqual(courses[2], {
    code: "",
    name: "PROJECT",
    grade: "F",
    credits: 3,
    gradePoint: 0,
    points: 0,
    maxPoints: 30,
    minor: false,
    fail: true,
  });
});

test("totals correctly aggregates user's real semester 1 results and skips zero-credit audit courses", () => {
  const s1Rows = [
    { subjectcode: "CS101", subjectdesc: "Computer Programming", gradepoint: 10, coursecreditpoint: 4, grade: "O" },
    { subjectcode: "MA101", subjectdesc: "Engineering Mathematics", gradepoint: 8, coursecreditpoint: 4, grade: "A" },
    { subjectcode: "PH101", subjectdesc: "Engineering Physics-1", gradepoint: 5, coursecreditpoint: 4, grade: "C" },
    { subjectcode: "HS101", subjectdesc: "English", gradepoint: 7, coursecreditpoint: 3, grade: "B+" },
    { subjectcode: "CS201", subjectdesc: "Computer Programming Lab", gradepoint: 10, coursecreditpoint: 2, grade: "O" },
    { subjectcode: "ME201", subjectdesc: "Workshop Practices", gradepoint: 9, coursecreditpoint: 1.5, grade: "A+" },
    { subjectcode: "PH201", subjectdesc: "Engineering Physics Lab-1", gradepoint: 10, coursecreditpoint: 1, grade: "O" },
    { subjectcode: "HS001", subjectdesc: "Human Values and Professional Ethics", gradepoint: 0, coursecreditpoint: 0, grade: "AP" },
  ];

  const courses = toCourses(s1Rows);
  assert.equal(courses.length, 8);

  const t = totals(courses);
  assert.equal(t.count, 7);
  assert.equal(t.points, 156.5);
  assert.equal(t.max, 195);
  assert.equal(t.credits, 19.5);
  assert.ok(t.sgpa !== null);
  assert.equal(t.sgpa.toFixed(2), "8.03");
});

test("isFail identifies failing and incomplete grades", () => {
  assert.equal(isFail("F"), true);
  assert.equal(isFail("f"), true);
  assert.equal(isFail(" E "), true);
  assert.equal(isFail("I"), true);
  assert.equal(isFail("AB"), true);
  assert.equal(isFail("ab"), true);
  assert.equal(isFail("X"), true);

  assert.equal(isFail("A+"), false);
  assert.equal(isFail("A"), false);
  assert.equal(isFail("B+"), false);
  assert.equal(isFail("B"), false);
  assert.equal(isFail("C"), false);
  assert.equal(isFail("D"), false);
  assert.equal(isFail("P"), false);
  assert.equal(isFail("—"), false);
});

test("gpaRange determines tight chart y-range", () => {
  assert.deepEqual(gpaRange([]), { min: 0, max: 10 });

  const terms = [
    { sty: 1, sgpa: 7.5, cgpa: 7.5, credits: 20 },
    { sty: 2, sgpa: 8.2, cgpa: 7.85, credits: 20 },
  ];
  // min value is 7.5 -> Math.floor(7.5) - 1 = 6
  assert.deepEqual(gpaRange(terms), { min: 6, max: 10 });

  const lowTerms = [
    { sty: 1, sgpa: 1.5, cgpa: 1.5, credits: 20 },
  ];
  // min value is 1.5 -> Math.floor(1.5) - 1 = 0 (bounded by 0)
  assert.deepEqual(gpaRange(lowTerms), { min: 0, max: 10 });
});

test("formatGpa and formatCredits format numbers gracefully", () => {
  assert.equal(formatGpa(null), "—");
  assert.equal(formatGpa(8.5), "8.50");
  assert.equal(formatGpa(10), "10.00");
  assert.equal(formatGpa(0), "0.00");

  assert.equal(formatCredits(null), "—");
  assert.equal(formatCredits(24), "24");
  assert.equal(formatCredits(13.5), "13.5");
  assert.equal(formatCredits(1.5), "1.5");
  assert.equal(formatCredits(0), "0");
});

function card(stynumber, weights) {
  return { registrationid: String(stynumber), stynumber, rows: weights.map(([earnedcredit, gradepoint], index) =>
    ({ subjectcode: "C" + index, earnedcredit, gradepoint })) };
}

const history = [
  card(1, [[19, 8], [0.5, 9]]),
  card(2, [[11, 8], [11.5, 9]]),
  card(3, [[18, 8], [2, 9]]),
  card(4, [[3, 6], [4, 7], [4, 7], [3, 7], [1, 8], [1, 7], [1, 7], [1, 6], [3, 8]]),
];

test("grade cards give every semester's own SGPA and running credit-weighted CGPA", () => {
  const terms = toTerms([card(5, []), ...history.slice().reverse()]);
  assert.deepEqual(terms.map(t => t.points), [156.5, 191.5, 162, 147]);
  assert.deepEqual(terms.map(t => formatGpa(t.sgpa)), ["8.03", "8.51", "8.10", "7.00"]);
  assert.deepEqual(terms.map(t => formatGpa(t.cgpa)), ["8.03", "8.29", "8.23", "7.92"]);
  assert.deepEqual(terms[1].cumulative, { credits: 42, points: 348 });
  assert.deepEqual(terms[3].cumulative, { credits: 83, points: 657 });
  assert.equal(terms[3].courses.length, 9);
  assert.equal(projectForecasts(terms, {}).defaultCredits, 21);
  assert.equal(projectForecasts([], {}).defaultCredits, 21);
});

test("a refresh must retain each subject, but grades, order and registration IDs may change", () => {
  const before = card(1, [[4, 8], [3, 6]]);
  const updated = card(1, [[4, 9], [3, 6]]);
  updated.registrationid = "replacement";
  updated.rows.reverse();
  updated.rows[0].subjectcode = " c1 ";
  assert.equal(losesGrades([before], [updated]), false);
  updated.rows[0].subjectcode = "OTHER";
  assert.equal(losesGrades([before], [updated]), true);
  updated.rows[0].subjectcode = "C0";
  assert.equal(losesGrades([before], [updated]), true);
});

test("discovering earlier cards does not look like a lost subject when chart positions move", () => {
  const older = { registrationid: "a", registrationcode: "2024ODDSEM", rows: history[0].rows };
  const latest = { registrationid: "b", registrationcode: "2025EVESEM", rows: history[3].rows };
  assert.equal(losesGrades([latest], [latest, older]), false);
  assert.equal(losesGrades([older, latest], [latest]), true);
});

test("multiple registrations for a semester count each subject once and preserve later slots", () => {
  const extra = { ...card("1", [[19, 8]]), registrationid: "other" };
  extra.rows.push({ subjectcode: "LAB", earnedcredit: 1, gradepoint: 10 });
  const terms = toTerms([history[1], extra, history[0]]);
  assert.deepEqual(terms.map(t => t.sty), [1, 2]);
  assert.equal(terms[0].courses.length, 3);
  assert.deepEqual(terms[1].cumulative, { points: 358, credits: 43 });
  const dated = toTerms([
    { registrationcode: "2025EVESEM", rows: history[1].rows },
    { registrationcode: "2025EVEN", rows: history[1].rows },
    { registrationcode: "2024ODDSEM", rows: history[0].rows },
  ]);
  assert.equal(dated.length, 2);
  assert.deepEqual(dated[1].cumulative, { points: 348, credits: 42 });
});

test("conflicting grades for the same subject cannot silently change the cumulative result", () => {
  const clash = { ...card(1, [[19, 7]]), registrationid: "other" };
  for (const cards of [[clash, history[0]], [history[0], clash]]) {
    const terms = toTerms([...cards, history[1]]);
    assert.equal(terms[0].sgpa, null);
    assert.equal(terms[1].cgpa, null);
    assert.equal(losesGrades([history[0]], cards), true);
  }
});

test("unrounded grade-card weights override any summary fields and feed projections", () => {
  const first = card(1, [[1.25, 7], [2, 8]]);
  Object.assign(first.rows[0], { sgpapoints: 10, points: 9 });
  const terms = toTerms([first, card(2, [[1, 6]])]);
  assert.equal(terms[0].points, 24.75);
  assert.equal(formatCredits(terms[0].points), "24.75");
  assert.equal(terms[1].cgpa, 30.75 / 4.25);
  assert.equal(projectForecasts(terms, { 3: { sgpa: 9, credits: 2 } }).terms[2].cgpa, 48.75 / 6.25);
  assert.equal(formatGpa(8.075), "8.08");
});

test("incomplete semesters prevent partial CGPA and projections, but preserve independent SGPAs", () => {
  for (const gradepoint of [null, "", false, -1, 11, "abc"]) {
    const terms = toTerms([card(1, [[1, 8], [2, gradepoint]]), history[1]]);
    assert.equal(terms[0].sgpa, null);
    assert.equal(terms[1].sgpa, 191.5 / 22.5);
    assert.equal(terms[1].cgpa, null);
    assert.equal(projectForecasts(terms, { 3: { sgpa: 9 } }).terms[2].cgpa, null);
  }
  for (const cards of [
    [history[0], history[2]],
    [history[0], card(2, []), history[2]],
    [{ registrationcode: "2025ODDSEM", rows: history[2].rows },
     { registrationcode: "2024ODDSEM", rows: history[0].rows }],
  ]) {
    const terms = toTerms(cards);
    assert.deepEqual(terms.map(t => formatGpa(t.sgpa)), ["8.03", "—", "8.10"]);
    assert.equal(terms[2].cgpa, null);
  }
});

test("formatSubjectName preserves technical acronyms, Roman numerals, mixed tokens, minor words, and hyphen spacing", () => {
  assert.equal(formatSubjectName("INTRODUCTION TO 3D PRINTING"), "Introduction to 3D Printing");
  assert.equal(formatSubjectName("UI/UX LAB"), "UI/UX Lab");
  assert.equal(formatSubjectName("DBMS LAB"), "DBMS Lab");
  assert.equal(formatSubjectName("ENGINEERING PHYSICS-1"), "Engineering Physics-1");
  assert.equal(formatSubjectName("ENGINEERING PHYSICS- 1"), "Engineering Physics-1");
  assert.equal(formatSubjectName("ENGINEERING PHYSICS -1"), "Engineering Physics-1");
  assert.equal(formatSubjectName("ENGINEERING PHYSICS - 2"), "Engineering Physics - 2");
  assert.equal(formatSubjectName("INTERNET OF THINGS (IOT) AND NOSQL"), "Internet of Things (IoT) and NoSQL");
  assert.equal(formatSubjectName("SQL/NOSQL FOR BIG DATA"), "SQL/NoSQL for Big Data");
  assert.equal(formatSubjectName("DATA STRUCTURES AND ALGORITHMS (DSA)"), "Data Structures and Algorithms (DSA)");
  assert.equal(formatSubjectName("AI/ML, DL AND NLP IN CS"), "AI/ML, DL and NLP in CS");
  assert.equal(formatSubjectName("COA, OS, CN AND OOP/OOPS"), "COA, OS, CN and OOP/OOPS");
  assert.equal(formatSubjectName("VLSI, CMOS, FPGA, DSP AND PCB DESIGN"), "VLSI, CMOS, FPGA, DSP and PCB Design");
  assert.equal(formatSubjectName("2D/4D CAD/CAM AND CNC LAB"), "2D/4D CAD/CAM and CNC Lab");
  assert.equal(formatSubjectName("HTML/CSS/XML/PHP API WITH TCP/IP AND HTTP ON AWS"), "HTML/CSS/XML/PHP API with TCP/IP and HTTP on AWS");
  assert.equal(formatSubjectName("RDBMS, DAA, ICT, IT, CSE, ECE, ME, CE, IPR, HRM, ERP"), "RDBMS, DAA, ICT, IT, CSE, ECE, ME, CE, IPR, HRM, ERP");
  assert.equal(formatSubjectName("ENGINEERING MATHEMATICS - I II III IV V VI"), "Engineering Mathematics - I II III IV V VI");
  assert.equal(formatSubjectName("SYSTEMS: IN PRACTICE BY DESIGN - FOR ALL"), "Systems: In Practice by Design - For All");
  assert.equal(formatSubjectName("   "), "");
});

test("GRADE_SCALE and gradeToPoint map JUET letter grades accurately", () => {
  assert.equal(GRADE_SCALE.length, 8);
  assert.equal(gradeToPoint("O"), 10);
  assert.equal(gradeToPoint("A+"), 9);
  assert.equal(gradeToPoint("a"), 8);
  assert.equal(gradeToPoint(" B+ "), 7);
  assert.equal(gradeToPoint("B"), 6);
  assert.equal(gradeToPoint("C"), 5);
  assert.equal(gradeToPoint("P"), 4);
  assert.equal(gradeToPoint("F"), 0);
  assert.equal(gradeToPoint("AP"), null);
  assert.equal(gradeToPoint("—"), null);
  assert.equal(gradeToPoint(""), null);
});

test("forecastCoursesToGrades integrates with totals and handles F and zero-credit courses", () => {
  const courses = [
    { id: "1", name: "DBMS", credits: 4, grade: "O" },
    { id: "2", name: "OS", credits: 4, grade: "A+" },
    { id: "3", name: "Algorithms", credits: 3, grade: "A" },
    { id: "4", name: "Elective", credits: 3, grade: "F" },
    { id: "5", name: "Audit", credits: 0, grade: "P" },
  ];
  const grades = forecastCoursesToGrades(courses);
  assert.equal(grades.length, 5);
  assert.equal(grades[3].fail, true);
  assert.equal(grades[3].points, 0);
  assert.equal(grades[3].maxPoints, 30);

  const sum = totals(grades);
  assert.equal(sum.count, 4);
  assert.equal(sum.credits, 14);
  assert.equal(sum.points, 100);
  assert.equal(sum.max, 140);
  assert.equal(formatGpa(sum.sgpa), "7.14");
});

test("projectForecasts merges slider and course forecasts and computes running CGPA", () => {
  const realTerms = toTerms(history);
  const { terms: projected } = projectForecasts(realTerms, {
    4: { sgpa: 10, credits: 25 }, // ignored because S4 is an actual term
    5: { sgpa: 175 / 21, credits: 21 },
    6: {
      sgpa: 5,
      useCourses: true,
      courses: [
        { id: "c1", name: "AI", credits: 4, grade: "O" },
        { id: "c2", name: "ML", credits: 4, grade: "A+" },
        { id: "c3", name: "NLP", credits: 2, grade: "A" },
      ],
    },
    7: { sgpa: 12 }, // clamped to 10, defaults to 21 credits
  });

  assert.equal(projected.length, 7);
  assert.equal(projected[3].forecasted, undefined);
  assert.equal(formatGpa(projected[3].cgpa), "7.92");

  const s5 = projected[4];
  assert.equal(s5.sty, 5);
  assert.equal(s5.forecasted, true);
  assert.equal(s5.credits, 21);
  assert.equal(Math.round(s5.points), 175);
  assert.equal(formatGpa(s5.cgpa), "8.00");

  const s6 = projected[5];
  assert.equal(s6.sty, 6);
  assert.equal(s6.forecasted, true);
  assert.equal(s6.credits, 10);
  assert.equal(s6.points, 92);
  assert.equal(formatGpa(s6.sgpa), "9.20");
  // cumulative up to S6: (657 + 175 + 92) / (83 + 21 + 10) = 924 / 114 = 8.1052...
  assert.equal(formatGpa(s6.cgpa), "8.11");

  const s7 = projected[6];
  assert.equal(s7.sty, 7);
  assert.equal(s7.forecasted, true);
  assert.equal(s7.sgpa, 10);
  assert.equal(s7.credits, 21);
  assert.equal(s7.points, 210);
  // cumulative up to S7: (924 + 210) / (114 + 21) = 1134 / 135 = 8.40
  assert.equal(formatGpa(s7.cgpa), "8.40");
});

test("pruneForecasts and projectForecasts reconcile forecasts when portal recovers from empty to S1-S4", () => {
  const savedForecasts = {
    1: { sgpa: 9.0, credits: 21 },
    5: { sgpa: 8.5, credits: 21 },
  };

  // Before upstream publishes results, both S1 and S5 are kept
  assert.equal(pruneForecasts([], savedForecasts), savedForecasts);

  // Portal recovers with real S1-S4
  const realTerms = toTerms(history);
  const pruned = pruneForecasts(realTerms, savedForecasts);
  assert.deepEqual(Object.keys(savedForecasts), ["1", "5"]);
  assert.equal(pruneForecasts(realTerms, pruned), pruned);
  assert.deepEqual(pruned, { 5: { sgpa: 8.5, credits: 21 } });

  const { terms: projected } = projectForecasts(realTerms, savedForecasts);
  assert.equal(projected.length, 5);
  assert.equal(projected[0].forecasted, undefined);
  assert.equal(formatGpa(projected[0].sgpa), "8.03");
  assert.equal(projected[4].sty, 5);
  assert.equal(projected[4].forecasted, true);
  // (657 + 8.5 * 21) / (83 + 21) = 835.5 / 104 = 8.03365...
  assert.equal(formatGpa(projected[4].cgpa), "8.03");
});

test("pruneForecasts drops S5 forecast once upstream publishes S5", () => {
  const s1ToS5 = toTerms([
    ...history,
    card(5, [[12, 8], [8, 9]]),
  ]);
  const savedForecasts = { 5: { sgpa: 9.0, credits: 21 } };

  assert.deepEqual(pruneForecasts(s1ToS5, savedForecasts), {});

  const { terms: projected } = projectForecasts(s1ToS5, savedForecasts);
  assert.equal(projected.length, 5);
  assert.equal(projected.some((t) => Boolean(t.forecasted)), false);
  assert.equal(projected[4].sgpa, 8.4);
  assert.equal(projected[4].cgpa, 825 / 103);
});

test("use course credits and semester points, including failed courses", () => {
  const [failed, audit, fractional] = toCourses([
    { subjectcode: "X", course_credits: 4, earned_credit: 0, passfail: "Fail", gradepoint: 0 },
    { subjectcode: "Y", course_credits: 0 },
    { subjectcode: "Z", earned_credit: 1.5, gradepoint: 8 },
  ]);
  assert.equal(failed.fail, true);
  assert.equal(failed.credits, 4);
  assert.equal(toCourses([{ subjectcode: "F", earned_credit: 0, passfail: "Fail" }])[0].credits, null);
  assert.equal(audit.credits, 0);
  assert.equal(fractional.credits, 1.5);
  assert.equal(totals([failed, audit, fractional]).max, 55);
});
