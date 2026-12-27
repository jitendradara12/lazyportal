import { preferenceKey, themePreference } from "./lib/storageKeys.ts";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { Suspense, useEffect, useLayoutEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { Analytics } from "@vercel/analytics/react";
import { useSession } from "./hooks/useSession";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./lazy";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { InstallBanner } from "./components/InstallBanner";
import "./styles.css";
import { getNativeAppInfo, initializeNativeInteractions, hideKeyboard, reportScreenMounted } from "./lib/nativeInteractions";
import { useKeyboardViewport } from "./hooks/useKeyboardViewport";
import { applyThemePreference } from "./hooks/useThemePreference";

// Only the Android fallback build uses this base. Keep normal reloads and
// shared links on the hosted URL, including when connectivity returns.
const packaged = import.meta.env.BASE_URL === "/__saved__/";
// The separate PR preview stays on its bundled entry, including after logout.
const fallback = packaged && !document.querySelector('meta[name="apk-preview"]');
if (fallback) history.replaceState(history.state, "", "/" + location.search + location.hash);

// Only the resolved Suspense tree commits this effect, never the boot spinner.
function ScreenMounted() {
  useLayoutEffect(reportScreenMounted, []);
  return null;
}

function App() {
  const { session, isExpired, isRecovering, save, logout } = useSession();
  useKeyboardViewport();
  useEffect(() => { if (session) hideKeyboard(); }, [Boolean(session)]);
  useEffect(() => {
    if (fallback && !session) location.replace("/__saved__/offline.html");
  }, [session]);
  if (fallback && !session) return null;
  return (
    // The WebView reveals the app as soon as #root has a child. Keep
    // loading feedback outside that readiness signal until a screen mounts.
    <Suspense fallback={createPortal(
      <div className="boot-fallback" role="status" aria-label="Loading">
        <div className="boot-spinner" aria-hidden="true" />
      </div>,
      document.body,
    )}>
      {!session ? (
        <LoginPage onDone={save} />
      ) : (
        <DashboardPage
          session={session}
          isExpired={isExpired}
          isRecovering={isRecovering}
          onLogout={logout}
          onSessionRenewed={save}
          onSelectInstitute={(instituteid) => {
            const match = ((session.institutelist as { value?: string; label?: string }[] | undefined) ?? [])
              .find((o) => String(o.value) === instituteid);
            save({ ...session, instituteid, institutename: match?.label ?? session.institutename });
          }}
        />
      )}
      <InstallBanner />
      <ScreenMounted />
    </Suspense>
  );
}

const el = document.getElementById("root");
if (!el) throw new Error("#root element missing");
void initializeNativeInteractions();

// Sync data-theme attribute with stored preference or system color scheme
if (typeof window !== "undefined") {
  applyThemePreference();
  if (window.matchMedia) {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = () => applyThemePreference();
    if (mq.addEventListener) {
      mq.addEventListener("change", onSystemChange);
    } else if (mq.addListener) {
      mq.addListener(onSystemChange);
    }
  }
  window.addEventListener("storage", (e) => {
    if (e.key === preferenceKey(themePreference) || e.key === null) applyThemePreference();
  });
}

createRoot(el).render(
  <ErrorBoundary>
    <App />
    {!packaged && <Analytics />}
  </ErrorBoundary>
);

if (!packaged && typeof window !== "undefined" && "serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    void installOfflineShell().catch(() => {}); // Private browsing and some WebViews disable storage.
  });
}

async function installOfflineShell() {
  if (Capacitor.isNativePlatform() && (await getNativeAppInfo())?.offlineShell !== true) {
    // Preserve the existing network-only behavior on older APKs and WebViews.
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map(registration => registration.unregister()));
    return;
  }
  await navigator.serviceWorker.register("/sw.js");
}

// Production-only Cloudflare Web Analytics (avoids dev/e2e test network and CORS failures).
// Injected after load so the third-party connection never competes with the app's own bundles.
if (
  typeof window !== "undefined" &&
  !packaged && import.meta.env.PROD &&
  !["localhost", "127.0.0.1", "0.0.0.0"].includes(window.location.hostname)
) {
  const inject = () => {
    const cf = document.createElement("script");
    cf.defer = true;
    cf.src = "https://static.cloudflareinsights.com/beacon.min.js";
    cf.setAttribute("data-cf-beacon", '{"token": "5fccd3a60a2841158d9930b0680d958d"}');
    document.head.appendChild(cf);
  };
  if (document.readyState === "complete") inject();
  else window.addEventListener("load", inject, { once: true });
}
