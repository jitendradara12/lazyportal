# Mobile web performance

From the repository root, with dependencies and Playwright Chromium installed, run

```sh
npm --workspace @juet/web run build
npm --workspace @juet/web run bench:load -- 3 --check
```

To compare builds, set `DIST` to an absolute path to a saved web build. The script starts and closes its own local Vite preview. The default is five repeats. Run builds one at a time with other browser tests stopped. Use matching Chromium versions and hardware for comparisons.

## What the numbers mean

The benchmark runs Chromium at 412 × 915 with touch, 4× CPU throttling, 150 ms latency, 1.6 Mbit/s down and 750 Kbit/s up. A local fixture handles all portal requests and adds 300 ms for each attendance request. External HTTPS requests are blocked. The preview compresses responses and gives hashed assets long cache lifetimes. Service workers are disabled to isolate HTTP and application caches. Production worker and APK fallback coverage lives in `offline-recovery.spec.js`.

Each scenario starts with a new context. A second page in the same context reuses the HTTP cache and saved data. The attendance scenario checks that the cold visit saved rows. The automatic login scenario checks that the submit button enables with fixture credentials. The manual scenario uses a blank image to exhaust automatic retries. No sign-in is submitted.

Each output line reports medians. Times are milliseconds from navigation start except for interaction duration.

- `fcp` and `lcp` are Chromium paint timings. `cls` is the maximum layout shift session window excluding recent input. Sampling continues for 1.5 seconds after content appears.
- `screen` records when the password input or attendance page mounts. `content` records the password input for automatic login, the enabled captcha input for manual entry or the first subject row. These DOM timings can precede paint.
- `assetKiB` sums Resource Timing transfer sizes under `/assets/`, including completed idle downloads and estimated response headers. It excludes HTML, API traffic and cached response bodies.
- On warm attendance, `event` is the longest Event Timing duration for the More → Attendance → More taps, with a 16 ms reporting threshold. Zero means no qualifying event. `sessionCls` includes the tab switches. These synthetic taps cannot establish field INP.

## Regression checks

CI runs one cold/warm pair per scenario. Automatic sign-in and attendance have a CLS ceiling of 0.02. The manual fallback has a separate 0.05 ceiling because its extra controls move the submit button. Cold transfer limits are 119 KiB for either sign-in path and 171 KiB for attendance including idle downloads. The warm limit is 5 KiB. Timing values are informational because runner load varies.

Browser tests separately hold back network responses to compare actual element positions, including the first subject row at 320, 393 and 412 px, sign-in controls on phones and desktop, and the navigation header during a slow tab import.

## Production comparison

Three runs per scenario against the production build at `2161b44` and the final React build, measured with the same script on the same host. Small differences in these lab medians may reflect timing noise.

| Measure | Before | After |
| --- | ---: | ---: |
| Cold sign-in FCP | 1,188 ms | 1,200 ms |
| Cold sign-in LCP | 1,372 ms | 1,200 ms |
| Cold sign-in assets | 119 KiB | 117.2 KiB |
| Manual captcha CLS | 0.0611 | 0.0332 |
| Manual captcha cold LCP | 2,900 ms | 2,696 ms |
| Cold attendance CLS | 0.0389 | 0 |
| Cold attendance FCP and LCP | 1,072 ms | 1,040 ms |
| Cold first subject row | 1,933 ms | 1,918 ms |
| Cold attendance assets | 170.8 KiB | 168.5 KiB |
| Warm first subject row | 319 ms | 312 ms |
| Warm attendance FCP and LCP | 412 ms | 392 ms |
| Longest warm tab event | 48 ms | 64 ms |

Both builds transferred zero asset bytes in all warm scenarios. A separate dashboard chunk reduced sign-in transfer further but delayed the cached first subject row to 411 ms. Keeping attendance in the entry bundle recovered that delay. Terser reduced the compressed entry from 96.6 to 94.2 kB. The production build took about eight seconds locally, up from three.

The benchmark does not measure physical devices, the deployed CDN, live portal latency or field INP. The small timing differences for first paint and interaction duration need more samples before drawing conclusions.
