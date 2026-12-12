# Android startup

The main package is `app/src/main/java/com/lazyportal/juet`. Route changes through the smallest relevant owner.

| Behavior | Owner |
| --- | --- |
| Splash deadline, handoff and reveal | LaunchScreen |
| Overlay appearance and retry controls | BootOverlay |
| Retry decisions, offline URLs, renderer cooldown | WebViewHealthMonitor |
| WebView callbacks, readiness probes and navigation | MainActivity |
| Packaged static files on network failure | SavedLaunch |

Keep the deployed URL as the primary entry. The APK fallback must use the same origin for saved records. Preserve the separation between connection failure and certificate failure. See `../docs/ANDROID.md` for the phone checks.

From the repo root, `npm run test:android` checks configuration and web startup. Run `npm run cap:sync` before native builds. From android, run `./gradlew testDebugUnitTest` and use `./gradlew connectedDebugAndroidTest` with a device. CI also exercises API 24 and 36.
