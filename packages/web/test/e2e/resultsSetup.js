import { expect } from "@playwright/test";
import { mockPortal, SESSION } from "./helpers.js";

export async function setup(page) {
  await mockPortal(page);
  const requests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push(request.url());
  });
  await page.addInitScript((session) => {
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
    cache("marks.cgpa.latest", {
      student: { studentid: "12345", stynumber: 4 },
      currentsem: 4,
      semesters: [
        { stynumber: 1, sgpa: 8.03, cgpa: 8.03, earnedcredit: 19.5 },
        { stynumber: 2, sgpa: 8.51, cgpa: 8.29, earnedcredit: 22.5 },
        { stynumber: 3, sgpa: 8.1, cgpa: 8.23, earnedcredit: 20 },
        { stynumber: 4, sgpa: 7.0, cgpa: 7.92, earnedcredit: 21 },
      ],
    });
    const s1Detail = {
      semesterList: [
        { subjectcode: "CS101", subjectdesc: "Computer Programming", gradepoint: 10, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 40, grade: "O", fail: "N" },
        { subjectcode: "MA101", subjectdesc: "Engineering Mathematics", gradepoint: 8, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 32, grade: "A", fail: "N" },
        { subjectcode: "PH101", subjectdesc: "Engineering Physics-1", gradepoint: 5, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 20, grade: "C", fail: "N" },
        { subjectcode: "HS101", subjectdesc: "English", gradepoint: 7, coursecreditpoint: 3, earnedcredit: 3, sgpapoints: 21, grade: "B+", fail: "N" },
        { subjectcode: "CS201", subjectdesc: "Computer Programming Lab", gradepoint: 10, coursecreditpoint: 2, earnedcredit: 2, sgpapoints: 20, grade: "O", fail: "N" },
        { subjectcode: "ME201", subjectdesc: "Workshop Practices", gradepoint: 9, coursecreditpoint: 1.5, earnedcredit: 1.5, sgpapoints: 13.5, grade: "A+", fail: "N" },
        { subjectcode: "PH201", subjectdesc: "Engineering Physics Lab-1", gradepoint: 10, coursecreditpoint: 1, earnedcredit: 1, sgpapoints: 10, grade: "O", fail: "N" },
        { subjectcode: "HS001", subjectdesc: "Human Values and Professional Ethics", gradepoint: 0, coursecreditpoint: 0, earnedcredit: 0, sgpapoints: 0, grade: "AP", fail: "N" },
      ],
    };
    const s2Detail = {
      semesterList: [
        { subjectcode: "CS201", subjectdesc: "DATA STRUCTURES AND ALGORITHMS (DSA)", gradepoint: 9, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 36, grade: "A+", fail: "N" },
        { subjectcode: "ME202", subjectdesc: "INTRODUCTION TO 3D PRINTING", gradepoint: 10, coursecreditpoint: 3, earnedcredit: 3, sgpapoints: 30, grade: "O", fail: "N" },
        { subjectcode: "PH202", subjectdesc: "ENGINEERING PHYSICS - 2", gradepoint: 9, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 36, grade: "A+", fail: "N" },
        { subjectcode: "MA201", subjectdesc: "DISCRETE MATHEMATICS", gradepoint: 7, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 28, grade: "B+", fail: "N" },
        { subjectcode: "CS205", subjectdesc: "INTERNET OF THINGS (IOT) AND NOSQL", gradepoint: 8, coursecreditpoint: 3, earnedcredit: 3, sgpapoints: 24, grade: "A", fail: "N" },
        { subjectcode: "CS271", subjectdesc: "DBMS LAB", gradepoint: 9, coursecreditpoint: 1.5, earnedcredit: 1.5, sgpapoints: 13.5, grade: "A+", fail: "N" },
        { subjectcode: "CS272", subjectdesc: "UI/UX LAB", gradepoint: 10, coursecreditpoint: 1, earnedcredit: 1, sgpapoints: 10, grade: "O", fail: "N" },
        { subjectcode: "EC201", subjectdesc: "DIGITAL ELECTRONICS", gradepoint: 7, coursecreditpoint: 2, earnedcredit: 2, sgpapoints: 14, grade: "B+", fail: "N" },
      ],
    };
    const s3Detail = {
      semesterList: [
        { subjectcode: "CS301", subjectdesc: "DESIGN AND ANALYSIS OF ALGORITHMS", gradepoint: 9, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 36, grade: "A+", fail: "N" },
        { subjectcode: "CS302", subjectdesc: "OBJECT ORIENTED PROGRAMMING", gradepoint: 8, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 32, grade: "A", fail: "N" },
        { subjectcode: "CS303", subjectdesc: "COMPUTER NETWORKS", gradepoint: 8, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 32, grade: "A", fail: "N" },
        { subjectcode: "EC301", subjectdesc: "MICROPROCESSORS AND INTERFACING", gradepoint: 7, coursecreditpoint: 3, earnedcredit: 3, sgpapoints: 21, grade: "B+", fail: "N" },
        { subjectcode: "MA301", subjectdesc: "NUMERICAL METHODS", gradepoint: 8, coursecreditpoint: 3, earnedcredit: 3, sgpapoints: 24, grade: "A", fail: "N" },
        { subjectcode: "CS371", subjectdesc: "DAA LAB", gradepoint: 9, coursecreditpoint: 1, earnedcredit: 1, sgpapoints: 9, grade: "A+", fail: "N" },
        { subjectcode: "CS372", subjectdesc: "OOP LAB", gradepoint: 8, coursecreditpoint: 1, earnedcredit: 1, sgpapoints: 8, grade: "A", fail: "N" },
      ],
    };
    const s4Detail = {
      semesterList: [
        { subjectcode: "CS401", subjectdesc: "OPERATING SYSTEMS", gradepoint: 8, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 32, grade: "A", fail: "N" },
        { subjectcode: "CS402", subjectdesc: "DATABASE MANAGEMENT SYSTEMS", gradepoint: 7, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 28, grade: "B+", fail: "N" },
        { subjectcode: "CS403", subjectdesc: "COMPUTER ORGANIZATION AND ARCHITECTURE", gradepoint: 6, coursecreditpoint: 4, earnedcredit: 4, sgpapoints: 24, grade: "B", fail: "N" },
        { subjectcode: "MA401", subjectdesc: "PROBABILITY AND STATISTICS", gradepoint: 7, coursecreditpoint: 3, earnedcredit: 3, sgpapoints: 21, grade: "B+", fail: "N" },
        { subjectcode: "HS401", subjectdesc: "ENGINEERING ECONOMICS", gradepoint: 5, coursecreditpoint: 3, earnedcredit: 3, sgpapoints: 15, grade: "C", fail: "N" },
        { subjectcode: "CS471", subjectdesc: "OS LAB", gradepoint: 10, coursecreditpoint: 1, earnedcredit: 1, sgpapoints: 10, grade: "O", fail: "N" },
        { subjectcode: "CS472", subjectdesc: "DBMS LAB", gradepoint: 9, coursecreditpoint: 1, earnedcredit: 1, sgpapoints: 9, grade: "A+", fail: "N" },
        { subjectcode: "CS473", subjectdesc: "COA LAB", gradepoint: 8, coursecreditpoint: 1, earnedcredit: 1, sgpapoints: 8, grade: "A", fail: "N" },
      ],
    };
    cache("marks.cgpa.detail", s1Detail, [1]);
    cache("marks.cgpa.detail", s2Detail, [2]);
    cache("marks.cgpa.detail", s3Detail, [3]);
    cache("marks.cgpa.detail", s4Detail, [4]);
  }, { ...SESSION, enrollmentno: "241B123" });
  await page.goto("/#marks");
  await expect(page.getByRole("heading", { name: "Results", exact: true })).toBeVisible();
  await expect(page.locator(".score-card")).toHaveCount(6);
  return requests;
}

export const course = (page, code) => page.locator(".score-card").filter({ has: page.locator(".att-code", { hasText: code }) });
