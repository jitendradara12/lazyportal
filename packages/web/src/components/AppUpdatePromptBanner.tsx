import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  dismissLegacyUpdatePrompt,
  dismissUpdatePrompt,
  getSharedAppUpdateCheck,
  isLegacyAndroidWebView,
  isLegacyUpdateDismissed,
  isNewerVersion,
  isUpdatePromptDismissed,
  type AppUpdateCheck,
} from "../lib/appUpdates";
import { APK_DOWNLOAD_URL } from "../lib/installPrompt";
import { getInstalledAppVersion } from "../lib/nativeInteractions";
import { PromptBanner } from "./PromptBanner";

function UpdateIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5" />
    </svg>
  );
}

export function AppUpdatePromptBanner() {
  const isCapacitorAndroid = Capacitor.getPlatform() === "android";
  const isLegacyWebView = !isCapacitorAndroid && isLegacyAndroidWebView();
  const [result, setResult] = useState<AppUpdateCheck | null>(null);
  const [downloadRequested, setDownloadRequested] = useState(false);
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [legacyDismissed, setLegacyDismissed] = useState<boolean>(() => isLegacyUpdateDismissed());

  useEffect(() => {
    if (!isCapacitorAndroid) return;
    let active = true;
    void getSharedAppUpdateCheck(getInstalledAppVersion).then((res) => {
      if (active) setResult(res);
    });
    return () => { active = false; };
  }, [isCapacitorAndroid]);

  // Old v1 / beta APKs lack NativeInteractions.getAppVersion (installed === null)
  // or Capacitor entirely (Android WebView UA). Prompt them directly without
  // depending on api.github.com (which is rate-limited on campus NAT).
  const [installed, latest] = result ?? [null, null];
  const legacy = isLegacyWebView || (isCapacitorAndroid && result !== null && installed === null);
  if (legacy) {
    if (legacyDismissed || isLegacyUpdateDismissed()) return null;
  } else {
    if (!installed || !latest || isNewerVersion(installed, latest.version) !== true) return null;
    if (dismissedVersion === latest.version || isUpdatePromptDismissed(latest.version)) return null;
  }

  const subtitle = legacy ? "Faster direct login, exam alerts & fixes" : `Installed ${installed}`;
  return (
    <PromptBanner
      ariaLabel="App update available"
      icon={<UpdateIcon />}
      title={latest ? `Update app to ${latest.version}` : "Update Lazyportal app"}
      subtitle={downloadRequested ? "Open the downloaded APK to finish updating." : subtitle}
      actionLabel={legacy ? "Download" : "Update"}
      onAction={() => {
        window.open(latest?.url ?? APK_DOWNLOAD_URL, "_blank", "noopener,noreferrer");
        setDownloadRequested(true);
      }}
      dismissLabel="Dismiss update prompt"
      onDismiss={() => {
        if (legacy) {
          dismissLegacyUpdatePrompt();
          setLegacyDismissed(true);
        } else if (latest) {
          dismissUpdatePrompt(latest.version);
          setDismissedVersion(latest.version);
        }
      }}
    />
  );
}
