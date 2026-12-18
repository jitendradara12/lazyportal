import { expect } from "@playwright/test";
import { mockPortal, SESSION } from "./helpers.js";

export const gradeCards = [
  { registrationid: "r1", stynumber: 1, rows: [
    { subjectcode: "CS101", subjectdesc: "Computer Programming", gradepoint: 10, earnedcredit: 4, grade: "O", fail: "N" },
    { subjectcode: "MA101", subjectdesc: "Engineering Mathematics", gradepoint: 8, earnedcredit: 4, grade: "A", fail: "N" },
    { subjectcode: "PH101", subjectdesc: "Engineering Physics-1", gradepoint: 5, earnedcredit: 4, grade: "C", fail: "N" },
    { subjectcode: "HS101", subjectdesc: "English", gradepoint: 7, earnedcredit: 3, grade: "B+", fail: "N" },
    { subjectcode: "CS201", subjectdesc: "Computer Programming Lab", gradepoint: 10, earnedcredit: 2, grade: "O", fail: "N" },
    { subjectcode: "ME201", subjectdesc: "Workshop Practices", gradepoint: 9, earnedcredit: 1.5, grade: "A+", fail: "N" },
    { subjectcode: "PH201", subjectdesc: "Engineering Physics Lab-1", gradepoint: 10, earnedcredit: 1, grade: "O", fail: "N" },
    { subjectcode: "HS001", subjectdesc: "Human Values and Professional Ethics", gradepoint: 0, earnedcredit: 0, grade: "AP", fail: "N" },
  ] },
  { registrationid: "r2", stynumber: 2, rows: [
    { subjectcode: "CS201", subjectdesc: "DATA STRUCTURES AND ALGORITHMS (DSA)", gradepoint: 9, earnedcredit: 4, grade: "A+", fail: "N" },
    { subjectcode: "ME202", subjectdesc: "INTRODUCTION TO 3D PRINTING", gradepoint: 10, earnedcredit: 3, grade: "O", fail: "N" },
    { subjectcode: "PH202", subjectdesc: "ENGINEERING PHYSICS - 2", gradepoint: 9, earnedcredit: 4, grade: "A+", fail: "N" },
    { subjectcode: "MA201", subjectdesc: "DISCRETE MATHEMATICS", gradepoint: 7, earnedcredit: 4, grade: "B+", fail: "N" },
    { subjectcode: "CS205", subjectdesc: "INTERNET OF THINGS (IOT) AND NOSQL", gradepoint: 8, earnedcredit: 3, grade: "A", fail: "N" },
    { subjectcode: "CS271", subjectdesc: "DBMS LAB", gradepoint: 9, earnedcredit: 1.5, grade: "A+", fail: "N" },
    { subjectcode: "CS272", subjectdesc: "UI/UX LAB", gradepoint: 10, earnedcredit: 1, grade: "O", fail: "N" },
    { subjectcode: "EC201", subjectdesc: "DIGITAL ELECTRONICS", gradepoint: 7, earnedcredit: 2, grade: "B+", fail: "N" },
  ] },
  { registrationid: "r3", stynumber: 3, rows: [
    { subjectcode: "CS301", subjectdesc: "DESIGN AND ANALYSIS OF ALGORITHMS", gradepoint: 9, earnedcredit: 4, grade: "A+", fail: "N" },
    { subjectcode: "CS302", subjectdesc: "OBJECT ORIENTED PROGRAMMING", gradepoint: 8, earnedcredit: 4, grade: "A", fail: "N" },
    { subjectcode: "CS303", subjectdesc: "COMPUTER NETWORKS", gradepoint: 8, earnedcredit: 4, grade: "A", fail: "N" },
    { subjectcode: "EC301", subjectdesc: "MICROPROCESSORS AND INTERFACING", gradepoint: 7, earnedcredit: 3, grade: "B+", fail: "N" },
    { subjectcode: "MA301", subjectdesc: "NUMERICAL METHODS", gradepoint: 8, earnedcredit: 3, grade: "A", fail: "N" },
    { subjectcode: "CS371", subjectdesc: "DAA LAB", gradepoint: 9, earnedcredit: 1, grade: "A+", fail: "N" },
    { subjectcode: "CS372", subjectdesc: "OOP LAB", gradepoint: 8, earnedcredit: 1, grade: "A", fail: "N" },
  ] },
  { registrationid: "r4", stynumber: 4, rows: [
    { subjectcode: "CS401", subjectdesc: "OPERATING SYSTEMS", gradepoint: 8, earnedcredit: 4, grade: "A", fail: "N" },
    { subjectcode: "CS402", subjectdesc: "DATABASE MANAGEMENT SYSTEMS", gradepoint: 7, earnedcredit: 4, grade: "B+", fail: "N" },
    { subjectcode: "CS403", subjectdesc: "COMPUTER ORGANIZATION AND ARCHITECTURE", gradepoint: 6, earnedcredit: 4, grade: "B", fail: "N" },
    { subjectcode: "MA401", subjectdesc: "PROBABILITY AND STATISTICS", gradepoint: 7, earnedcredit: 3, grade: "B+", fail: "N" },
    { subjectcode: "HS401", subjectdesc: "ENGINEERING ECONOMICS", gradepoint: 5, earnedcredit: 3, grade: "C", fail: "N" },
    { subjectcode: "CS471", subjectdesc: "OS LAB", gradepoint: 10, earnedcredit: 1, grade: "O", fail: "N" },
    { subjectcode: "CS472", subjectdesc: "DBMS LAB", gradepoint: 9, earnedcredit: 1, grade: "A+", fail: "N" },
    { subjectcode: "CS473", subjectdesc: "COA LAB", gradepoint: 8, earnedcredit: 1, grade: "A", fail: "N" },
  ] },
];

export async function setup(page) {
  await mockPortal(page);
  const requests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
  });
  await page.addInitScript(({ session, cards }) => {
    localStorage.setItem("juet.portal.session.v1", JSON.stringify(session));
    localStorage.setItem("juet.portal.install.dismissedAt.v1", String(Date.now()));
    const semesters = [
      { registrationid: "current", registrationcode: "2026ODDSEM" },
      { registrationid: "past", registrationcode: "2026EVESEM" },
    ];
    const cache = (feature, data, parts = []) => {
      const key = [feature, session.username, session.instituteid, ...parts].map(encodeURIComponent).join(":");
      localStorage.setItem(`juet.cache.${key}`, JSON.stringify({ data: feature.startsWith("marks.") ? { ...data, historyRecovered: true } : data, updatedAt: Date.now() }));
    };
    cache("att.initial", { header: {}, semesters, rows: [] });
    cache("att.lov", { header: {}, semesters });
    cache("marks.latest", { semesters, rows: [
      { subjectcode: "CS109", subjectdesc: "COMPUTER NETWORKS", eventcode: "TEST-3", obtainedmarks: "28.5", fullmarks: "35" },
      { subjectcode: "CS109", subjectdesc: "COMPUTER NETWORKS", eventcode: "TEST-1", obtainedmarks: "9", fullmarks: "15" },
      { subjectcode: "CS109", subjectdesc: "COMPUTER NETWORKS", eventcode: "TEST-2", obtainedmarks: "20", fullmarks: "25" },
      { subjectcode: "CS110", subjectdesc: "THEORY OF COMPUTATION", eventcode: "TEST-1", obtainedmarks: "14", fullmarks: "15" },
      { subjectcode: "CS110", subjectdesc: "THEORY OF COMPUTATION", eventcode: "TEST-2", obtainedmarks: "21", fullmarks: "25" },
      { subjectcode: "CS212", subjectdesc: "COMPUTER NETWORKS LAB", eventcode: "P-1", obtainedmarks: "9", fullmarks: "15" },
      { subjectcode: "MA106", subjectdesc: "PROBABILITY THEORY AND RANDOM PROCESSES", eventcode: "TEST-1", obtainedmarks: "7.5", fullmarks: "15" },
      { subjectcode: "PH304", subjectdesc: "MATERIALS SCIENCE AND APPLICATIONS", eventcode: "TEST-1", obtainedmarks: "0", fullmarks: "15" },
      { subjectcode: "HS301", subjectdesc: "CONCEPTS OF ECONOMICS", eventcode: "TEST-1", obtainedmarks: "AB", fullmarks: "15" },
    ] });
    cache("marks.detail", { rows: [
      { subjectcode: "CS109", subjectdesc: "COMPUTER NETWORKS", eventcode: "TEST-1", obtainedmarks: 10, fullmarks: 15 },
      { subjectcode: "CS109", subjectdesc: "COMPUTER NETWORKS", eventcode: "TEST-2", obtainedmarks: 15, fullmarks: 25 },
    ] }, ["past"]);
    cache("marks.cgpa.cards", { branchid: "b", programid: "p", cards });
  }, { session: { ...SESSION, enrollmentno: "241B123" }, cards: gradeCards });
  await page.goto("/#marks");
  await expect(page.getByRole("heading", { name: "Results", exact: true })).toBeVisible();
  await expect(page.locator(".score-card")).toHaveCount(6);
  return requests;
}

export const course = (page, code) => page.locator(".score-card").filter({ has: page.locator(".att-code", { hasText: code }) });
