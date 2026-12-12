package com.lazyportal.juet;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebViewClient;
import com.getcapacitor.Bridge;
import java.io.IOException;
import java.io.InputStream;
import java.util.Collections;
import java.util.regex.Pattern;

/** The signed APK is a last resort. Normal launches always request the hosted app. */
final class SavedLaunch {
    private static final String BASE = "/__saved__/";
    private static final Pattern ASSET = Pattern.compile("assets/[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*\\.(js|css|mjs)");
    private final Bridge bridge;
    private final String appUrl;

    SavedLaunch(Bridge bridge) {
        this.bridge = bridge;
        appUrl = bridge.getAppUrl();
    }

    private boolean appRequest(WebResourceRequest request) {
        Uri url = request.getUrl();
        return "GET".equals(request.getMethod()) && "https".equals(url.getScheme()) &&
            WebViewHealthMonitor.sameOrigin(url.toString(), appUrl);
    }

    String fallbackUrl(WebResourceRequest request, int code) {
        if (!request.isForMainFrame() || !appRequest(request)) return null;
        Uri url = request.getUrl();
        String path = url.getEncodedPath();
        if (!"".equals(path) && !"/".equals(path) && !"/index.html".equals(path)) return null;
        switch (code) {
            // Chromium maps some offline failures to the generic WebView error.
            case WebViewClient.ERROR_UNKNOWN:
            case WebViewClient.ERROR_HOST_LOOKUP:
            case WebViewClient.ERROR_CONNECT:
            case WebViewClient.ERROR_TIMEOUT:
            case WebViewClient.ERROR_IO:
                return url.buildUpon().encodedPath(BASE + "index.html").build().toString();
            default:
                return null;
        }
    }

    WebResourceResponse intercept(WebResourceRequest request) {
        String path = request.getUrl().getEncodedPath();
        if (path == null || !path.startsWith(BASE) || !appRequest(request)) return null;
        String file = path.substring(BASE.length());
        boolean document = file.equals("index.html") || file.equals("offline.html");
        if (document ? !request.isForMainFrame() : !ASSET.matcher(file).matches()) return null;

        try {
            InputStream data = bridge.getContext().getAssets().open("public/" + file);
            // Older WebViews inject Capacitor into HTML instead of at document start.
            if (file.equals("index.html")) data = bridge.getLocalServer().getJavaScriptInjectedStream(data);
            String mime = document ? "text/html" : file.endsWith(".css") ? "text/css" : "text/javascript";
            return new WebResourceResponse(mime, "UTF-8", 200, "OK",
                Collections.singletonMap("Cache-Control", "no-store"), data);
        } catch (IOException missing) {
            return null;
        }
    }
}
