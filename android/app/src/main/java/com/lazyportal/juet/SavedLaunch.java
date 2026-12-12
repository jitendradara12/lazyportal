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

    private boolean isAppOrigin(Uri url) {
        return "https".equals(url.getScheme()) &&
            WebViewHealthMonitor.sameOrigin(url.toString(), appUrl);
    }

    String stalledUrl(String currentUrl) {
        // Before the first navigation commits, WebView may still report about:blank.
        String target = WebViewHealthMonitor.isBlankUrl(currentUrl) ? appUrl : currentUrl;
        return target == null ? null : entryUrl(Uri.parse(target));
    }

    private String entryUrl(Uri url) {
        if (!isAppOrigin(url)) return null;
        String path = url.getEncodedPath();
        if (!"".equals(path) && !"/".equals(path) && !"/index.html".equals(path)) return null;
        return url.buildUpon().encodedPath(BASE + "index.html").build().toString();
    }

    private String entryFallback(WebResourceRequest request) {
        if (!request.isForMainFrame() || !"GET".equals(request.getMethod())) return null;
        return entryUrl(request.getUrl());
    }

    String httpFallbackUrl(WebResourceRequest request, int status) {
        return status >= 500 && status < 600 ? entryFallback(request) : null;
    }

    String fallbackUrl(WebResourceRequest request, int code) {
        switch (code) {
            // Chromium maps some offline failures to the generic WebView error.
            case WebViewClient.ERROR_UNKNOWN:
            case WebViewClient.ERROR_HOST_LOOKUP:
            case WebViewClient.ERROR_CONNECT:
            case WebViewClient.ERROR_TIMEOUT:
            case WebViewClient.ERROR_IO:
                return entryFallback(request);
            default:
                return null;
        }
    }

    WebResourceResponse intercept(WebResourceRequest request) {
        String path = request.getUrl().getEncodedPath();
        if (path == null || !path.startsWith(BASE) || !"GET".equals(request.getMethod()) || !isAppOrigin(request.getUrl())) return null;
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
