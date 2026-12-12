package com.lazyportal.juet;

import android.content.Context;
import android.content.res.Configuration;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.CapConfig;
import com.getcapacitor.WebViewListener;
import java.net.InetAddress;
import java.util.concurrent.atomic.AtomicLong;

public class MainActivity extends BridgeActivity {
    private static final long[] EARLY_MOUNT_POLL_DELAYS_MS = { 0L, 120L, 300L, 600L, 1_000L };
    private static final AtomicLong lastRendererRecoveryMs = new AtomicLong(0L);

    private final WebViewHealthMonitor healthMonitor = new WebViewHealthMonitor();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private WebViewListener webViewListener;
    private LaunchScreen screen;
    private SavedLaunch savedLaunch;
    private final Runnable stallCheck = this::runReadinessCheckAndRecover;
    private final Runnable postLoadCheck = this::runReadinessCheckAndRecover;
    private ReadinessProbe activeProbe;
    private Runnable activeEarlyPoll;
    private int earlyPollGeneration;
    private boolean bypassCacheForCurrentLoad;
    private boolean rendererDead;
    private boolean destroyed;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        screen = new LaunchScreen(this, mainHandler);
        preResolveServerDns(getApplicationContext());

        registerPlugin(AlertsPlugin.class);
        registerPlugin(ExamCalendarPlugin.class);
        registerPlugin(NativeInteractionsPlugin.class);
        registerPlugin(OfficialPortalPlugin.class);
        registerPlugin(PortalHttpPlugin.class);
        super.onCreate(savedInstanceState);

        applyWebViewTheme();

        screen.attach(this::handleManualRetry);

        webViewListener = new WebViewListener() {
            @Override
            public void onPageStarted(WebView view) {
                handlePageStarted(view);
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                handlePageCommitVisible(view, url);
            }

            @Override
            public void onPageLoaded(WebView view) {
                handlePageLoaded(view);
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                return handleRenderProcessGone();
            }
        };

        Bridge bridge = getBridge();
        if (bridge != null) {
            savedLaunch = new SavedLaunch(bridge);
            bridge.setWebViewClient(new PortalBridgeWebViewClient(bridge));
            bridge.addWebViewListener(webViewListener);
        }

        // Bridge.loadWebView() already triggered loadUrl(appUrl) inside super.onCreate().
        // Arm the cold-boot watchdog immediately so hangs before onPageStarted never strand
        // the user on an empty screen.
        WebView initialWebView = getActiveWebView();
        String initialUrl = initialWebView != null ? initialWebView.getUrl() : null;
        if (WebViewHealthMonitor.isOfflineUrl(initialUrl, getErrorUrl())) {
            healthMonitor.onPageLoaded(initialUrl, getErrorUrl());
            markAppReadyForReveal();
        } else {
            WebViewHealthMonitor.PageStartAction bootAction = healthMonitor.onBootStarted(screen.startedAt);
            if (bootAction == WebViewHealthMonitor.PageStartAction.ARM_STALL_WATCHDOG) {
                armStallWatchdog(WebViewHealthMonitor.STALL_TIMEOUT_MS);
            }
            screen.scheduleHandoff();
            if (initialWebView != null
                && initialWebView.getProgress() == 100
                && !WebViewHealthMonitor.isBlankUrl(initialUrl)) {
                startEarlyMountPolls(0);
            }
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        applyWebViewTheme();
        handleWarmStart();
    }

    @Override
    public void onStop() {
        super.onStop();
        screen.stop();
        cancelPendingChecks();
        restoreDefaultCacheMode(getActiveWebView());
    }

    @Override
    public void onDestroy() {
        destroyed = true;
        screen.destroy();
        cancelPendingChecks();
        mainHandler.removeCallbacksAndMessages(null);
        Bridge bridge = getBridge();
        if (bridge != null && webViewListener != null) {
            bridge.removeWebViewListener(webViewListener);
        }
        webViewListener = null;
        super.onDestroy();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applyWebViewTheme();
        screen.applyTheme();
    }

    private final class PortalBridgeWebViewClient extends BridgeWebViewClient {
        PortalBridgeWebViewClient(Bridge bridge) {
            super(bridge);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (destroyed) return;
            String fallback = savedLaunch.fallbackUrl(request, error.getErrorCode());
            if (fallback == null) {
                super.onReceivedError(view, request, error);
                return;
            }
            // Capacitor's default main-frame error handler opens localhost,
            // which cannot read the hosted origin's saved session or courses.
            openSavedLaunch(view, fallback);
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (destroyed) return;
            String fallback = savedLaunch.httpFallbackUrl(request, response.getStatusCode());
            if (fallback == null) {
                super.onReceivedHttpError(view, request, response);
                return;
            }
            openSavedLaunch(view, fallback);
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            WebResourceResponse local = savedLaunch.intercept(request);
            return local != null ? local : super.shouldInterceptRequest(view, request);
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            // Never bypass TLS validation. If the main app origin itself fails TLS before
            // mount (e.g. campus Wi-Fi captive portal), surface offline.html instead of a blank screen.
            handler.cancel();
            if (destroyed || view == null || error == null) {
                return;
            }
            if (healthMonitor.shouldFallbackOnSslError(error.getUrl(), getAppUrl())) {
                loadOfflineFallback(view);
            }
        }
    }

    private void handleManualRetry() {
        if (isInactive()) {
            return;
        }
        if (rendererDead) {
            lastRendererRecoveryMs.set(SystemClock.uptimeMillis());
            recreate();
            return;
        }
        WebView webView = getActiveWebView();
        if (webView == null) {
            return;
        }
        cancelPendingChecks();
        WebViewHealthMonitor.PageStartAction action = healthMonitor.onManualRetry(SystemClock.uptimeMillis());
        if (action == WebViewHealthMonitor.PageStartAction.ARM_STALL_WATCHDOG) {
            armStallWatchdog(WebViewHealthMonitor.STALL_TIMEOUT_MS);
        }
        reloadWithCleanCache(webView, getAppUrl());
    }

    private void handlePageStarted(WebView view) {
        if (destroyed || view == null) {
            return;
        }
        cancelPendingChecks();
        String url = view.getUrl();
        String errorUrl = getErrorUrl();
        WebViewHealthMonitor.PageStartAction action = healthMonitor.onPageStarted(
            url,
            errorUrl,
            SystemClock.uptimeMillis()
        );
        if (action == WebViewHealthMonitor.PageStartAction.CANCEL_FOR_OFFLINE) {
            restoreDefaultCacheMode(view);
            markAppReadyForReveal();
            return;
        }
        if (action == WebViewHealthMonitor.PageStartAction.ARM_STALL_WATCHDOG) {
            armStallWatchdog(WebViewHealthMonitor.STALL_TIMEOUT_MS);
        }
    }

    private void handlePageCommitVisible(WebView view, String url) {
        if (destroyed || view == null) {
            return;
        }
        String effectiveUrl = url != null && !url.isEmpty() ? url : view.getUrl();
        if (WebViewHealthMonitor.isOfflineUrl(effectiveUrl, getErrorUrl())) {
            restoreDefaultCacheMode(view);
            markAppReadyForReveal();
            return;
        }
        if (screen.waitingForReveal()) {
            startEarlyMountPolls(0);
        }
    }

    private void handlePageLoaded(WebView view) {
        if (destroyed || view == null) {
            return;
        }
        restoreDefaultCacheMode(view);
        cancelPendingChecks();
        String url = view.getUrl();
        String errorUrl = getErrorUrl();
        WebViewHealthMonitor.PageLoadAction action = healthMonitor.onPageLoaded(url, errorUrl);
        if (action == WebViewHealthMonitor.PageLoadAction.CLEAR_FOR_OFFLINE) {
            markAppReadyForReveal();
            return;
        }
        if (action == WebViewHealthMonitor.PageLoadAction.SCHEDULE_POST_LOAD_CHECK) {
            if (screen.waitingForReveal()) {
                startEarlyMountPolls(0);
            }
            mainHandler.postDelayed(postLoadCheck, WebViewHealthMonitor.POST_LOAD_GRACE_MS);
        }
    }

    private static boolean claimRendererRecovery() {
        long now = SystemClock.uptimeMillis();
        long last = lastRendererRecoveryMs.get();
        return WebViewHealthMonitor.shouldRecreateOnRenderProcessGone(now, last)
            && lastRendererRecoveryMs.compareAndSet(last, now);
    }

    private boolean handleRenderProcessGone() {
        if (isInactive()) {
            return true;
        }
        rendererDead = true;
        screen.cancelHandoff();
        cancelPendingChecks();
        if (claimRendererRecovery()) {
            mainHandler.post(() -> {
                if (!isInactive()) {
                    recreate();
                }
            });
            return true;
        }
        // Once Android fires onRenderProcessGone, the WebView instance is permanently
        // dead and cannot load offline.html. Release the splash and show a native retry UI.
        screen.rendererError();
        return true;
    }

    private void handleWarmStart() {
        if (rendererDead) {
            if (claimRendererRecovery()) {
                recreate();
            } else {
                screen.rendererError();
            }
            return;
        }
        WebView webView = getActiveWebView();
        String url = webView != null ? webView.getUrl() : null;
        WebViewHealthMonitor.WarmStartDecision decision = healthMonitor.onStart(
            url,
            getErrorUrl(),
            SystemClock.uptimeMillis()
        );
        if (webView == null) {
            return;
        }
        switch (decision.action) {
            case NONE:
                break;
            case LOAD_APP_URL:
                screen.show("Connecting…");
                armStallWatchdog(WebViewHealthMonitor.STALL_TIMEOUT_MS);
                String appUrl = getAppUrl();
                if (appUrl != null && !appUrl.isEmpty()) webView.loadUrl(appUrl);
                break;
            case REARM_STALL_WATCHDOG:
                armStallWatchdog(decision.remainingWatchdogMs);
                break;
            case CHECK_READINESS:
                evaluateReadiness(webView, result -> {
                    WebView current = getActiveWebView();
                    if (current == null) {
                        return;
                    }
                    if (healthMonitor.onWarmReadinessEvaluated(current.getUrl(), getErrorUrl(), result)) {
                        screen.show("Reconnecting…");
                        healthMonitor.onManualRetry(SystemClock.uptimeMillis());
                        armStallWatchdog(WebViewHealthMonitor.STALL_TIMEOUT_MS);
                        reloadWithCleanCache(current, getAppUrl());
                    } else {
                        markAppReadyForReveal();
                    }
                });
                break;
        }
    }

    private void startEarlyMountPolls(int index) {
        cancelEarlyPolls();
        if (destroyed || !screen.waitingForReveal() || index >= EARLY_MOUNT_POLL_DELAYS_MS.length) {
            return;
        }
        final int pollGen = earlyPollGeneration;
        activeEarlyPoll = () -> {
            activeEarlyPoll = null;
            if (isInactive() || pollGen != earlyPollGeneration || !screen.waitingForReveal()) {
                return;
            }
            WebView webView = getActiveWebView();
            if (webView == null) {
                return;
            }
            String url = webView.getUrl();
            String errorUrl = getErrorUrl();
            if (WebViewHealthMonitor.isOfflineUrl(url, errorUrl)) {
                restoreDefaultCacheMode(webView);
                healthMonitor.onEarlyMountConfirmed(url, errorUrl);
                markAppReadyForReveal();
                return;
            }
            webView.evaluateJavascript(WebViewHealthMonitor.READINESS_CHECK_JS, value -> {
                if (isInactive() || pollGen != earlyPollGeneration) {
                    return;
                }
                if (WebViewHealthMonitor.isMountedResult(value)) {
                    WebView current = getActiveWebView();
                    String currentUrl = current != null ? current.getUrl() : url;
                    restoreDefaultCacheMode(current != null ? current : webView);
                    healthMonitor.onEarlyMountConfirmed(currentUrl, getErrorUrl());
                    cancelPendingChecks();
                    markAppReadyForReveal();
                } else {
                    startEarlyMountPolls(index + 1);
                }
            });
        };
        mainHandler.postDelayed(activeEarlyPoll, EARLY_MOUNT_POLL_DELAYS_MS[index]);
    }

    private void armStallWatchdog(long delayMs) {
        mainHandler.removeCallbacks(stallCheck);
        mainHandler.postDelayed(stallCheck, delayMs);
    }

    private void runReadinessCheckAndRecover() {
        WebView webView = getActiveWebView();
        if (webView == null) {
            return;
        }
        String url = webView.getUrl();
        String errorUrl = getErrorUrl();
        if (WebViewHealthMonitor.isOfflineUrl(url, errorUrl)) {
            healthMonitor.onPageLoaded(url, errorUrl);
            markAppReadyForReveal();
            return;
        }
        evaluateReadiness(webView, result -> {
            WebView current = getActiveWebView();
            if (current == null) {
                return;
            }
            WebViewHealthMonitor.RecoveryAction action =
                healthMonitor.onReadinessEvaluated(current.getUrl(), getErrorUrl(), result);
            applyRecoveryAction(current, action);
        });
    }

    private void applyRecoveryAction(WebView view, WebViewHealthMonitor.RecoveryAction action) {
        switch (action) {
            case NONE:
                markAppReadyForReveal();
                break;
            case RETRY_WITH_CLEAN_CACHE:
                screen.retrying();
                armStallWatchdog(WebViewHealthMonitor.STALL_TIMEOUT_MS);
                reloadWithCleanCache(view, getAppUrl());
                break;
            case TRY_SAVED_LAUNCH:
                String fallback = savedLaunch.stalledUrl(view.getUrl());
                if (fallback != null) openSavedLaunch(view, fallback);
                else loadOfflineFallback(view);
                break;
            case LOAD_OFFLINE_FALLBACK:
                loadOfflineFallback(view);
                break;
        }
    }

    private void openSavedLaunch(WebView view, String fallback) {
        if (!healthMonitor.startSavedLaunch(SystemClock.uptimeMillis())) return;
        cancelPendingChecks();
        restoreDefaultCacheMode(view);
        view.stopLoading();
        armStallWatchdog(WebViewHealthMonitor.STALL_TIMEOUT_MS);
        view.loadUrl(fallback);
    }

    private void loadOfflineFallback(WebView view) {
        cancelPendingChecks();
        restoreDefaultCacheMode(view);
        String errorUrl = getErrorUrl();
        if (errorUrl != null && !errorUrl.isEmpty()) {
            view.stopLoading();
            view.loadUrl(errorUrl);
        }
        markAppReadyForReveal();
    }

    // A probe is both its timeout and its JS callback. Only the current probe
    // may complete, even when an old WebView responds after a navigation.
    private final class ReadinessProbe implements Runnable, ValueCallback<String> {
        private final ValueCallback<String> callback;

        ReadinessProbe(ValueCallback<String> callback) {
            this.callback = callback;
        }

        @Override public void run() {
            onReceiveValue(null);
        }

        @Override public void onReceiveValue(String result) {
            if (activeProbe != this) return;
            cancelProbe();
            if (!isInactive()) callback.onReceiveValue(result);
        }
    }

    private void evaluateReadiness(WebView view, ValueCallback<String> onResult) {
        cancelProbe();
        activeProbe = new ReadinessProbe(onResult);
        mainHandler.postDelayed(activeProbe, WebViewHealthMonitor.EVAL_TIMEOUT_MS);
        view.evaluateJavascript(WebViewHealthMonitor.READINESS_CHECK_JS, activeProbe);
    }

    private void cancelProbe() {
        if (activeProbe != null) mainHandler.removeCallbacks(activeProbe);
        activeProbe = null;
    }

    private void reloadWithCleanCache(WebView view, String appUrl) {
        if (appUrl == null || appUrl.isEmpty()) {
            return;
        }
        view.stopLoading();
        // Clear disk HTTP cache (preserves localStorage, IndexedDB, and cookies)
        // and bypass stale entries for this retry navigation.
        view.clearCache(true);
        bypassCacheForCurrentLoad = true;
        view.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
        view.loadUrl(appUrl);
    }

    private void restoreDefaultCacheMode(WebView view) {
        if (bypassCacheForCurrentLoad && view != null) {
            bypassCacheForCurrentLoad = false;
            view.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
        }
    }

    private void markAppReadyForReveal() {
        cancelEarlyPolls();
        screen.reveal();
    }

    private void cancelPendingChecks() {
        cancelEarlyPolls();
        mainHandler.removeCallbacks(stallCheck);
        mainHandler.removeCallbacks(postLoadCheck);
        cancelProbe();
    }

    private void cancelEarlyPolls() {
        earlyPollGeneration++;
        if (activeEarlyPoll != null) {
            mainHandler.removeCallbacks(activeEarlyPoll);
            activeEarlyPoll = null;
        }
    }

    private boolean isInactive() {
        return destroyed || isFinishing() || isDestroyed();
    }

    private WebView getActiveWebView() {
        if (isInactive() || rendererDead) {
            return null;
        }
        Bridge bridge = getBridge();
        return bridge != null ? bridge.getWebView() : null;
    }

    private String getAppUrl() {
        Bridge bridge = getBridge();
        return bridge != null ? bridge.getAppUrl() : null;
    }

    private String getErrorUrl() {
        Bridge bridge = getBridge();
        return bridge != null ? bridge.getErrorUrl() : null;
    }

    private static void preResolveServerDns(Context appContext) {
        if (appContext == null) return;
        Thread dnsThread = new Thread(() -> {
            try {
                String serverUrl = CapConfig.loadDefault(appContext).getServerUrl();
                if (serverUrl == null || serverUrl.isEmpty()) return;
                String host = Uri.parse(serverUrl).getHost();
                if (host != null && !host.isEmpty()) {
                    InetAddress.getByName(host);
                }
            } catch (Exception ignored) {
                // Best-effort DNS cache warmup only.
            }
        }, "juet-dns-warmup");
        dnsThread.setDaemon(true);
        dnsThread.start();
    }

    @SuppressWarnings("deprecation")
    private void applyWebViewTheme() {
        int surfaceColor = ContextCompat.getColor(this, R.color.app_surface);
        if (getWindow() != null) {
            getWindow().getDecorView().setBackgroundColor(surfaceColor);
        }
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            WebSettings settings = webView.getSettings();
            int nightModeFlags = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
            boolean isNight = nightModeFlags == Configuration.UI_MODE_NIGHT_YES;
            webView.setBackgroundColor(surfaceColor);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && Build.VERSION.SDK_INT < 33) {
                if (WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK_STRATEGY)) {
                    WebSettingsCompat.setForceDarkStrategy(
                        settings,
                        WebSettingsCompat.DARK_STRATEGY_WEB_THEME_DARKENING_ONLY
                    );
                }
                settings.setForceDark(isNight ? WebSettings.FORCE_DARK_ON : WebSettings.FORCE_DARK_OFF);
            }
        }
    }
}
