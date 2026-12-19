import { preferenceKey } from "./storageKeys.ts";
import { preferenceChanged } from "./appEvents.ts";
/** Persist to localStorage (best effort) and broadcast in-memory update across mounted hooks. */
export function writePersistentValue(key: string, next: string | null): void {
  try {
    if (next === null) globalThis.localStorage?.removeItem(preferenceKey(key));
    else globalThis.localStorage?.setItem(preferenceKey(key), next);
  } catch {
    /* storage blocked or quota exceeded */
  }
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
      preferenceChanged.emit({ key, value: next });
    }
  } catch {
    /* dispatch blocked */
  }
}
