package com.lazyportal.juet;

import static org.junit.Assert.*;

import org.junit.Test;

/** JVM unit tests for {@link WebViewHealthMonitor} recovery state machine and warm-resume logic. */
public class WebViewHealthMonitorTest {
    private static final String APP_URL = "https://lazyportal-tan.vercel.app/";
    private static final String ERROR_URL = "https://localhost/offline.html";

    private final WebViewHealthMonitor monitor = new WebViewHealthMonitor(APP_URL);

    @Test
    public void recognizesOfflineBlankAndOriginUrlsSafely() {
        assertTrue(monitor.isOfflineUrl(ERROR_URL, ERROR_URL));
        assertTrue(monitor.isOfflineUrl(ERROR_URL + "?retry=1", ERROR_URL));
        assertTrue(monitor.isOfflineUrl(ERROR_URL + "#top", ERROR_URL));

        assertFalse(monitor.isOfflineUrl(APP_URL, ERROR_URL));
        assertFalse(monitor.isOfflineUrl(ERROR_URL + ".bak", ERROR_URL));
        assertFalse(monitor.isOfflineUrl(null, ERROR_URL));
        assertFalse(monitor.isOfflineUrl("", ERROR_URL));
        assertFalse(monitor.isOfflineUrl(ERROR_URL, null));
        assertFalse(monitor.isOfflineUrl(ERROR_URL, ""));

        assertTrue(WebViewHealthMonitor.isBlankUrl(null));
        assertTrue(WebViewHealthMonitor.isBlankUrl(""));
        assertTrue(WebViewHealthMonitor.isBlankUrl("about:blank"));
        assertFalse(WebViewHealthMonitor.isBlankUrl(APP_URL));

        assertTrue(WebViewHealthMonitor.isMountedResult("true"));
        assertFalse(WebViewHealthMonitor.isMountedResult("false"));
        assertFalse(WebViewHealthMonitor.isMountedResult("null"));
        assertFalse(WebViewHealthMonitor.isMountedResult(null));

        assertTrue(WebViewHealthMonitor.sameOrigin("https://lazyportal-tan.vercel.app/attendance", APP_URL));
        assertTrue(WebViewHealthMonitor.sameOrigin("HTTPS://LAZYPORTAL-TAN.VERCEL.APP:443/", APP_URL));
        assertFalse(WebViewHealthMonitor.sameOrigin("https://static.cloudflareinsights.com/beacon.min.js", APP_URL));
        assertFalse(WebViewHealthMonitor.sameOrigin("http://lazyportal-tan.vercel.app/", APP_URL));
        assertFalse(WebViewHealthMonitor.sameOrigin("not a url", APP_URL));
    }

    @Test
    public void savedOfflineDocumentIsOnlyRecognizedOnTheHostedOrigin() {
        String path = "__saved__/offline.html";
        String url = APP_URL + path + "?retry=1#top";
        assertFalse(monitor.isOfflineUrl("https://other.example/" + path, ERROR_URL));
        assertFalse(monitor.isOfflineUrl(APP_URL + path + ".bak", ERROR_URL));
        assertFalse(monitor.isOfflineUrl(APP_URL + "__saved__/index.html", ERROR_URL));
        assertTrue(monitor.isOfflineUrl(APP_URL + path + "#top", ERROR_URL));
        assertEquals(WebViewHealthMonitor.PageLoadAction.CLEAR_FOR_OFFLINE,
            monitor.onPageLoaded(url, ERROR_URL));
        monitor.onEarlyMountConfirmed(url, ERROR_URL);
        assertEquals(WebViewHealthMonitor.LoadState.OFFLINE, monitor.getState());
    }

    @Test
    public void replacementIgnoresStaleDomUntilCommit() {
        monitor.onManualRetry(10L);
        assertFalse(monitor.canProbeMount());
        monitor.onPageStarted(APP_URL, ERROR_URL, 20L);
        assertFalse(monitor.canProbeMount());
        monitor.onPageCommitVisible();
        assertTrue(monitor.canProbeMount());

        monitor.onPageLoaded(APP_URL, ERROR_URL);
        assertEquals(WebViewHealthMonitor.RecoveryAction.RETRY_WITH_CLEAN_CACHE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false"));
        monitor.beginReplacement(30L);
        assertFalse(monitor.canProbeMount());
        assertTrue(monitor.hasRetriedWithCleanCache());
        assertEquals(WebViewHealthMonitor.RecoveryAction.TRY_SAVED_LAUNCH,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "true"));

        assertTrue(monitor.startSavedLaunch(40L));
        assertFalse(monitor.canProbeMount());
        assertEquals(WebViewHealthMonitor.PageLoadAction.IGNORE_BEFORE_COMMIT,
            monitor.onPageLoaded(APP_URL, ERROR_URL));
        assertFalse(monitor.canProbeMount());
        monitor.onPageCommitVisible();
        assertTrue(monitor.canProbeMount());
    }

    @Test
    public void cancelledPageFinishCannotDisarmRetryWatchdog() {
        monitor.onManualRetry(10);
        assertEquals(APP_URL, monitor.stalledNavigationUrl("https://other.example/"));
        assertEquals(WebViewHealthMonitor.PageLoadAction.IGNORE_BEFORE_COMMIT,
            monitor.onPageLoaded(ERROR_URL, ERROR_URL));
        monitor.onPageStarted(APP_URL, ERROR_URL, 20);
        assertEquals(WebViewHealthMonitor.PageLoadAction.IGNORE_BEFORE_COMMIT,
            monitor.onPageLoaded(APP_URL, ERROR_URL));
        assertFalse(monitor.canProbeMount());
        assertTrue(monitor.isLoadInProgress());
        monitor.onPageCommitVisible();
        assertEquals(WebViewHealthMonitor.PageLoadAction.SCHEDULE_POST_LOAD_CHECK,
            monitor.onPageLoaded(APP_URL, ERROR_URL));
    }

    @Test
    public void readinessScriptMatchesExpectedDomCheck() {
        assertEquals(
            "(() => { const r = document.getElementById('root'); return Boolean(r && r.childElementCount > 0); })()",
            WebViewHealthMonitor.READINESS_CHECK_JS
        );
    }

    @Test
    public void coldBootArmsWatchdogEvenIfOnPageStartedNeverFires() {
        assertEquals(
            WebViewHealthMonitor.PageStartAction.ARM_STALL_WATCHDOG,
            monitor.onBootStarted(1_000L)
        );
        assertTrue(monitor.isLoadInProgress());

        // First onStart() is cold start and leaves boot watchdog intact.
        assertEquals(
            WebViewHealthMonitor.WarmStartAction.NONE,
            monitor.onStart(APP_URL, ERROR_URL, 1_050L).action
        );

        // Backgrounding and returning before stall timeout re-arms remaining window.
        WebViewHealthMonitor.WarmStartDecision rearm =
            monitor.onStart(APP_URL, ERROR_URL, 3_500L);
        assertEquals(WebViewHealthMonitor.WarmStartAction.REARM_STALL_WATCHDOG, rearm.action);
        assertEquals(WebViewHealthMonitor.STALL_TIMEOUT_MS - 2_500L, rearm.remainingWatchdogMs);

        // Resume probes the page first, in case it mounted while backgrounded.
        WebViewHealthMonitor.WarmStartDecision expired =
            monitor.onStart(APP_URL, ERROR_URL, 1_000L + WebViewHealthMonitor.STALL_TIMEOUT_MS);
        assertEquals(WebViewHealthMonitor.WarmStartAction.REARM_STALL_WATCHDOG, expired.action);
        assertEquals(0L, expired.remainingWatchdogMs);
        assertEquals(WebViewHealthMonitor.RecoveryAction.TRY_SAVED_LAUNCH,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false"));
    }

    @Test
    public void stalledBootTriesSavedOnceEvenIfTheBundleRestoresTheHostedUrl() {
        monitor.onBootStarted(0L);
        assertEquals(WebViewHealthMonitor.RecoveryAction.TRY_SAVED_LAUNCH,
            monitor.onReadinessEvaluated(null, ERROR_URL, null));
        assertTrue(monitor.startSavedLaunch(9_000L));
        assertFalse(monitor.startSavedLaunch(9_005L));
        monitor.onPageStarted(APP_URL + "__saved__/index.html", ERROR_URL, 9_010L);
        monitor.onPageLoaded(APP_URL, ERROR_URL);
        assertEquals(WebViewHealthMonitor.RecoveryAction.LOAD_OFFLINE_FALLBACK,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false"));

        monitor.onManualRetry(12_000L);
        assertEquals(WebViewHealthMonitor.RecoveryAction.TRY_SAVED_LAUNCH,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false"));
    }

    @Test
    public void successfulSavedLaunchAllowsFallbackOnNextNavigation() {
        assertTrue(monitor.startSavedLaunch(0L));
        monitor.onPageCommitVisible();
        assertEquals(WebViewHealthMonitor.RecoveryAction.NONE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "true"));
        monitor.onPageStarted(APP_URL, ERROR_URL, 12_000L);
        assertEquals(WebViewHealthMonitor.RecoveryAction.TRY_SAVED_LAUNCH,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false"));
    }

    @Test
    public void healthyBootClearsLoadInProgressWithoutReload() {
        assertEquals(
            WebViewHealthMonitor.WarmStartAction.NONE,
            monitor.onStart(null, ERROR_URL, 1_000L).action
        );
        assertEquals(
            WebViewHealthMonitor.PageStartAction.ARM_STALL_WATCHDOG,
            monitor.onPageStarted(APP_URL, ERROR_URL, 1_050L)
        );
        assertTrue(monitor.isLoadInProgress());

        assertEquals(
            WebViewHealthMonitor.PageLoadAction.SCHEDULE_POST_LOAD_CHECK,
            monitor.onPageLoaded(APP_URL, ERROR_URL)
        );
        assertFalse(monitor.isLoadInProgress());
        assertEquals(WebViewHealthMonitor.LoadState.AWAITING_MOUNT, monitor.getState());

        assertEquals(
            WebViewHealthMonitor.RecoveryAction.NONE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "true")
        );
        assertTrue(monitor.isMounted());
        assertFalse(monitor.isLoadInProgress());
        assertFalse(monitor.hasRetriedWithCleanCache());
    }

    @Test
    public void warmResumeDuringPostLoadGraceChecksReadinessInsteadOfReloading() {
        monitor.onBootStarted(1_000L);
        monitor.onStart(APP_URL, ERROR_URL, 1_010L);
        monitor.onPageStarted(APP_URL, ERROR_URL, 1_200L);
        monitor.onPageLoaded(APP_URL, ERROR_URL);

        // User switched away during POST_LOAD_GRACE_MS and returned 20s later.
        // Page already finished loading; check readiness instead of blowing it away.
        assertEquals(
            WebViewHealthMonitor.WarmStartAction.CHECK_READINESS,
            monitor.onStart(APP_URL, ERROR_URL, 25_000L).action
        );
        assertFalse(monitor.onWarmReadinessEvaluated(APP_URL, ERROR_URL, "true"));
        assertTrue(monitor.isMounted());
    }

    @Test
    public void earlyMountConfirmationMarksMountedAndResetsRetryBudget() {
        monitor.onBootStarted(1_000L);
        monitor.onPageLoaded(APP_URL, ERROR_URL);
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.RETRY_WITH_CLEAN_CACHE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false")
        );
        assertTrue(monitor.hasRetriedWithCleanCache());

        monitor.onEarlyMountConfirmed(APP_URL, ERROR_URL);
        assertTrue(monitor.isMounted());
        assertFalse(monitor.hasRetriedWithCleanCache());
    }

    @Test
    public void manualRetryResetsBudgetAndArmsWatchdog() {
        monitor.onBootStarted(1_000L);
        monitor.onPageLoaded(APP_URL, ERROR_URL);
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.RETRY_WITH_CLEAN_CACHE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false")
        );
        assertTrue(monitor.hasRetriedWithCleanCache());

        assertEquals(
            WebViewHealthMonitor.PageStartAction.ARM_STALL_WATCHDOG,
            monitor.onManualRetry(10_000L)
        );
        assertTrue(monitor.isLoadInProgress());
        assertFalse(monitor.hasRetriedWithCleanCache());
    }

    @Test
    public void unmountedPostLoadRetriesOnceWithCleanCacheThenTriesSaved() {
        assertEquals(
            WebViewHealthMonitor.PageStartAction.ARM_STALL_WATCHDOG,
            monitor.onPageStarted(APP_URL, ERROR_URL, 1_000L)
        );
        assertEquals(
            WebViewHealthMonitor.PageLoadAction.SCHEDULE_POST_LOAD_CHECK,
            monitor.onPageLoaded(APP_URL, ERROR_URL)
        );
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.RETRY_WITH_CLEAN_CACHE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false")
        );
        assertTrue(monitor.hasRetriedWithCleanCache());

        // A second failed mount can still use the packaged build.
        assertEquals(
            WebViewHealthMonitor.PageStartAction.ARM_STALL_WATCHDOG,
            monitor.onPageStarted(APP_URL, ERROR_URL, 4_000L)
        );
        assertEquals(
            WebViewHealthMonitor.PageLoadAction.SCHEDULE_POST_LOAD_CHECK,
            monitor.onPageLoaded(APP_URL, ERROR_URL)
        );
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.TRY_SAVED_LAUNCH,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, null)
        );
        assertFalse(monitor.isLoadInProgress());
        assertFalse(monitor.hasRetriedWithCleanCache());
    }

    @Test
    public void successfulCleanCacheRetryResetsRetryFlagForFutureFailures() {
        monitor.onPageStarted(APP_URL, ERROR_URL, 1_000L);
        monitor.onPageLoaded(APP_URL, ERROR_URL);
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.RETRY_WITH_CLEAN_CACHE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false")
        );
        assertTrue(monitor.hasRetriedWithCleanCache());

        monitor.onPageStarted(APP_URL, ERROR_URL, 4_000L);
        monitor.onPageLoaded(APP_URL, ERROR_URL);
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.NONE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "true")
        );
        assertFalse(monitor.isLoadInProgress());
        assertFalse(monitor.hasRetriedWithCleanCache());

        // Later failure gets a fresh clean-cache retry instead of jumping straight to offline.
        monitor.onPageStarted(APP_URL, ERROR_URL, 10_000L);
        monitor.onPageLoaded(APP_URL, ERROR_URL);
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.RETRY_WITH_CLEAN_CACHE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false")
        );
    }

    @Test
    public void nullErrorUrlStopsLoadingAfterSecondFailureWithoutLooping() {
        monitor.onPageStarted(APP_URL, null, 1_000L);
        monitor.onPageLoaded(APP_URL, null);
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.RETRY_WITH_CLEAN_CACHE,
            monitor.onReadinessEvaluated(APP_URL, null, "false")
        );
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.NONE,
            monitor.onReadinessEvaluated(APP_URL, null, "false")
        );
        assertFalse(monitor.isLoadInProgress());
        assertFalse(monitor.hasRetriedWithCleanCache());
    }

    @Test
    public void offlineUrlNeverTriggersWatchdogsOrReloads() {
        // Initial cold start.
        assertEquals(
            WebViewHealthMonitor.WarmStartAction.NONE,
            monitor.onStart(APP_URL, ERROR_URL, 1_000L).action
        );

        monitor.onPageStarted(APP_URL, ERROR_URL, 1_100L);
        assertEquals(
            WebViewHealthMonitor.PageStartAction.CANCEL_FOR_OFFLINE,
            monitor.onPageStarted(ERROR_URL, ERROR_URL, 1_200L)
        );
        assertFalse(monitor.isLoadInProgress());

        assertEquals(
            WebViewHealthMonitor.PageLoadAction.CLEAR_FOR_OFFLINE,
            monitor.onPageLoaded(ERROR_URL, ERROR_URL)
        );
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.NONE,
            monitor.onReadinessEvaluated(ERROR_URL, ERROR_URL, "false")
        );
        assertEquals(
            WebViewHealthMonitor.WarmStartAction.NONE,
            monitor.onStart(ERROR_URL, ERROR_URL, 20_000L).action
        );
        assertFalse(monitor.onWarmReadinessEvaluated(ERROR_URL, ERROR_URL, "false"));
    }

    @Test
    public void sslFallbackOnlyTriggersForMainAppOriginBeforeMount() {
        monitor.onBootStarted(1_000L);

        assertTrue(monitor.shouldFallbackOnSslError(APP_URL, APP_URL));
        assertTrue(monitor.shouldFallbackOnSslError(APP_URL + "assets/app.js", APP_URL));
        assertFalse(monitor.shouldFallbackOnSslError("https://static.cloudflareinsights.com/beacon.min.js", APP_URL));

        monitor.onEarlyMountConfirmed(APP_URL, ERROR_URL);
        assertFalse(monitor.shouldFallbackOnSslError(APP_URL, APP_URL));
    }

    @Test
    public void renderProcessRecoveryEnforcesCooldownAgainstCrashLoops() {
        assertTrue(WebViewHealthMonitor.shouldRecreateOnRenderProcessGone(1_000L, 0L));
        assertFalse(WebViewHealthMonitor.shouldRecreateOnRenderProcessGone(3_000L, 1_000L));
        assertTrue(
            WebViewHealthMonitor.shouldRecreateOnRenderProcessGone(
                1_000L + WebViewHealthMonitor.RENDER_RECOVERY_COOLDOWN_MS,
                1_000L
            )
        );
    }

    @Test
    public void warmResumeRecoversBlankStalledAndUnmountedStatesWhileKeepingHealthyMounted() {
        // First onStart() is cold launch and must be skipped even when URL is blank.
        assertEquals(
            WebViewHealthMonitor.WarmStartAction.NONE,
            monitor.onStart(null, ERROR_URL, 1_000L).action
        );

        // Blank URL on warm resume reloads appUrl and resets retry state.
        monitor.onPageStarted(APP_URL, ERROR_URL, 1_100L);
        monitor.onPageLoaded(APP_URL, ERROR_URL);
        monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "false");
        assertTrue(monitor.hasRetriedWithCleanCache());
        assertEquals(
            WebViewHealthMonitor.WarmStartAction.LOAD_APP_URL,
            monitor.onStart("about:blank", ERROR_URL, 2_000L).action
        );
        assertFalse(monitor.canProbeMount());
        assertFalse(monitor.hasRetriedWithCleanCache());

        // In-flight load within stall window re-arms watchdog for remaining duration.
        monitor.onPageStarted(APP_URL, ERROR_URL, 5_000L);
        WebViewHealthMonitor.WarmStartDecision rearmDecision =
            monitor.onStart(APP_URL, ERROR_URL, 9_500L);
        assertEquals(WebViewHealthMonitor.WarmStartAction.REARM_STALL_WATCHDOG, rearmDecision.action);
        assertEquals(WebViewHealthMonitor.STALL_TIMEOUT_MS - 4_500L, rearmDecision.remainingWatchdogMs);

        monitor.onPageCommitVisible();
        // A mounted app must survive resume even after the deadline.
        assertEquals(0L, monitor.onStart(APP_URL, ERROR_URL, 5_000L + WebViewHealthMonitor.STALL_TIMEOUT_MS).remainingWatchdogMs);
        assertEquals(WebViewHealthMonitor.RecoveryAction.NONE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "true"));

        // Settled load checks readiness: mounted stays healthy, unmounted reloads with clean cache.
        monitor.onPageStarted(APP_URL, ERROR_URL, 20_000L);
        monitor.onPageLoaded(APP_URL, ERROR_URL);
        assertEquals(
            WebViewHealthMonitor.RecoveryAction.NONE,
            monitor.onReadinessEvaluated(APP_URL, ERROR_URL, "true")
        );
        assertEquals(
            WebViewHealthMonitor.WarmStartAction.CHECK_READINESS,
            monitor.onStart(APP_URL, ERROR_URL, 25_000L).action
        );
        assertFalse(monitor.onWarmReadinessEvaluated(APP_URL, ERROR_URL, "true"));
        assertTrue(monitor.onWarmReadinessEvaluated(APP_URL, ERROR_URL, "false"));
        assertTrue(monitor.onWarmReadinessEvaluated(APP_URL, ERROR_URL, null));
        assertFalse(monitor.hasRetriedWithCleanCache());
    }

    @Test
    public void offlineDocumentRetryIgnoresThePreviousPageUntilCommit() {
        for (String offline : new String[] { ERROR_URL, APP_URL + "__saved__/offline.html" }) {
            WebViewHealthMonitor retry = new WebViewHealthMonitor(APP_URL);
            retry.onStart(offline, ERROR_URL, 0);
            retry.onPageLoaded(offline, ERROR_URL);
            // location.replace from offline.html bypasses the native manual retry handler.
            assertEquals(WebViewHealthMonitor.PageStartAction.ARM_STALL_WATCHDOG,
                retry.onPageStarted(APP_URL, ERROR_URL, 100));
            assertFalse(retry.canProbeMount());
            WebViewHealthMonitor.WarmStartDecision resume = retry.onStart(offline, ERROR_URL, 600);
            assertEquals(WebViewHealthMonitor.WarmStartAction.REARM_STALL_WATCHDOG, resume.action);
            assertEquals(WebViewHealthMonitor.STALL_TIMEOUT_MS - 500, resume.remainingWatchdogMs);
            assertEquals(WebViewHealthMonitor.RecoveryAction.TRY_SAVED_LAUNCH,
                retry.onReadinessEvaluated(offline, ERROR_URL, null));
            assertEquals(APP_URL, retry.stalledNavigationUrl(offline));
        }
    }

    @Test
    public void retryTracksRedirectsOnlyUntilTheNewPageCommits() {
        monitor.beginOfflineFallback();
        monitor.onPageStarted(APP_URL, ERROR_URL, 1);
        String redirect = "https://other.example/";
        monitor.onPageStarted(redirect, ERROR_URL, 2);
        assertEquals(redirect, monitor.stalledNavigationUrl(ERROR_URL));
        monitor.onPageCommitVisible();
        assertTrue(monitor.canProbeMount());
        assertEquals(APP_URL, monitor.stalledNavigationUrl(APP_URL));
    }

    @Test
    public void offlineStartEndsReplacementBeforeResume() {
        monitor.onStart(APP_URL, ERROR_URL, 0);
        monitor.onManualRetry(1);
        assertEquals(WebViewHealthMonitor.WarmStartAction.REARM_STALL_WATCHDOG,
            monitor.onStart(ERROR_URL, ERROR_URL, 2).action);
        assertFalse(monitor.onWarmReadinessEvaluated(APP_URL, ERROR_URL, "true"));
        assertFalse(monitor.onWarmReadinessEvaluated(ERROR_URL, ERROR_URL, null));
        assertFalse(monitor.canProbeMount());
        monitor.onPageStarted(ERROR_URL, ERROR_URL, 3);
        assertTrue(monitor.canProbeMount());
        assertEquals(WebViewHealthMonitor.WarmStartAction.NONE, monitor.onStart(ERROR_URL, ERROR_URL, 4).action);
        assertEquals(WebViewHealthMonitor.LoadState.OFFLINE, monitor.getState());
    }

    @Test
    public void failedSavedLaunchRemainsOfflineEvenBeforeUrlChanges() {
        monitor.onStart(APP_URL, ERROR_URL, 0);
        for (String result : new String[] { "true", null }) {
            assertTrue(monitor.startSavedLaunch(1));
            assertEquals(WebViewHealthMonitor.RecoveryAction.LOAD_OFFLINE_FALLBACK,
                monitor.onReadinessEvaluated(APP_URL, ERROR_URL, result));
            assertTrue(monitor.canProbeMount());
            assertEquals(WebViewHealthMonitor.WarmStartAction.NONE, monitor.onStart(APP_URL, ERROR_URL, 2).action);
            assertFalse(monitor.onWarmReadinessEvaluated(APP_URL, ERROR_URL, "false"));
        }
    }
}
