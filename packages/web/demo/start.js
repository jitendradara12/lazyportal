import { gradeCards, seedResults } from "../test/fixtures/results.js";
import { sessionCacheKey, setCached } from "../src/lib/featureCache";
import { computeSubjectRowChecksum } from "../src/lib/portalSchedule";

const session = {
  token: "demo-token", username: "demo-student", name: "Demo Student",
  enrollmentno: "241B123", instituteid: "demo-institute",
};
const semesters = [{ registrationid: "current", registrationcode: "2026ODDSEM" }];
const courses = [
  ["CS109", "Computer Networks", 18, "Asha Gupta"],
  ["CS110", "Theory of Computation", 13, "Kabir Shah"],
  ["MA106", "Probability Theory and Random Processes", 14, "Isha Roy"],
  ["CS212", "Computer Networks Lab", 20, "Asha Gupta"],
];

function examDate(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata" }).format(date);
}

function seedDemo() {
  seedResults({ session, cards: gradeCards });
  const key = (feature, ...parts) => sessionCacheKey(feature, session, ...parts);
  const rows = courses.map(([code, name, present]) => {
    const row = {
      subjectid: code, subjectcode: `${name}(${code})`,
      Psubjectcomponentid: code, Ppercentage: present * 5, Ptotalclass: 20, Ptotalpresent: present,
    };
    const logs = Array.from({ length: 20 }, (_, i) => ({
      datetime: `${i + 1}/10/2026 09:00 AM`, present: i < present ? "Y" : "N",
    }));
    setCached(key("att.subject", "current", code), { P: { student_attdsummarylist: logs } },
      { checksum: computeSubjectRowChecksum(row) });
    return row;
  });
  setCached(key("att.initial"), { header: {}, semesters, rows, registrationid: "current" });
  setCached(key("att.lov"), { header: {}, semesters });
  setCached(key("exams.sems"), semesters);
  setCached(key("exams.events", "current"), [{ exameventid: "test", exameventdesc: "TEST-2" }]);
  setCached(key("exams.rows", "current", "test"), courses.slice(0, 3).map(([, subjectdesc], i) => ({
    subjectdesc, datetime: examDate(i + 1), datetimeupto: "09:30 am to 12:30 pm", roomcode: "LT-3", seatno: "B5",
  })));
  setCached(key("faculty.lov"), semesters);
  setCached(key("faculty.detail", "current"), { rows: courses.map(([subjectcode, subjectdesc, , employeename]) =>
    ({ subjectcode, subjectdesc, employeename })) });
}

// Seed before importing the session store. A new tab restores the demo after logout.
const existing = localStorage.getItem("juet.portal.session.v1");
if (existing && JSON.parse(existing).token !== session.token) {
  document.body.textContent = "This address already has a different session. Open the demo in a private window.";
  throw new Error("Refusing to replace an existing session.");
}
if (!sessionStorage.getItem("demoStarted")) {
  seedDemo();
  sessionStorage.setItem("demoStarted", "1");
}
await import("../src/main.tsx");
