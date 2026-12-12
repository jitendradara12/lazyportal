# Web change guide

Run focused commands from the repository root. For browser flows use `npm --workspace @juet/web run test:e2e -- <spec> -g "<case>"`. New specs run on both mobile projects unless excluded in playwright.config.js.

| Change | Start here under src/ | Focused check |
| --- | --- | --- |
| Sheet drag, header, click targets | components/attendance/SheetFrame.tsx and sheet-frame.css | npm run test:attendance:gesture |
| Closing timer, Escape, Back | components/SubjectHistory.tsx, hooks/useAppBack.ts | native-interactions.spec.js |
| History rows and filters | components/attendance/ClassLog.tsx | attendance-history.spec.js |
| What-if controls and percentages | components/SubjectDetailSheet.tsx, lib/attendanceCalc.ts | attendance-calculator.spec.js, npm run test:attendance |
| Display, filter, select a subject | pages/AttendancePage.tsx | attendance-targets.spec.js |
| Saved target choices, editor and floating control | hooks/useAttendanceTargets.ts, components/attendance/TargetPreference.tsx, components/TargetFab.tsx | attendance-targets.spec.js, npm run test:attendance |
| Committed totals and cache events | hooks/attendance/useSubjectSnapshots.ts | npm run test:attendance:sync |
| Refresh, resume and retry decisions | hooks/attendance/useAttendance.ts, hooks/usePageRefresh.ts | page-refresh.spec.js |
| One subject, partial component reuse | lib/subjectHistory.ts | attendance-sheet.spec.js |
| Overview and queue of subjects | lib/attendanceSync.ts | npm run test:attendance:sync, attendance-sheet.spec.js |
| Scores and PDF recovery | sections/marks.tsx, sections/results/ScoreGroup.tsx | marks.spec.js, marks-recovery.spec.js |
| Published grades and chart | lib/cgpa.ts, sections/cgpa.tsx, sections/results/GpaChart.tsx | npm run test:results, cgpa.spec.js |
| Forecast math, saved picks, controls | lib/forecast.ts, hooks/useGradeForecasts.ts, sections/results/ForecastWorkbench.tsx | npm run test:results, cgpa.spec.js |
| Login and reconnect | components/SignInForm.tsx, hooks/useCaptcha.ts | captcha.spec.js, credentials.spec.js |
| Tabs, deep links and reloads | pages/DashboardPage.tsx, sections/index.ts | native-interactions.spec.js |
| Worker and Android fallback | main.tsx and ../public/sw.js | offline-recovery.spec.js |

Keep the history read and Back handler available while the sheet chunk downloads. Treat saved totals and class logs as separate snapshots. A failed refresh must preserve usable data. Account, institute and semester identity matter when reusing cached entries.

## Focused tests

Run one Node suite with `node --test packages/web/test/<name>.test.js` from the repo root. For an individual case put `--test-name-pattern="..."` before the file.

- `attendanceRefresh` covers cache reuse and registration selection. `attendanceRecovery` covers partial reads, retries and cancellation.
- `attendanceViews` covers the first paint. `attendanceSnapshots` mounts the sheet and tests history updates. `attendanceLifecycle` covers resume, reconnect and rollover. `attendanceTransport` covers proxy and token changes.
- `resultViews` covers marks and exams. `moreViews` covers faculty and preferences. `captchaRecovery` covers retries and HTTP timeouts.

For new view tests, load only the relevant screen via `test/fixtures/ssr.js`. Use `fixtures/views.js` for static renders or `fixtures/attendanceApp.js` for mounted attendance effects.
