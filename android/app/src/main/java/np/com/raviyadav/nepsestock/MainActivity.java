package np.com.raviyadav.nepsestock;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * NEPSE Stock Android shell: bundled web app in a WebView plus a native
 * fetch bridge (avoids CORS, keeps ShareSansar session cookies for the
 * price-history POST). Created by Ravi Yadav. MIT — see ../../LICENSE.
 */
public class MainActivity extends Activity {
    private WebView webView;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private final Map<String, String> cookies = new HashMap<>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(253, 246, 236));
        // targetSdk 36 edge-to-edge: pad for system bars + IME so the tab bar
        // and forms are never hidden behind them.
        webView.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return insets;
        });
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("file:///android_asset/")) return false;
                try {
                    startActivity(new android.content.Intent(
                            android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url)));
                } catch (Exception ignored) { }
                return true;
            }
        });
        webView.addJavascriptInterface(new Bridge(), "NepseNative");
        setContentView(webView);
        webView.loadUrl("file:///android_asset/index.html");
    }

    @Override
    public void onBackPressed() {
        // Close an open sheet first, then walk WebView history, then exit.
        webView.evaluateJavascript(
                "(function(){var b=document.getElementById('backdrop');" +
                "if(b){b.remove();return 'sheet';}return '';})()",
                value -> {
                    if (value == null || !value.contains("sheet")) {
                        if (webView.canGoBack()) webView.goBack();
                        else finish();
                    }
                });
    }

    @Override
    protected void onDestroy() {
        pool.shutdownNow();
        super.onDestroy();
    }

    public class Bridge {
        /** Async fetch for the web app; result returns via __nepseFetchCb. */
        @JavascriptInterface
        public void fetch(final int id, final String method, final String url,
                          final String body, final String headersJson) {
            pool.execute(() -> {
                try {
                    HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setRequestMethod(method == null ? "GET" : method);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(30000);
                    conn.setInstanceFollowRedirects(true);
                    conn.setRequestProperty("User-Agent",
                            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 " +
                            "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
                    conn.setRequestProperty("Accept", "text/html,application/json,*/*");
                    String host = new URL(url).getHost();
                    synchronized (cookies) {
                        String c = cookies.get(host);
                        if (c != null) conn.setRequestProperty("Cookie", c);
                    }
                    if (headersJson != null && !headersJson.isEmpty()) {
                        JSONObject headers = new JSONObject(headersJson);
                        Iterator<String> keys = headers.keys();
                        while (keys.hasNext()) {
                            String k = keys.next();
                            conn.setRequestProperty(k, headers.optString(k));
                        }
                    }
                    if (body != null && !body.isEmpty()) {
                        conn.setDoOutput(true);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(body.getBytes(StandardCharsets.UTF_8));
                        }
                    }
                    int status = conn.getResponseCode();
                    storeCookies(host, conn);
                    InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    StringBuilder sb = new StringBuilder();
                    if (in != null) {
                        try (BufferedReader r = new BufferedReader(
                                new InputStreamReader(in, StandardCharsets.UTF_8))) {
                            char[] buf = new char[16384];
                            int n;
                            while ((n = r.read(buf)) > 0) sb.append(buf, 0, n);
                        }
                    }
                    callback(id, true, status, sb.toString());
                } catch (Exception e) {
                    callback(id, false, 0, e.getMessage() == null ? "Network error" : e.getMessage());
                }
            });
        }

        private void storeCookies(String host, HttpURLConnection conn) {
            Map<String, List<String>> fields = conn.getHeaderFields();
            if (fields == null) return;
            Map<String, String> jar = new HashMap<>();
            synchronized (cookies) {
                String existing = cookies.get(host);
                if (existing != null) {
                    for (String pair : existing.split("; ")) {
                        int eq = pair.indexOf('=');
                        if (eq > 0) jar.put(pair.substring(0, eq), pair.substring(eq + 1));
                    }
                }
            }
            for (Map.Entry<String, List<String>> e : fields.entrySet()) {
                if (e.getKey() != null && e.getKey().equalsIgnoreCase("Set-Cookie")) {
                    for (String v : e.getValue()) {
                        String pair = v.split(";", 2)[0].trim();
                        int eq = pair.indexOf('=');
                        if (eq > 0) jar.put(pair.substring(0, eq), pair.substring(eq + 1));
                    }
                }
            }
            if (!jar.isEmpty()) {
                StringBuilder sb = new StringBuilder();
                for (Map.Entry<String, String> e : jar.entrySet()) {
                    if (sb.length() > 0) sb.append("; ");
                    sb.append(e.getKey()).append('=').append(e.getValue());
                }
                synchronized (cookies) { cookies.put(host, sb.toString()); }
            }
        }

        private void callback(final int id, final boolean ok, final int status, String body) {
            final String b64 = Base64.encodeToString(
                    body.getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
            runOnUiThread(() -> webView.evaluateJavascript(
                    "window.__nepseFetchCb&&window.__nepseFetchCb(" + id + "," + ok + "," +
                    status + ",'" + b64 + "')", null));
        }
    }
}
