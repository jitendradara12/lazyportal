# Android App (Capacitor)

Targets `minSdk 24 / compileSdk 36 / targetSdk 36` (Node 22+, JDK 21, Android SDK API 36).

The app module supports Kotlin and Java targeting JVM 21. Run `npm run cap:sync` before native builds, then `./gradlew testDebugUnitTest assembleDebug` from `android/`.

## Attendance home-screen widget

Add the JUET Portal widget from the Android launcher, then open Attendance in the app. The widget shows the number of subjects below your default target and the two lowest percentages. Class margins appear when exact counts are available. Tap the widget to open the app.

The widget updates when the app loads attendance or you change the target or discreet mode. It makes no background portal requests. The launcher can show the last saved summary while the app is closed. Discreet mode replaces all subject details with a prompt to open the app. Logging out or switching institutes clears the previous summary.

Android stores only the displayed fields in private preferences. The bridge accepts up to 40 subjects and an integer target from 1 through 99. Older APKs can continue using the hosted app without widget support. The release widget uses Android RemoteViews and has no Compose dependency at runtime.

## Native attendance preview

After `npm run cap:sync`, run these commands from `android/` with a device or emulator connected.

```sh
./gradlew :app:installDebug
adb shell am start -W -n com.lazyportal.juet/.nativeui.AttendancePreviewActivity
```

The debug-only activity opens the Compose screen with five sample subjects. The normal launcher still opens Capacitor. The preview ignores intent data, leaves saved attendance and widget preferences alone, and simulates a half-second refresh offline. Target and color choices survive rotation. Close the activity with Back and reopen it to reset them.

Check the **Preview data** label, switch between All and Short, then open Operating Systems. Attending one more class should change 25/38 to 26/39. Reset should restore 65.8%. To run the interaction tests alone, use

```sh
./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=com.lazyportal.juet.nativeui.AttendancePreviewTest
```

The preview measures rendering and interaction with local data. Its launch time excludes authentication, network reads and WebView startup.

## Routing & Compatibility

| Target | Base URL | Mechanism |
|---|---|---|
| Dev / browser | `/api` | Vite proxy / Vercel rewrite (`api/proxy.js`) |
| Android (`PortalHttp`) | Direct to JUET | `PortalHttpPlugin` (allowlisted in `portal-api-policy.json`) |
| Older APK / proxy fallback | `https://lazyportal-tan.vercel.app/api` | `packages/web/src/lib/apiBase.ts` (`PROD_API_BASE`) |
| Fork / override | `VITE_API_BASE` / `VITE_NATIVE_API_BASE` | Build-time env (`VITE_API_TRANSPORT=proxy` forces proxy) |

- `capacitor.config.json` `server.url` **must** match `WEBVIEW_ORIGIN` in `shared/cors.js`.
- **TLS repair**: JUET omits its GoDaddy G2 intermediate; `PortalTls` injects `shared/portal-intermediate.pem` for JUET connections only while keeping system root and hostname checks enforced.
- **Official portal WebView**: runs isolated at `https://official.lazyportal.invalid` with in-memory storage and strict `official-portal-policy.json` allowlisting.

## Offline and slow launches

Android starts at the hosted URL. Deploy UI and calculation changes there as usual. On WebViews with document-start scripts, the service worker can also install a web build after an online visit. A normal launch gives the network 200 ms before trying that installed build. An explicit reload waits for the network. Data Saver skips optional files, so unopened tabs may need a connection on this path.

React signals `NativeInteractions.screenMounted()` once the first screen commits. The signal carries no account data. Android immediately checks the active document before revealing it. The spinner lives outside the React root, so a stalled sign-in download still triggers recovery. Older APKs ignore the signal. The Kotlin `MountPoller` keeps polling for older web builds and drops pending callbacks on navigation or stop.

Android tries the build bundled by `npm run cap:sync` when the hosted entry page fails to connect, returns HTTP 5xx, or stalls for eight seconds without mounting. A completed page that fails to mount gets one clean-cache retry first. If the bundled build also fails to mount, Android shows the retry page. It uses the same HTTPS origin under `/__saved__/` so the app can read its existing session and account-scoped records even without a service worker. The worker ignores that path. The APK serves only entry documents and build scripts and styles. API calls, other origins and certificate failures stay on their existing paths. Without a saved session the retry screen appears.

The bundled UI and calculations reflect the APK build date. Reloading or starting the app again requests the hosted version. Live data still requires connectivity. Older APKs need a native update for this fallback.

For release QA, launch online once and confirm saved Attendance and Results. Enable airplane mode and reopen after both a swipe from Recents and a force-stop. Verify both screens, Android Back and the installed version in More. Reconnect, check manual refresh and relaunch to confirm hosted changes appear. Also verify a first install without connectivity reaches the retry page.

## Releases & Signing

Tagged pushes (`v*`) build signed `app-release.apk` via `.github/workflows/build-apk.yml` (permanent URL: `https://github.com/jitendradara12/lazyportal/releases/latest/download/app-release.apk`, aliased by `/download`). Keep the same `applicationId` (`com.lazyportal.juet`) and keystore so Android updates in place.

- **Required CI secrets**: `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS` (`lazyportal`), `KEY_PASSWORD`.
- **Optional Firebase Alerts secrets**:
  - `GOOGLE_SERVICES_JSON_BASE64`: base64-encoded `android/app/google-services.json` for FCM topic notifications (`alerts`). Builds without it remain safe and hide the Alerts toggle at runtime.
  - `FIREBASE_SERVICE_ACCOUNT_JSON`: Firebase service account JSON for the **Send Alert** (`send-alert.yml`) manual GitHub Action. You can also broadcast directly to topic `alerts` from Firebase Console → Messaging.
- **New keystore**: `keytool -genkeypair -v -keystore android/app/release.keystore -alias lazyportal -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=JUET Portal, O=Lazyportal, C=IN"`
