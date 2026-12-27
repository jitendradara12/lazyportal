package com.lazyportal.juet;

import java.net.URI;
import java.util.Locale;

/**
 * Pure state machine and URL/readiness helpers for detecting and recovering
 * blank, stalled, SSL-blocked, or unmounted WebView states across cold boot,
 * warm resume, and renderer process termination.
 */
final class WebViewHealthMonitor {
    static final long STALL_TIMEOUT_MS = 8_000L;
    static final long POST_LOAD_GRACE_MS = 2_500L;
    static final long EVAL_TIMEOUT_MS = 1_500L;
    static final long RENDER_RECOVERY_COOLDOWN_MS = 5_000L;
    static final String READINESS_CHECK_JS =
        "(() => { const r = document.getElementById('root'); return Boolean(r && r.childElementCount > 0); })()";

    enum LoadState {
        IDLE,
        LOADING,
        AWAITING_MOUNT,
        MOUNTED,
        OFFLINE
    }

    enum PageStartAction {
        CANCEL_FOR_OFFLINE,
        ARM_STALL_WATCHDOG
    }

    enum PageLoadAction {
        IGNORE_BEFORE_COMMIT,
        CLEAR_FOR_OFFLINE,
        SCHEDULE_POST_LOAD_CHECK
    }

    enum RecoveryAction {
        NONE,
        RETRY_WITH_CLEAN_CACHE,
        TRY_SAVED_LAUNCH,
        LOAD_OFFLINE_FALLBACK
    }

    enum WarmStartAction {
        NONE,
        LOAD_APP_URL,
        REARM_STALL_WATCHDOG,
        CHECK_READINESS
    }

    static final class WarmStartDecision {
        final WarmStartAction action;
        final long remainingWatchdogMs;

        private WarmStartDecision(WarmStartAction action, long remainingWatchdogMs) {
            this.action = action;
            this.remainingWatchdogMs = remainingWatchdogMs;
        }

        static WarmStartDecision of(WarmStartAction action) {
            return new WarmStartDecision(action, 0L);
        }

        static WarmStartDecision rearm(long remainingMs) {
            return new WarmStartDecision(WarmStartAction.REARM_STALL_WATCHDOG, remainingMs);
        }
    }

    private final String appUrl;
    private boolean awaitingCommit;
    private String replacementUrl;
    private boolean hasStartedOnce;
    private LoadState state = LoadState.IDLE;
    private long loadStartedAtMs;
    private boolean retriedWithCleanCache;
    private boolean openingSaved;

    WebViewHealthMonitor(String appUrl) {
        this.appUrl = appUrl;
    }

    boolean isOfflineUrl(String url, String errorUrl) {
        if (sameOrigin(url, appUrl) && (SavedLaunch.BASE + "offline.html").equals(URI.create(url).getRawPath())) {
            return true;
        }
        if (url == null || url.isEmpty() || errorUrl == null || errorUrl.isEmpty()) {
            return false;
        }
        if (url.equals(errorUrl)) {
            return true;
        }
        if (url.startsWith(errorUrl)) {
            char boundary = url.charAt(errorUrl.length());
            return boundary == '?' || boundary == '#' || boundary == '/';
        }
        return false;
    }

    static boolean isBlankUrl(String url) {
        return url == null || url.isEmpty() || "about:blank".equals(url);
    }

    static boolean isMountedResult(String result) {
        return "true".equals(result);
    }

    static boolean sameOrigin(String firstUrl, String secondUrl) {
        if (firstUrl == null || secondUrl == null || firstUrl.isEmpty() || secondUrl.isEmpty()) {
            return false;
        }
        try {
            URI a = URI.create(firstUrl);
            URI b = URI.create(secondUrl);
            if (a.getScheme() == null || b.getScheme() == null || a.getHost() == null || b.getHost() == null) {
                return false;
            }
            String schemeA = a.getScheme().toLowerCase(Locale.ROOT);
            String schemeB = b.getScheme().toLowerCase(Locale.ROOT);
            String hostA = a.getHost().toLowerCase(Locale.ROOT);
            String hostB = b.getHost().toLowerCase(Locale.ROOT);
            int portA = effectivePort(schemeA, a.getPort());
            int portB = effectivePort(schemeB, b.getPort());
            return schemeA.equals(schemeB) && hostA.equals(hostB) && portA == portB;
        } catch (IllegalArgumentException ignored) {
            return false;
        }
    }

    private static int effectivePort(String scheme, int port) {
        if (port != -1) return port;
        if ("https".equals(scheme)) return 443;
        if ("http".equals(scheme)) return 80;
        return -1;
    }

    static boolean shouldRecreateOnRenderProcessGone(long nowMs, long lastRecoveryMs) {
        return lastRecoveryMs <= 0L || nowMs < lastRecoveryMs || (nowMs - lastRecoveryMs) >= RENDER_RECOVERY_COOLDOWN_MS;
    }

    private PageStartAction beginLoad(long nowMs) {
        state = LoadState.LOADING;
        loadStartedAtMs = nowMs;
        return PageStartAction.ARM_STALL_WATCHDOG;
    }

    /** Arms boot tracking immediately after Bridge initiates loadUrl(appUrl). */
    PageStartAction onBootStarted(long nowMs) {
        return beginLoad(nowMs);
    }

    // loadUrl leaves the previous document live until the new page commits.
    // Its bridge hints and even a fresh DOM probe can still report success.
    PageStartAction beginReplacement(long nowMs) {
        awaitingCommit = true;
        replacementUrl = appUrl;
        return beginLoad(nowMs);
    }

    String stalledNavigationUrl(String visibleUrl) {
        // Before commit getUrl() can still point at offline.html. Validate the
        // actual navigation target in SavedLaunch, including any redirects.
        return awaitingCommit && replacementUrl != null ? replacementUrl : visibleUrl;
    }

    boolean canProbeMount() {
        return !awaitingCommit;
    }

    void onPageCommitVisible() {
        awaitingCommit = false;
        replacementUrl = null;
    }

    // The packaged UI rewrites its location to "/", so the URL alone cannot
    // distinguish a failed packaged mount from a stalled hosted launch.
    boolean startSavedLaunch(long nowMs) {
        if (openingSaved) return false;
        openingSaved = true;
        beginReplacement(nowMs);
        return true;
    }

    /** Resets retry budget and starts a fresh tracked load for an explicit user retry. */
    PageStartAction onManualRetry(long nowMs) {
        openingSaved = false;
        retriedWithCleanCache = false;
        return beginReplacement(nowMs);
    }

    void beginOfflineFallback() {
        awaitingCommit = false;
        replacementUrl = null;
        openingSaved = false;
        retriedWithCleanCache = false;
        state = LoadState.OFFLINE;
    }

    PageStartAction onPageStarted(String url, String errorUrl, long nowMs) {
        if (isOfflineUrl(url, errorUrl)) {
            beginOfflineFallback();
            return PageStartAction.CANCEL_FOR_OFFLINE;
        }
        // offline.html retries via location.replace, without calling onManualRetry.
        PageStartAction action = state == LoadState.OFFLINE ? beginReplacement(nowMs) : beginLoad(nowMs);
        if (awaitingCommit) replacementUrl = url;
        return action;
    }

    PageLoadAction onPageLoaded(String url, String errorUrl) {
        // stopLoading can finish the previous page even after a same-URL retry starts.
        // Only onPageCommitVisible can establish that the old document is gone.
        if (awaitingCommit) return PageLoadAction.IGNORE_BEFORE_COMMIT;
        if (isOfflineUrl(url, errorUrl)) {
            beginOfflineFallback();
            return PageLoadAction.CLEAR_FOR_OFFLINE;
        }
        if (state != LoadState.MOUNTED) {
            state = LoadState.AWAITING_MOUNT;
        }
        return PageLoadAction.SCHEDULE_POST_LOAD_CHECK;
    }

    void onEarlyMountConfirmed(String url, String errorUrl) {
        openingSaved = false;
        state = isOfflineUrl(url, errorUrl) ? LoadState.OFFLINE : LoadState.MOUNTED;
        retriedWithCleanCache = false;
    }

    private boolean confirmReady(String url, String errorUrl, String evalResult) {
        if (awaitingCommit) return false;
        if (!isMountedResult(evalResult) && !isOfflineUrl(url, errorUrl)) return false;
        onEarlyMountConfirmed(url, errorUrl);
        return true;
    }

    boolean shouldFallbackOnSslError(String failingUrl, String appUrl) {
        if (state == LoadState.MOUNTED || state == LoadState.OFFLINE) {
            return false;
        }
        return sameOrigin(failingUrl, appUrl);
    }

    RecoveryAction onReadinessEvaluated(String url, String errorUrl, String evalResult) {
        if (confirmReady(url, errorUrl, evalResult)) return RecoveryAction.NONE;
        // A completed document may have stale chunks. A stalled navigation
        // already waited the full deadline, so avoid a second network wait.
        if (!openingSaved && state != LoadState.LOADING && !retriedWithCleanCache) {
            retriedWithCleanCache = true;
            return RecoveryAction.RETRY_WITH_CLEAN_CACHE;
        }
        boolean hasErrorUrl = errorUrl != null && !errorUrl.isEmpty();
        retriedWithCleanCache = false;
        state = LoadState.IDLE;
        if (!hasErrorUrl) return RecoveryAction.NONE;
        if (!openingSaved) return RecoveryAction.TRY_SAVED_LAUNCH;
        beginOfflineFallback();
        return RecoveryAction.LOAD_OFFLINE_FALLBACK;
    }

    WarmStartDecision onStart(String url, String errorUrl, long nowMs) {
        if (!hasStartedOnce) {
            hasStartedOnce = true;
            return WarmStartDecision.of(WarmStartAction.NONE);
        }
        if (state == LoadState.OFFLINE || (!awaitingCommit && isOfflineUrl(url, errorUrl))) {
            state = LoadState.OFFLINE;
            return WarmStartDecision.of(WarmStartAction.NONE);
        }
        if (state == LoadState.LOADING) {
            long elapsedMs = Math.max(0L, nowMs - loadStartedAtMs);
            return WarmStartDecision.rearm(Math.max(0L, STALL_TIMEOUT_MS - elapsedMs));
        }
        if (isBlankUrl(url)) {
            onManualRetry(nowMs);
            return WarmStartDecision.of(WarmStartAction.LOAD_APP_URL);
        }
        return WarmStartDecision.of(WarmStartAction.CHECK_READINESS);
    }

    boolean onWarmReadinessEvaluated(String url, String errorUrl, String evalResult) {
        if (awaitingCommit || state == LoadState.OFFLINE) return false;
        retriedWithCleanCache = false;
        return !confirmReady(url, errorUrl, evalResult);
    }

    LoadState getState() {
        return state;
    }

    boolean isLoadInProgress() {
        return state == LoadState.LOADING;
    }

    boolean isMounted() {
        return state == LoadState.MOUNTED;
    }

    boolean hasRetriedWithCleanCache() {
        return retriedWithCleanCache;
    }
}
