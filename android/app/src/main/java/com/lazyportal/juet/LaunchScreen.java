package com.lazyportal.juet;

import android.os.Handler;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.splashscreen.SplashScreenViewProvider;

/** Owns the system splash and native overlay. Never navigates or reloads the WebView. */
final class LaunchScreen {
    private static final long MAX_SYSTEM_SPLASH_MS = 1_100L;
    private static final long SPLASH_EXIT_FADE_MS = 180L;
    private final AppCompatActivity activity;
    private final Handler handler;
    private final Runnable handoff = this::showConnecting;
    final long startedAt = SystemClock.uptimeMillis();
    private BootOverlay overlay;
    private boolean ready;
    private boolean released;

    // Install before BridgeActivity.onCreate, attach the overlay after the content exists.
    LaunchScreen(AppCompatActivity activity, Handler handler) {
        this.activity = activity;
        this.handler = handler;
        SplashScreen splash = SplashScreen.installSplashScreen(activity);
        splash.setKeepOnScreenCondition(this::keepSplash);
        splash.setOnExitAnimationListener(provider -> {
            released = true;
            View view = provider.getView();
            if (inactive() || view == null) {
                removeSplashQuietly(provider);
                return;
            }
            view.animate().alpha(0f).setDuration(SPLASH_EXIT_FADE_MS)
                .withEndAction(() -> removeSplashQuietly(provider)).start();
        });
    }

    void attach(Runnable retry) {
        View content = activity.findViewById(android.R.id.content);
        if (content instanceof ViewGroup) {
            overlay = new BootOverlay(activity, retry);
            overlay.attachTo((ViewGroup) content);
        }
    }

    void scheduleHandoff() {
        handler.postDelayed(handoff, MAX_SYSTEM_SPLASH_MS);
    }

    private boolean keepSplash() {
        if (ready || released || inactive()) return false;
        if (SystemClock.uptimeMillis() - startedAt < MAX_SYSTEM_SPLASH_MS) return true;
        showConnecting();
        return false;
    }

    private void showConnecting() {
        if (ready || inactive()) return;
        if (overlay != null && !overlay.isVisible()) overlay.show("Connecting…");
        released = true;
        invalidateContent();
    }

    private void invalidateContent() {
        View content = activity.findViewById(android.R.id.content);
        if (content != null) content.invalidate();
    }

    boolean waitingForReveal() {
        return !ready || (overlay != null && overlay.isVisible());
    }

    void show(String status) {
        if (overlay != null) overlay.show(status);
    }

    void retrying() {
        if (overlay == null) return;
        if (overlay.isVisible()) overlay.setStatus("Retrying…");
        else overlay.show("Retrying…");
    }

    void rendererError() {
        stop();
        if (overlay != null) overlay.showError("The page stopped unexpectedly.");
        invalidateContent();
    }

    void reveal() {
        stop();
        if (overlay != null) overlay.dismiss();
        invalidateContent();
    }

    void applyTheme() {
        if (overlay != null) overlay.applyTheme();
    }

    void cancelHandoff() {
        handler.removeCallbacks(handoff);
    }

    void stop() {
        ready = true;
        cancelHandoff();
    }

    void destroy() {
        stop();
        if (overlay != null) overlay.destroy();
        overlay = null;
    }

    private boolean inactive() {
        return activity.isFinishing() || activity.isDestroyed();
    }

    private static void removeSplashQuietly(SplashScreenViewProvider provider) {
        try {
            provider.remove();
        } catch (RuntimeException ignored) {
            // The window may already be tearing down.
        }
    }
}
