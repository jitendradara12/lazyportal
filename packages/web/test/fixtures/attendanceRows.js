import { load } from "./ssr.js";
import { sessionCacheKey, session, semester, values } from "./views.js";

const { computeSubjectRowChecksum } = await load("/src/lib/portalSchedule.ts");
const auditRow = (id, percentage = 100) => ({ subjectid: id, subjectcode: `Test(${id})`, Psubjectcomponentid: id, Ppercentage: percentage });
const auditLogs = (count, present = count) => ({ student_attdsummarylist: Array.from({ length: count }, (_, i) => ({ datetime: `${i + 1}/10/2026 09:00 AM`, present: i < present ? "Y" : "N" })) });
const overview = (rows) => ({ semesters: [semester], header: null, rows });
const base = { registrationid: "sem1", registrationcode: semester.registrationcode };

function cacheHistory(row, count, present = count, age = 0) {
  const key = sessionCacheKey("att.subject", session, "sem1", row.subjectid);
  values.set(`juet.cache.${key}`, JSON.stringify({
    data: { P: auditLogs(count, present) }, updatedAt: Date.now() - age,
    checksum: computeSubjectRowChecksum(row),
  }));
  return key;
}

export { auditRow, auditLogs, overview, base, cacheHistory };
