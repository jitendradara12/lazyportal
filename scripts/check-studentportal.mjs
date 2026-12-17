// Inspect the published Angular bundle as text. Never execute downloaded code.
import { readFileSync } from "node:fs";
import { authEndpoints } from "../packages/core/src/auth.js";
import { featurePostEndpoints, marksReportEndpoints } from "../packages/core/src/reads/endpoints.js";
import { officialPortalPolicy } from "../packages/core/src/officialPortal.js";

const source = readFileSync(process.argv[2], "utf8");
const calls = new Set();
const service = /\.(post|get|getReport)\s*\(\s*(?:[\w$.]+apiBase\s*\+\s*)?["'](\/[A-Za-z][\/a-zA-Z0-9_-]*)["']/g;
for (const [, verb, path] of source.matchAll(service)) {
  calls.add((verb === "post" ? "POST " : "GET ") + path);
}
const routes = new Set(Array.from(source.matchAll(/\bpath\s*:\s*["']([^"']+)["']/g), m => m[1]));

const post = path => "POST " + path;
const get = path => "GET " + path;
const methods = policy => [...policy.post.map(post), ...policy.get.map(get)];
const expected = new Set([
  ...methods(authEndpoints),
  ...methods(officialPortalPolicy),
  ...Object.values(featurePostEndpoints).flatMap(Object.values).map(post),
  ...Object.values(marksReportEndpoints).map(path => get(path + "/")),
]);

function check(label, items, found) {
  const missing = [...items].filter(item => !found(item));
  console.log(label, items.size - missing.length, "of", items.size);
  for (const item of missing) console.error("Missing", label, item);
  if (missing.length) process.exitCode = 1;
}

check("API calls", expected, item => calls.has(item));
check("routes", new Set(officialPortalPolicy.routes), item => routes.has(item));
check("markers", new Set([
  "StudentPortalAPI", "GetNavigation", "dcek9wb8frty1pnm",
  ".response.studentattendancelist", ".attendance.studentAttdsummarylist", ".LTpercantage",
  ".response.viewmarksbystudent", ".response.semesterList", ".response.gradecard",
  ".course_credits", ".earned_credit", ".totalpointsecuredsgpa",
  "registationid:", ".response.subjectinfo",
]), marker => source.includes(marker));
