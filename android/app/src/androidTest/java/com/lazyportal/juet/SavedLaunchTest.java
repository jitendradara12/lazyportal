package com.lazyportal.juet;

import static org.junit.Assert.*;
import static org.junit.Assume.assumeTrue;

import android.net.Uri;
import android.os.SystemClock;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebViewClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.webkit.WebViewFeature;
import java.io.IOException;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class SavedLaunchTest {
    private static final String SEED =
        "(async () => {" +
        // LOAD_NO_CACHE doesn't bypass a worker installed by earlier activities.
        "const worker = await navigator.serviceWorker.getRegistration('/');" +
        "await worker?.unregister();" +
        "localStorage.setItem('juet.portal.session.v1',JSON.stringify({username:'savedtest',instituteid:'i',token:'test'}));" +
        "function save(key,data){localStorage.setItem('juet.cache.'+key+':savedtest:i',JSON.stringify({updatedAt:Date.now(),data:data}))}" +
        "save('att.initial',{semesters:[],rows:[{subjectid:'s',subjectcode:'NETWORKS(CS101)',Lpercentage:80}]});" +
        "save('marks.latest',{historyRecovered:true,semesters:[{registrationid:'r',registrationcode:'2026ODDSEM'}]," +
        "rows:[{subjectcode:'PH304',eventcode:'T1',obtainedmarks:12,fullmarks:15}]});" +
        "window.seeded = true;})()";

    private static WebResourceRequest get(String url, boolean main) {
        return new WebResourceRequest() {
            public Uri getUrl() { return Uri.parse(url); }
            public boolean isForMainFrame() { return main; }
            public boolean isRedirect() { return false; }
            public boolean hasGesture() { return false; }
            public String getMethod() { return "GET"; }
            public Map<String, String> getRequestHeaders() { return Collections.emptyMap(); }
        };
    }

    @Test public void onlyAnAppNavigationCanFallBackAndItCannotLoop() {
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                activity.getBridge().getWebView().stopLoading();
                SavedLaunch launch = new SavedLaunch(activity.getBridge());
                String app = activity.getBridge().getAppUrl();
                int offline = WebViewClient.ERROR_HOST_LOOKUP;
                String saved = launch.fallbackUrl(get(app, true), offline);
                assertEquals(app + "/__saved__/index.html", saved);
                assertEquals(saved, launch.stalledUrl(null));
                assertEquals(saved, launch.stalledUrl("about:blank"));
                assertEquals(saved + "?tab=marks#marks", launch.stalledUrl(app + "/?tab=marks#marks"));
                assertNull(launch.stalledUrl(saved));
                assertNull(launch.stalledUrl(app + "/api/student"));
                assertNull(launch.stalledUrl("https://other.invalid/"));
                assertEquals(saved, launch.httpFallbackUrl(get(app, true), 503));
                assertEquals(saved, launch.httpFallbackUrl(get(app + "/index.html", true), 500));
                assertNull(launch.httpFallbackUrl(get(app, true), 403));
                assertNull(launch.httpFallbackUrl(get(app, false), 502));
                assertNull(launch.httpFallbackUrl(get(saved, true), 503));
                assertNull(launch.httpFallbackUrl(get(app + "/api/student", true), 503));
                assertNull(launch.httpFallbackUrl(get("https://other.invalid/", true), 503));
                assertNull(launch.fallbackUrl(get(saved, true), offline));
                assertNull(launch.fallbackUrl(get(app, false), offline));
                assertNull(launch.fallbackUrl(get(app + "/api/student", true), offline));
                assertNull(launch.fallbackUrl(get("https://other.invalid/", true), offline));
                assertNull(launch.fallbackUrl(get(app, true), WebViewClient.ERROR_FAILED_SSL_HANDSHAKE));
                assertNull(launch.intercept(get(app, true)));
                assertNull(launch.intercept(get("https://other.invalid/__saved__/index.html", true)));
                assertNull(launch.intercept(get(app + "/__saved__/assets/../sw.js", false)));
                assertNull(launch.intercept(get(app + "/__saved__/sw.js", false)));
                // Include lazy files used after reconnect, such as the PDF worker.
                try {
                    String[] files = activity.getAssets().list("public/assets");
                    assertTrue(files.length > 0);
                    for (String file : files) {
                        if (!file.matches(".*\\.(js|css|mjs)")) continue;
                        WebResourceResponse response = launch.intercept(get(app + "/__saved__/assets/" + file, false));
                        assertNotNull(file, response);
                        response.getData().close();
                    }
                } catch (IOException e) {
                    throw new AssertionError(e);
                }
            });
        }
    }

    @Test public void blockedNetworkLaunchReadsHostedAttendanceAndLazyResults() throws Exception {
        // The stock Android 7 emulator predates JS modules and cannot run the production UI.
        assumeTrue(WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT));
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                WebView view = activity.getBridge().getWebView();
                view.stopLoading();
                view.getSettings().setBlockNetworkLoads(true);
                view.setNetworkAvailable(false);
                // WebView requires a real document for the service worker API.
                view.loadUrl(activity.getBridge().getAppUrl() + "/__saved__/offline.html");
            });
            try {
                await(scenario, "location.pathname === '/__saved__/offline.html' && document.readyState === 'complete'");
                evaluate(scenario, SEED);
                await(scenario, "window.seeded === true");
                scenario.onActivity(activity -> {
                    WebView view = activity.getBridge().getWebView();
                    view.getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
                    view.loadUrl(activity.getBridge().getAppUrl());
                });
                await(scenario, "!!document.querySelector('script[src^=\"/__saved__/assets/\"]')");
                await(scenario, "document.querySelector('.att-subject-row')?.textContent.toLowerCase().includes('networks')");
                await(scenario, "!!window.Capacitor && window.Capacitor.isNativePlatform()");
                evaluate(scenario, "Array.from(document.querySelectorAll('nav button')).find(b=>b.textContent.includes('Results')).click()");
                await(scenario, "document.querySelector('.score-header .score-value')?.textContent === '12/15'");
            } finally {
                evaluate(scenario, "['juet.portal.session.v1','juet.cache.att.initial:savedtest:i','juet.cache.marks.latest:savedtest:i']" +
                    ".forEach(k=>localStorage.removeItem(k))");
            }
        }
    }

    private static void await(ActivityScenario<MainActivity> scenario, String condition) throws Exception {
        long until = SystemClock.uptimeMillis() + 12000;
        while (SystemClock.uptimeMillis() < until) {
            if ("true".equals(evaluate(scenario, condition))) return;
            SystemClock.sleep(120);
        }
        fail(condition + " on " + evaluate(scenario, "[location.pathname,document.title,document.readyState,document.scripts.length]"));
    }

    private static String evaluate(ActivityScenario<MainActivity> scenario, String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> result = new AtomicReference<>();
        scenario.onActivity(activity -> activity.getBridge().getWebView().evaluateJavascript(script, value -> {
            result.set(value);
            done.countDown();
        }));
        done.await(2, TimeUnit.SECONDS);
        return result.get();
    }
}
