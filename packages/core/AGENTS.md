# Core change guide

Keep this package dependency-free. Paths below are relative to src/. The public feature API is features.js. Change the relevant reader directly, and keep request shapes and portal spellings intact.

| Behavior | Owner | Tests from repo root |
| --- | --- | --- |
| Registration selection and attendance totals | reads/attendance.js | npm run test:attendance |
| Component reads, coalescing and empty classes | reads/subjectHistory.js | npm run test:attendance |
| Marks, grades and previous term | reads/results.js and marks.js for PDF parsing | npm run test:results |
| Semester GPA | reads/sgpa.js | npm run test:results |
| Exams and faculty | reads/exams.js, reads/faculty.js | node --test packages/core/test/features.test.js |
| Login, session recovery and expiry | auth.js, session.js, client.js | npm run test:auth |
| Native transport and policy | reads/endpoints.js, portalTransport.js | npm run cap:sync then npm test |

Keep the original registration order. Attendance may refresh its cached registrations once. Grades and marks can probe one older term. A failed report recovery stays with the selected term. Network, session and cancellation failures stop fallback.
