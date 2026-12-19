# JUET Portal Measurements

Factual observations from live probes on `2026-12-19` (single account, off-peak) and local benchmarks. Re-verify with [bench-juet-live.mjs](../scripts/bench-juet-live.mjs) (`JUET_TOKEN`, `JUET_INSTITUTE_ID`; optional `JUET_COMPANY_ID`, `BENCH_SWEEP=1`). The script prints no PII.

## Upstream behavior

- Host: `studentportal.juet.ac.in` (`5.223.85.143`), `nginx/1.20.1`, `Undertow/1`, `CampusLynxPortal:JUETPROD:6011`.
- Protocol: HTTP/1.1 only (ignores `--http2`), uncompressed (ignores `Accept-Encoding: gzip, br`).
- Handshake: TCP+TLS `~0.55-0.8s`; `/token/getcaptcha` server work `~0.18s`.
- Missing `User-Agent` (Node `https.request` default) returns `401`.
- `api/proxy.js` sets `UPSTREAM_TIMEOUT_MS = 55_000` (`vercel.json` `maxDuration: 60`).
- Local proxy baseline (`node --expose-gc scripts/benchmark-proxy.mjs api/proxy.js`, 256 MiB): `111.86ms`, `199.53ms` CPU, peak RSS `125.99 MiB`.

## Endpoint latency

| Endpoint | Status | Latency | Size | Notes |
| --- | --- | --- | --- | --- |
| `attendance.registrations` | 200 | `1217-2090ms` | `0.5 KB` | First call includes cold TLS |
| `attendance.overview` | 200 | `248-358ms` | `3.6 KB` | 11 rows; no `totalclass`/`totalpresent` |
| `marks.semesters` | 200 | `233-260ms` | `0.6 KB` | |
| `marks.report` (empty) | 200 | `457ms` | `13.4 KB` | `%PDF-1.4`, no marks table |
| `marks.report` (23 rows) | 200 | `648ms` | `15.7 KB` | `%PDF-1.4` |
| `exams.semesters` | 200 | `237-275ms` | `0.3 KB` | |
| `cgpa.gradeInfo` | 200 | `266-361ms` | `0.3 KB` | |
| `cgpa.gradeRegistrations` | 200 | `361-716ms` | `0.5 KB` | |
| `more.facultyRegistrations` | 200 | `231-247ms` | `0.7 KB` | |
| `getstudentsubjectpersentage` (`L`, 45-46 rows) | 200 | `26.5-40.4s` | `6.6-7.1 KB` | Up to `51.9s` at `c=6` |
| `getstudentsubjectpersentage` (`T`, 15 rows) | 200 | `2.3-2.6s` | `2.4 KB` | |
| `getstudentsubjectpersentage` (`P`, empty) | 404 | `0.8s` | `0.2 KB` | Non-empty `P` not observed |

Observed `attendance.overview` row keys: `LTpercantage, Lpercentage, Lprepercentage, Lsubjectcomponentid, Ppercentage, Pprepercentage, Psubjectcomponentid, Tpercentage, Tprepercentage, Tsubjectcomponentid, individualsubjectcode, instituteid, registrationid, studentid, subjectcode, subjectid`. Because exact counts are absent, `hasSubjectCountCoverage(row)` is `false` and components refetch after each `02:00 IST` portal-day rollover.

Observed component shapes (11 rows): `L, LT, L, L, LT, LT, P, P, P, P, P` (6 `L`, 3 `T`, 5 `P`).

## Rejected batching probes

- **Combined `cmpidkey` (`L+T`, same subject):** `200` in `35.5-38.3s` (`9.2 KB`), `60` rows vs `separate_L (46) + separate_T (15) = 61` (`missing: 1`, `from: "T"`, `duplicateDatetimeAcrossComponents: true`). Row keys: `attendanceby, attendancestatus, classtype, datetime, present`. `classtype` was `"Regular"` for all rows, so L and T cannot be split back apart. Do not combine components.
- **`getpreviousstudentsubjectpersentage` (combined `L+T`):** `404` (`306ms`).
- **Cross-subject `cmpidkey` (`subjectid: ""` or `"id1,id2"`):** `404` (`256ms` / `714ms`).

## Concurrency sweep (`getstudentsubjectpersentage`, same `L` subject)

| Run | `c` | Wall | Status | Per-request (ms) |
| --- | --- | --- | --- | --- |
| 1 | 1 | `36993ms` | `[200]` | `[36992]` |
| 1 | 2 | `38173ms` | `[200]` | `[38173, 36804]` |
| 1 | 4 | `41800ms` | `[200]` | `[41799, 36610, 38794, 41074]` |
| 1 | 6 | `41754ms` | `[200]` | `[40222, 40657, 39236, 41239, 41432, 41743]` |
| 2 | 1 | `40421ms` | `[200]` | `[40420]` |
| 2 | 6 | `51911ms` | `[200]` | `[47473, 49890, 46220, 50770, 48042, 51873]` |
| 2 | 8 | `47250ms` | `[200]` | `[47249, 46538, 44656, 45654, 45362, 43998, 45442, 43277]` |
| 2 | 10 | `43213ms` | `[200, 502]` | `[42150, 39295, 40632, 41215, 141, 43186, 43210, 42558, 43186, 40152]` |

Calls execute in parallel rather than serially, and `c=10` returned `502` in `141ms`. `packages/web/src/lib/attendanceSync.ts` caps both subject workers and total in-flight component POSTs at `6`, sorts `< 75%` then `L`-bearing subjects first, and aborts queued waiters immediately on unavailable errors.

## Marks PDF format & decoder parity

- Both live PDFs: `%PDF-1.4`, `encrypted=false`, `objStm=false`, `xrefStm=false`, `toUnicode=false`, `cid=false`, filters `[/FlateDecode, /DCTDecode]`.
- `packages/web/src/lib/pdfTextFast.ts` vs `pdfjs-dist` (`parseMarksReport`):
  - `marks.report[0]` (empty): `8/8` non-empty tokens matched, `maxDx=0.00`, `maxDy=0.00`, `14.2ms` vs `103.9ms`. Both fail `parseMarksReport` (no table).
  - `marks.report[1]` (23 rows): `196/196` non-empty tokens matched, `23/23` rows `exactMatch=true`, `15.6ms` vs `18.8ms` (warm).
  - `marks-history.pdf` fixture (3 rows): exact match, `11.18ms` vs `77.65ms`.
- `pdfjs-dist` remains in `dependencies` (matching `package-lock.json`) as an un-preloaded lazy runtime fallback in `readPdfText.ts` and for `packages/web/test/pdfTextFast.test.js`; healthy marks loads decode via `pdfTextFast.ts` (`21.4-22 KB` / `~8 KB gz`) and never fetch `pdfjs-dist`. Encrypted or unsupported-filter PDFs (e.g. `LZWDecode`) throw in `pdfTextFast.ts` and trigger the fallback.
- Caveat in `scripts/bench-juet-live.mjs`: `token parity` matches coordinates by first occurrence of each string, so duplicate tokens (e.g. `/`) inflate `maxDx`/`maxDy` on multi-row PDFs.
