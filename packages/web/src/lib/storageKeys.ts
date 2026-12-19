export const cachePrefix = "juet.cache.";
export const portalPrefix = "juet.portal.";
export const preferenceKey = (key: string) => portalPrefix + key;
export const lastSyncKey = preferenceKey("last_sync");
export const lastUserKey = preferenceKey("last_user");
export const lastUserTypeKey = preferenceKey("last_usertype");
export const resultsMode = "results.mode";
export const themePreference = "theme";

// Keep device preferences and remembered login hints across sign-outs.
export function clearOnLogout(key: string) {
  return key.startsWith(cachePrefix) ||
    key.startsWith(preferenceKey("sem.")) ||
    key.startsWith(preferenceKey("card.")) ||
    key === lastSyncKey ||
    key === preferenceKey("expired");
}
