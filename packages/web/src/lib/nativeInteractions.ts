import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { createBackHandlers } from "./backHandlers";

import type { WidgetAttendance } from "./widgetAttendance";

const nativeInteractions = registerPlugin<{
  addListener(event: "back", callback: () => void): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
  setBackEnabled(options: { enabled: boolean }): Promise<void>;
  defaultBack(): Promise<void>;
  haptic(): Promise<void>;
  hideKeyboard(): Promise<void>;
  syncWidgetAttendance(options: WidgetAttendance): Promise<void>;
  clearWidgetAttendance(): Promise<void>;
  screenMounted(): Promise<void>;
  getAppVersion(): Promise<{ version: string; offlineShell?: boolean }>;
}>("NativeInteractions");

const available = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("NativeInteractions");

let appInfo: ReturnType<typeof nativeInteractions.getAppVersion> | undefined;

// Startup and the update banner share a single trip across the bridge.
export async function getNativeAppInfo() {
  if (!available()) return null;
  try {
    return await (appInfo ??= nativeInteractions.getAppVersion());
  } catch {
    return null; // Older APKs can lack this method.
  }
}

export async function getInstalledAppVersion(): Promise<string | null> {
  return (await getNativeAppInfo())?.version ?? null;
}

let listening = false;
let initialization: Promise<void> | undefined;
let webPopstateBound = false;
let webPushed = false;

export const appBack = createBackHandlers((enabled: boolean) => {
  if (listening) {
    void nativeInteractions.setBackEnabled({ enabled }).catch(() => {});
    return;
  }
  if (typeof window === "undefined" || available()) return;
  if (!webPopstateBound) {
    webPopstateBound = true;
    // Tabs restore their own scroll; closing overlay history must not rewind it.
    window.history.scrollRestoration = "manual";
    window.addEventListener("popstate", () => {
      webPushed = false;
      appBack.dispatch();
    });
  }
  if (enabled && !webPushed) {
    webPushed = true;
    window.history.pushState({ juetOverlay: true }, "");
  } else if (!enabled && webPushed) {
    // A sheet can be replaced in the same React commit. Keep its history
    // entry so a delayed popstate cannot dismiss the replacement.
    queueMicrotask(() => {
      if (appBack.enabled || !webPushed) return;
      webPushed = false;
      if (window.history.state?.juetOverlay) window.history.back();
    });
  }
});

export function initializeNativeInteractions() {
  if (!available()) return;
  initialization ??= (async () => {
    // A WebView reload keeps the native plugin alive, but replaces its JS listeners.
    await nativeInteractions.removeAllListeners();
    await nativeInteractions.addListener("back", () => {
      if (!appBack.dispatch()) void nativeInteractions.defaultBack().catch(() => {});
    });
    listening = true;
    await nativeInteractions.setBackEnabled({ enabled: appBack.enabled });
  })().catch(() => { listening = false; initialization = undefined; });
  return initialization;
}

let mountReported = false;
export function reportScreenMounted() {
  if (mountReported || !available()) return;
  mountReported = true;
  // Older APKs only have the WebView readiness probe.
  void nativeInteractions.screenMounted().catch(() => {});
}

let lastHaptic = -Infinity;
/** Native touch feedback only; older APKs and browsers quietly skip it. */
export function selectionHaptic() {
  if (!available()) return;
  const now = performance.now();
  if (now - lastHaptic < 80) return;
  lastHaptic = now;
  void nativeInteractions.haptic().catch(() => {});
}

export function hideKeyboard() {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  if (available()) void nativeInteractions.hideKeyboard().catch(() => {});
}

// Older APKs reject unknown methods. Never make attendance or logout wait on a widget.
export function syncWidgetAttendance(snapshot: WidgetAttendance) {
  if (available()) void nativeInteractions.syncWidgetAttendance(snapshot).catch(error => {
    if (import.meta.env.DEV && error?.message === "Invalid attendance summary") {
      console.warn("Android rejected the attendance widget model");
    }
  });
}

export function clearWidgetAttendance() {
  if (available()) void nativeInteractions.clearWidgetAttendance().catch(() => {});
}
