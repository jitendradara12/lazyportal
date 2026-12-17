// Run from a trusted LazyPortal checkout with Node 22 or newer.
// The CampusLynx file is read only as text. No API calls or credentials.
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { authEndpoints } from "../packages/core/src/auth.js";
import { featurePostEndpoints, marksReportEndpoints } from "../packages/core/src/reads/endpoints.js";
import { officialPortalPolicy } from "../packages/core/src/officialPortal.js";

const file = process.argv[2];
if (!file || process.argv.length !== 3) {
  console.error("Usage: node scripts/check-studentportal.mjs main.HASH.js");
  process.exit(2);
}
const bytes = await readFile(file);
const source = bytes.toString("utf8");
if (/^\s*</.test(source) || !source.includes("StudentPortalAPI")) {
  console.error("Expected the CampusLynx main JavaScript file. Check the download or the API base.");
  process.exit(2);
}
console.log("SHA-256", createHash("sha256").update(bytes).digest("hex"));

// Match the Angular service call, so a POST changed to a GET is visible.
// getReport is the portal's GET helper. Its first string ends in a slash.
const calls = new Set();
const service = /\.(post|get|getReport)\s*\(\s*(?:[\w$.]+apiBase\s*\+\s*)?["'](\/[A-Za-z][\/a-zA-Z0-9_-]*)["']/g;
for (const [, verb, path] of source.matchAll(service)) {
  calls.add((verb === "post" ? "POST " : "GET ") + path);
}
const routes = new Set(Array.from(source.matchAll(/\bpath\s*:\s*["']([^"']+)["']/g), m => m[1]));
const post = (path) => "POST " + path;
const get = (path) => "GET " + path;
const methods = (policy) => [...policy.post.map(post), ...policy.get.map(get)];
let failed = false;
function check(label, expected, present) {
  const missing = expected.filter(item => !present(item));
  console.log(label, (expected.length - missing.length) + "/" + expected.length);
  for (const item of missing) console.error("Review", label, item);
  if (missing.length) failed = true;
}
check("Login and refresh", methods(authEndpoints), item => calls.has(item));
check("Academic POSTs", Object.values(featurePostEndpoints).flatMap(Object.values).map(post), item => calls.has(item));
check("Marks reports", Object.values(marksReportEndpoints).map(path => get(path + "/")), item => calls.has(item));
check("Android embedded view API", methods(officialPortalPolicy), item => calls.has(item));
check("Android embedded view routes", officialPortalPolicy.routes, item => routes.has(item));

// Selected references used by the official client on 17 December 2026.
// These checks are deliberately sensitive to renames and to code moving into a new chunk.
const markers = {
  Shell: ["dcek9wb8frty1pnm", "GetNavigation"],
  Login: [".response.regdata.token", ".response.regdata.expiredpassword", ".response.otppwd", ".response.captcha"],
  Attendance: [".response.studentattendancelist", ".response.currentSem", ".attendance.studentAttdsummarylist", ".LTpercantage", ".Lprepercentage", ".attendanceby", ".classtype", ".attendancestatus"],
  Exams: [".response.semesterCodeinfo.semestercode", "registationid:", ".response.eventcode.examevent", ".response.subjectinfo", ".exameventdesc"],
  Results: [".response.gradecard", ".response.studentInfo[0]", ".response.semesterList", ".course_credits", ".earned_credit", ".sgpapoint", ".cgpapoint", ".passfail", ".totalpointsecuredsgpa", ".totalpointsecuredcgpa"],
  Marks: [".response.viewmarksbystudent", ".response.fullMarksFlag", ".response.passingMarksFlag", ".response.weightageMarksFlag", ".response.obtainedweightagemarksflag", "/studentsexamview/printstudent-exammarksJIIT/"],
  Dashboard: [".response.totalreqcredit", ".response.earnedcredit", ".response.registeredCredits", ".response.gridData"],
  Registration: [".response.registrationList", ".response.getStudentRegistrationInfo", ".regconfirmation", ".regallow", ".totalsubjectDetailList", ".subjectListrejected", ".totalRejsubjectDetailList"],
  Faculty: [".response.totalcreditpoints", ".subjectcomponentcode", ".employeename"],
};
function hasMarker(field) {
  if (!field.startsWith(".")) return source.includes(field);
  for (let i = source.indexOf(field); i !== -1; i = source.indexOf(field, i + 1)) {
    if (!/[A-Za-z0-9_$]/.test(source.charAt(i + field.length))) return true;
  }
  return false;
}
for (const [name, fields] of Object.entries(markers)) {
  check(name + " markers", fields, hasMarker);
}
if (failed) {
  console.error("Review changes in the official client. A moved or reformatted call can also cause a miss.");
  process.exitCode = 1;
} else {
  console.log("Known references found. This does not verify server responses, account access or UI calculations.");
}
