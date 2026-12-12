package com.lazyportal.juet;

import static org.junit.Assert.*;

import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class BootOverlayTest {
    @Test public void errorOffersRetryAndRetryReturnsToLoading() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                assertEquals("com.lazyportal.juet", activity.getPackageName());
                activity.getBridge().getWebView().stopLoading();
                FrameLayout host = new FrameLayout(activity);
                int[] retries = {0};
                BootOverlay overlay = new BootOverlay(activity, () -> retries[0]++);
                try {
                    overlay.attachTo(host);
                    overlay.show("Connecting…");
                    assertTrue(overlay.isVisible());
                    TextView retry = findText(host, "Retry");
                    assertNotNull(retry);
                    assertEquals(View.GONE, retry.getVisibility());
                    overlay.showError("Stopped");
                    assertEquals(View.VISIBLE, retry.getVisibility());
                    assertNotNull(findText(host, "Stopped"));
                    assertTrue(retry.performClick());
                    assertEquals(1, retries[0]);
                    assertNotNull(findText(host, "Retrying…"));
                    assertEquals(View.GONE, retry.getVisibility());
                    overlay.dismiss();
                    assertFalse(overlay.isVisible());
                } finally {
                    overlay.destroy();
                }
            });
        }
    }

    private static TextView findText(View view, String text) {
        if (view instanceof TextView && text.contentEquals(((TextView) view).getText())) return (TextView) view;
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                TextView match = findText(group.getChildAt(i), text);
                if (match != null) return match;
            }
        }
        return null;
    }
}
