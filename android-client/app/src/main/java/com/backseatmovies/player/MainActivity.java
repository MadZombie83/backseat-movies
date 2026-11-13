package com.backseatmovies.player;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.res.ColorStateList;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.InputStream;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URI;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import android.os.SystemClock;

/** Hosts or joins a local room using the existing Backseat player. */
public final class MainActivity extends Activity {
    private static final int FILE_PICKER_REQUEST = 101;
    private static final int HOST_PICKER_REQUEST = 102;
    private static final String URL_KEY = "server-url";
    private static final String AWAKE_KEY = "keep-awake";

    private FrameLayout root;
    private LinearLayout content;
    private WebView player;
    private EditText address;
    private TextView status;
    private CheckBox stayAwake;
    private View fullscreenView;
    private WebChromeClient.CustomViewCallback fullscreenCallback;
    private ValueCallback<Uri[]> pendingFiles;
    private String connectedOrigin;
    private final ExecutorService hostWorker = Executors.newSingleThreadExecutor();
    private LocalHost localHost;
    private Button hostButton;
    private Button connect;
    private String hostAddresses;
    private int hostGeneration;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.brand_navy));
        content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(12);
        content.setPadding(pad, pad, pad, pad);
        root.addView(content, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

        ImageView brandImage = new ImageView(this);
        brandImage.setImageResource(R.drawable.splash_logo);
        brandImage.setAdjustViewBounds(true);
        brandImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
        content.addView(brandImage, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(110)));

        TextView heading = new TextView(this);
        heading.setText("One Movie. Every Screen. Together.");
        heading.setTextSize(17);
        heading.setTextColor(getColor(R.color.brand_text_primary));
        content.addView(heading);

        address = new EditText(this);
        address.setSingleLine(true);
        address.setHint("http://192.168.1.50:8787");
        address.setTextColor(getColor(R.color.brand_text_primary));
        address.setHintTextColor(getColor(R.color.brand_text_secondary));
        address.setText(getPreferences(MODE_PRIVATE).getString(URL_KEY, ""));
        content.addView(address, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        connect = new Button(this);
        connect.setText("Connect to host");
        connect.setTextColor(getColor(R.color.brand_navy));
        connect.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.brand_accent)));
        content.addView(connect);
        connect.setOnClickListener(v -> connectToServer(address.getText().toString().trim()));

        hostButton = new Button(this);
        hostButton.setText("Host local movie");
        content.addView(hostButton);
        hostButton.setOnClickListener(v -> {
            if (localHost != null) {
                stopHosting();
                return;
            }
            Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            picker.setType("video/*");
            picker.addCategory(Intent.CATEGORY_OPENABLE);
            picker.putExtra(Intent.EXTRA_LOCAL_ONLY, true);
            try {
                startActivityForResult(picker, HOST_PICKER_REQUEST);
            } catch (ActivityNotFoundException error) {
                status.setText("No system movie picker is available.");
            }
        });

        stayAwake = new CheckBox(this);
        stayAwake.setText("Keep screen awake while Backseat Movies is open");
        stayAwake.setTextColor(getColor(R.color.brand_text_primary));
        stayAwake.setChecked(getPreferences(MODE_PRIVATE).getBoolean(AWAKE_KEY, true));
        stayAwake.setOnCheckedChangeListener((button, checked) -> {
            getPreferences(MODE_PRIVATE).edit().putBoolean(AWAKE_KEY, checked).apply();
            applyScreenAwake();
        });
        content.addView(stayAwake);

        status = new TextView(this);
        status.setText("Host a movie on this device or enter the address of another host.");
        status.setTextColor(getColor(R.color.brand_text_secondary));
        content.addView(status);

        player = new WebView(this);
        player.setBackgroundColor(getColor(R.color.brand_navy));
        player.getSettings().setJavaScriptEnabled(true);
        player.getSettings().setDomStorageEnabled(true);
        // Playback permission remains controlled by the web player; automatic
        // synchronized starts may occur after Prepare's explicit user tap.
        player.getSettings().setMediaPlaybackRequiresUserGesture(false);
        player.getSettings().setAllowFileAccess(false);
        player.getSettings().setAllowContentAccess(true);
        player.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String requestedOrigin = originOf(request.getUrl().toString());
                // Do not navigate to untrusted web pages inside the app.
                return connectedOrigin == null || !connectedOrigin.equals(requestedOrigin);
            }
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        android.webkit.WebResourceError error) {
                if (request.isForMainFrame()) {
                    status.setText("Unable to reach the companion. Check address, Wi-Fi and firewall.");
                }
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                if (!url.equals(connectedOrigin) && !url.equals(connectedOrigin + "/")) return;
                status.setText(localHost != null ? hostAddresses : "Host address: " + connectedOrigin);
            }
        });
        player.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = callback;
                try {
                    startActivityForResult(params.createIntent(), FILE_PICKER_REQUEST);
                    return true;
                } catch (ActivityNotFoundException error) {
                    pendingFiles.onReceiveValue(null);
                    pendingFiles = null;
                    Toast.makeText(MainActivity.this, "No file picker available", Toast.LENGTH_LONG).show();
                    return false;
                }
            }
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (fullscreenView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                fullscreenView = view;
                fullscreenCallback = callback;
                content.setVisibility(View.GONE);
                root.addView(view, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
            }
            @Override
            public void onHideCustomView() {
                exitFullscreen();
            }
        });
        content.addView(player, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        applyScreenAwake();

        // Restore the address, not a video session: the browser must reselect its
        // local file after process death or reload, as in the existing web player.
        if (savedInstanceState == null && address.length() > 0) {
            connectToServer(address.getText().toString().trim());
        }
    }

    private void connectToServer(String url) {
        String origin = originOf(url);
        if (origin == null || !isAllowedLanOrigin(origin)) {
            status.setText("Enter a trusted local companion address, e.g. http://192.168.1.50:8787");
            return;
        }
        connectedOrigin = origin;
        getPreferences(MODE_PRIVATE).edit().putString(URL_KEY, origin).apply();
        status.setText("Connecting to " + origin + "…");
        player.loadUrl(origin);
    }

    private void startHosting(Uri uri) {
        int generation = ++hostGeneration;
        hostButton.setEnabled(false);
        connect.setEnabled(false);
        status.setText("Opening the selected movie…");
        hostWorker.execute(() -> {
            LocalHost candidate = null;
            try {
                LocalMovie movie = new LocalMovie(getContentResolver(), uri);
                Map<String, LocalHost.Asset> assets = new LinkedHashMap<>();
                loadAsset(assets, "index.html", "text/html; charset=utf-8");
                loadAsset(assets, "style.css", "text/css");
                loadAsset(assets, "app.mjs", "text/javascript");
                loadAsset(assets, "display.mjs", "text/javascript");
                loadAsset(assets, "sync.mjs", "text/javascript");
                loadAsset(assets, "vendor/NoSleep.min.js", "text/javascript");
                loadAsset(assets, "icon.svg", "image/svg+xml");
                loadAsset(assets, "manifest.webmanifest", "application/manifest+json");
                loadAsset(assets, "sw.js", "text/javascript");
                candidate = new LocalHost(movie, assets, SystemClock::elapsedRealtime);
                int port = candidate.start("0.0.0.0");
                StringBuilder addresses = new StringBuilder();
                for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!network.isUp()) continue;
                    for (InetAddress ip : Collections.list(network.getInetAddresses())) {
                        if (LocalHost.isLan(ip) && !ip.isLoopbackAddress()) {
                            if (addresses.length() > 0) addresses.append(" · ");
                            addresses.append("http://").append(ip.getHostAddress()).append(':').append(port);
                        }
                    }
                }
                String message = addresses.length() == 0
                        ? "No local address found. Connect Wi-Fi or turn on the hotspot before hosting."
                        : "On other screens, open " + addresses + " and enter the room code.";
                LocalHost started = candidate;
                runOnUiThread(() -> {
                    if (generation != hostGeneration || isDestroyed() || isFinishing()) {
                        started.close();
                        return;
                    }
                    localHost = started;
                    hostAddresses = message;
                    hostButton.setText("Stop hosting");
                    hostButton.setEnabled(true);
                    status.setText(message);
                    connectedOrigin = "http://127.0.0.1:" + port;
                    player.loadUrl(connectedOrigin);
                });
            } catch (Exception failure) {
                if (candidate != null) candidate.close();
                runOnUiThread(() -> {
                    if (generation != hostGeneration || isDestroyed()) return;
                    hostButton.setEnabled(true);
                    connect.setEnabled(true);
                    status.setText("Could not host this movie. Check the network and choose a video saved on this device.");
                });
            }
        });
    }

    private void loadAsset(Map<String, LocalHost.Asset> assets, String path, String mime)
            throws java.io.IOException {
        try (InputStream input = getAssets().open(path)) {
            java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
            assets.put("/" + path, new LocalHost.Asset(mime, bytes.toByteArray()));
        }
    }

    private void stopHosting() {
        hostGeneration++;
        if (localHost != null) localHost.close();
        localHost = null;
        connectedOrigin = null;
        hostButton.setText("Host local movie");
        connect.setEnabled(true);
        player.loadUrl("about:blank");
        status.setText("Hosting stopped.");
    }

    private static String originOf(String input) {
        try {
            URI uri = new URI(input);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null || uri.getUserInfo() != null) return null;
            if (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https")) return null;
            int port = uri.getPort();
            if (port < -1 || port > 65535 || port == 0) return null;
            return scheme.toLowerCase(Locale.ROOT) + "://" + host.toLowerCase(Locale.ROOT) +
                (port == -1 ? "" : ":" + port);
        } catch (Exception error) {
            return null;
        }
    }

    private static boolean isAllowedLanOrigin(String origin) {
        try {
            URI uri = new URI(origin);
            String host = uri.getHost().toLowerCase(Locale.ROOT);
            if (host.endsWith(".local") || host.endsWith(".lan")) return true;
            String[] groups = host.split("\\.");
            if (groups.length != 4) return false;
            int[] octets = new int[4];
            for (int i = 0; i < 4; i++) {
                octets[i] = Integer.parseInt(groups[i]);
                if (octets[i] < 0 || octets[i] > 255) return false;
            }
            return octets[0] == 10 ||
                (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31) ||
                (octets[0] == 192 && octets[1] == 168);
        } catch (Exception error) {
            return false;
        }
    }

    private void applyScreenAwake() {
        if (stayAwake == null) return;
        if (stayAwake.isChecked()) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
    }

    private void exitFullscreen() {
        if (fullscreenView == null) return;
        root.removeView(fullscreenView);
        fullscreenView = null;
        content.setVisibility(View.VISIBLE);
        getWindow().getDecorView().setSystemUiVisibility(0);
        if (fullscreenCallback != null) fullscreenCallback.onCustomViewHidden();
        fullscreenCallback = null;
    }

    @Override
    public void onBackPressed() {
        if (fullscreenView != null) {
            exitFullscreen();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == HOST_PICKER_REQUEST && resultCode == RESULT_OK && data != null
                && data.getData() != null) {
            startHosting(data.getData());
        }
        if (requestCode == FILE_PICKER_REQUEST && pendingFiles != null) {
            pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            pendingFiles = null;
        }
    }

    @Override
    protected void onDestroy() {
        hostGeneration++;
        if (localHost != null) localHost.close();
        hostWorker.shutdownNow();
        if (pendingFiles != null) {
            pendingFiles.onReceiveValue(null);
            pendingFiles = null;
        }
        exitFullscreen();
        player.destroy();
        super.onDestroy();
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }
}
