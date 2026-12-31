package np.com.raviyadav.nepsestock;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * NEPSE Stock Android shell: bundled web app in a WebView plus a native
 * fetch bridge (avoids CORS, keeps ShareSansar session cookies for the
 * price-history POST). Created by Ravi Yadav. MIT — see ../../LICENSE.
 */
public class MainActivity extends Activity {
    private static final Set<String> ALLOWED_HOSTS = new HashSet<>(
            Arrays.asList("www.sharesansar.com", "sharesansar.com"));
    private static final Set<String> ALLOWED_METHODS = new HashSet<>(
            Arrays.asList("GET", "POST"));
    private static final Set<String> ALLOWED_HEADERS = new HashSet<>(
            Arrays.asList("x-requested-with", "x-csrf-token", "content-type", "accept"));
    private static final int MAX_REDIRECTS = 5;
    private static final int MAX_RESPONSE_CHARS = 10 * 1024 * 1024;

    private WebView webView;
    private Object backCallback;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private final Map<String, String> cookies = new HashMap<>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(253, 246, 236));
        // targetSdk 36 edge-to-edge: pad for system bars + IME so the tab bar
        // and forms are never hidden behind them. Guard API 30+ APIs for minSdk 26.
        webView.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                android.graphics.Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            } else {
                v.setPadding(
                        insets.getSystemWindowInsetLeft(),
                        insets.getSystemWindowInsetTop(),
                        insets.getSystemWindowInsetRight(),
                        insets.getSystemWindowInsetBottom());
                return insets.consumeSystemWindowInsets();
            }
        });
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (isBundledAssetUri(uri)) return false;
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
                if ("https".equals(scheme) || "http".equals(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) { }
                }
                return true;
            }
        });
        webView.addJavascriptInterface(new Bridge(), "NepseNative");
        setContentView(webView);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backCallback = Api33Back.register(this, this::handleBack);
        }
        webView.loadUrl("file:///android_asset/index.html");
    }

    private boolean isBundledAssetUri(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        String path = uri.getPath();
        return "file".equalsIgnoreCase(scheme)
                && path != null
                && path.startsWith("/android_asset/")
                && !path.contains("..");
    }

    private void handleBack() {
        if (webView == null || isDestroyed()) {
            finish();
            return;
        }
        // Close an open sheet first, then walk WebView history, then exit.
        webView.evaluateJavascript(
                "(function(){var b=document.getElementById('backdrop');" +
                "if(b){b.remove();return 'sheet';}return '';})()",
                value -> {
                    if (isFinishing() || isDestroyed() || webView == null) return;
                    if (value == null || !value.contains("sheet")) {
                        if (webView.canGoBack()) webView.goBack();
                        else finish();
                    }
                });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && backCallback != null) {
            Api33Back.unregister(this, backCallback);
            backCallback = null;
        }
        pool.shutdownNow();
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private static final class Api33Back {
        static Object register(Activity activity, Runnable onBack) {
            OnBackInvokedCallback cb = onBack::run;
            activity.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, cb);
            return cb;
        }

        static void unregister(Activity activity, Object cb) {
            if (cb instanceof OnBackInvokedCallback) {
                activity.getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(
                        (OnBackInvokedCallback) cb);
            }
        }
    }

    private static URL validateShareSansarUrl(String rawUrl) throws Exception {
        if (rawUrl == null || rawUrl.isEmpty()) throw new SecurityException("Empty URL");
        URL parsed = new URL(rawUrl);
        String protocol = parsed.getProtocol();
        String host = parsed.getHost() == null ? "" : parsed.getHost().toLowerCase(Locale.ROOT);
        int port = parsed.getPort();
        String authority = parsed.getAuthority() == null ? "" : parsed.getAuthority().toLowerCase(Locale.ROOT);
        if (!"https".equalsIgnoreCase(protocol)) {
            throw new SecurityException("Only HTTPS requests are allowed");
        }
        if (parsed.getUserInfo() != null || !ALLOWED_HOSTS.contains(host)) {
            throw new SecurityException("Blocked host");
        }
        if (port != -1 && port != 443) {
            throw new SecurityException("Blocked port");
        }
        if (!authority.equals(host) && !authority.equals(host + ":443")) {
            throw new SecurityException("Invalid URL authority");
        }
        return parsed;
    }

    public class Bridge {
        /** Async fetch for the web app; result returns via __nepseFetchCb. */
        @JavascriptInterface
        public void fetch(final int id, final String method, final String url,
                          final String body, final String headersJson) {
            pool.execute(() -> {
                HttpURLConnection conn = null;
                try {
                    String curMethod = method == null ? "GET" : method.trim().toUpperCase(Locale.ROOT);
                    if (!ALLOWED_METHODS.contains(curMethod)) {
                        throw new SecurityException("Unsupported HTTP method");
                    }
                    URL curUrl = validateShareSansarUrl(url);
                    String curBody = body;
                    Map<String, String> reqHeaders = parseSafeHeaders(headersJson);
                    int status = 0;

                    for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
                        conn = (HttpURLConnection) curUrl.openConnection();
                        conn.setRequestMethod(curMethod);
                        conn.setConnectTimeout(20000);
                        conn.setReadTimeout(30000);
                        conn.setInstanceFollowRedirects(false);
                        conn.setRequestProperty("User-Agent",
                                "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 " +
                                "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
                        conn.setRequestProperty("Accept", "text/html,application/json,*/*");
                        String host = curUrl.getHost().toLowerCase(Locale.ROOT);
                        synchronized (cookies) {
                            String c = cookies.get(host);
                            if (c != null) conn.setRequestProperty("Cookie", c);
                        }
                        for (Map.Entry<String, String> h : reqHeaders.entrySet()) {
                            conn.setRequestProperty(h.getKey(), h.getValue());
                        }
                        if ("POST".equals(curMethod) && curBody != null && !curBody.isEmpty()) {
                            conn.setDoOutput(true);
                            try (OutputStream os = conn.getOutputStream()) {
                                os.write(curBody.getBytes(StandardCharsets.UTF_8));
                            }
                        }
                        status = conn.getResponseCode();
                        storeCookies(host, conn);

                        if (status == 301 || status == 302 || status == 303
                                || status == 307 || status == 308) {
                            String loc = conn.getHeaderField("Location");
                            conn.disconnect();
                            conn = null;
                            if (loc == null || loc.isEmpty() || hop == MAX_REDIRECTS) {
                                throw new SecurityException("Too many or invalid redirects");
                            }
                            curUrl = validateShareSansarUrl(new URL(curUrl, loc).toString());
                            if (status == 301 || status == 302 || status == 303) {
                                curMethod = "GET";
                                curBody = null;
                                reqHeaders.remove("content-type");
                                reqHeaders.remove("x-csrf-token");
                            }
                            continue;
                        }
                        break;
                    }

                    InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    StringBuilder sb = new StringBuilder();
                    if (in != null) {
                        try (BufferedReader r = new BufferedReader(
                                new InputStreamReader(in, StandardCharsets.UTF_8))) {
                            char[] buf = new char[16384];
                            int n;
                            while ((n = r.read(buf)) > 0) {
                                if (sb.length() + n > MAX_RESPONSE_CHARS) {
                                    throw new IllegalStateException("Response too large");
                                }
                                sb.append(buf, 0, n);
                            }
                        }
                    }
                    callback(id, true, status, sb.toString());
                } catch (Exception e) {
                    callback(id, false, 0, e.getMessage() == null ? "Network error" : e.getMessage());
                } finally {
                    if (conn != null) conn.disconnect();
                }
            });
        }

        private Map<String, String> parseSafeHeaders(String headersJson) throws Exception {
            Map<String, String> safe = new HashMap<>();
            if (headersJson == null || headersJson.isEmpty()) return safe;
            JSONObject headers = new JSONObject(headersJson);
            Iterator<String> keys = headers.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                String low = k.toLowerCase(Locale.ROOT);
                String val = headers.optString(k, "");
                if (!ALLOWED_HEADERS.contains(low)) continue;
                if (k.indexOf('\r') >= 0 || k.indexOf('\n') >= 0
                        || val.indexOf('\r') >= 0 || val.indexOf('\n') >= 0) {
                    throw new SecurityException("Invalid header");
                }
                safe.put(low, val);
            }
            return safe;
        }

        private void storeCookies(String host, HttpURLConnection conn) {
            Map<String, List<String>> fields = conn.getHeaderFields();
            if (fields == null) return;
            String key = host.toLowerCase(Locale.ROOT);
            Map<String, String> jar = new HashMap<>();
            synchronized (cookies) {
                String existing = cookies.get(key);
                if (existing != null) {
                    for (String pair : existing.split(";")) {
                        String trimmed = pair.trim();
                        int eq = trimmed.indexOf('=');
                        if (eq > 0) jar.put(trimmed.substring(0, eq), trimmed.substring(eq + 1));
                    }
                }
            }
            for (Map.Entry<String, List<String>> e : fields.entrySet()) {
                if (e.getKey() != null && e.getKey().equalsIgnoreCase("Set-Cookie")) {
                    for (String v : e.getValue()) {
                        String[] parts = v.split(";");
                        String pair = parts[0].trim();
                        int eq = pair.indexOf('=');
                        if (eq <= 0) continue;
                        String name = pair.substring(0, eq).trim();
                        String value = pair.substring(eq + 1).trim();
                        boolean expired = value.isEmpty();
                        for (int i = 1; i < parts.length; i++) {
                            String attr = parts[i].trim().toLowerCase(Locale.ROOT);
                            if (attr.startsWith("max-age=")) {
                                try {
                                    if (Long.parseLong(attr.substring(8).trim()) <= 0) expired = true;
                                } catch (NumberFormatException ignored) { }
                            }
                        }
                        if (expired) jar.remove(name);
                        else jar.put(name, value);
                    }
                }
            }
            synchronized (cookies) {
                if (jar.isEmpty()) {
                    cookies.remove(key);
                } else {
                    StringBuilder sb = new StringBuilder();
                    for (Map.Entry<String, String> e : jar.entrySet()) {
                        if (sb.length() > 0) sb.append("; ");
                        sb.append(e.getKey()).append('=').append(e.getValue());
                    }
                    cookies.put(key, sb.toString());
                }
            }
        }

        private void callback(final int id, final boolean ok, final int status, String body) {
            final String safeBody = body == null ? "" : body;
            final String b64 = Base64.encodeToString(
                    safeBody.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || webView == null) return;
                webView.evaluateJavascript(
                        "window.__nepseFetchCb&&window.__nepseFetchCb(" + id + "," + ok + "," +
                        status + ",'" + b64 + "')", null);
            });
        }
    }
}
