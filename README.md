# LazyPortal

Just a better alternative to JUET student portal (`studentportal.juet.ac.in`).

## Why?

The official portal forgets you on every visit and forces you to type your password and solve a captcha every single day for no reason.

**LazyPortal fixes that:**

- **Persistent sessions:** Log in once and stay logged in.
- **Auto-captcha:** Automatically attempts to solve the captcha for you.
- **Better UI:** It's just better. believe me.
- **Native Android support:** Ships as a lightweight Capacitor build.

## Student records

- **Attendance** uses JUET’s totals to determine whether practicals count with theory. When the figures are ambiguous, check the individual logs before deciding to miss a class. Manual refresh also checks for a new semester.
- **Results → CGPA → Degree credits** shows earned and registered credits separately. The remaining figure assumes you pass the registered courses.
- **Exams** checks pending and upcoming schedules on the next visit after six hours. You can still refresh manually.
- **More → Registration & documents** checks registration, add/drop, MOOC and feedback on demand. Open JUET in your browser to download a slip or fee receipt. You may need to sign in there.

## Download

- **Android**: [Download latest APK](https://github.com/jitendradara12/lazyportal/releases/latest/download/app-release.apk)
- **iOS/Desktop**: [Open LazyPortal](https://lazyportal-tan.vercel.app)

> Share [lazyportal-tan.vercel.app/download](https://lazyportal-tan.vercel.app/download) for a short Android download link.

## Development

```sh
npm install
npm test                          # mocked core + web + proxy/infra tests
npm --workspace @juet/web run dev # local Vite proxy /api -> portal (http://localhost:5173)
npm run android:apk               # build web, sync Capacitor policies, compile debug APK
```

The daily portal check compares the public client with the configured HTTP methods, endpoints, routes and field names. To check a downloaded bundle locally, run `node scripts/check-studentportal.mjs main.HASH.js`. The checker reads the file as text. A missing reference needs review, since code splitting or minification can change the match. A pass cannot verify authenticated responses.

## Notes & Disclaimer

- Users are totally anonymous to us. your credentials are saved on your device.
- MIT. Nothing to do with JUET or JIL.
- I slopped it for me and myself only; expect nothing.
