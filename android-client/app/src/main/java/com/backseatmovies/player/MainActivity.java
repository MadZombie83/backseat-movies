package com.backseatmovies.player;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.pm.PackageManager;
import android.content.ActivityNotFoundException;
import android.content.res.ColorStateList;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.JavascriptInterface;
import org.json.JSONObject;
import android.content.ContentResolver;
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
import android.graphics.Bitmap;
import android.graphics.Color;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;

import java.net.URI;
import java.util.Locale;

/**
 * Standalone Android player shell for the existing Backseat Movies web app.
 *
 * This APK does NOT host a synchronization server. It connects to the
 * user's own companion server on a trusted local Wi-Fi network.
 * The WebView gets no JavaScript-to-native bridge.
 */
public final class MainActivity extends Activity {
    private static final int FILE_PICKER_REQUEST = 101;
    private static final int SHARE_MOVIE_REQUEST = 303;
    private static final String PREFS = "backseat-native";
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
    private OfflineConnections offlineConnections;
    private MobileMovieServer mobileMovieServer;
    private LinearLayout connectionPanel;
    private TextView compactStatus;
    private Button toggleConnections;
    private boolean setupExpanded = true;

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
        // Once connected, collapse the original oversized native settings
        // header. A 46dp strip remains so settings can be reopened on demand.
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(android.view.Gravity.CENTER_VERTICAL);
        compactStatus = new TextView(this);
        compactStatus.setText("Backseat Movies");
        compactStatus.setTextColor(getColor(R.color.brand_text_primary));
        topBar.addView(compactStatus, new LinearLayout.LayoutParams(0, dp(46), 1f));
        toggleConnections = new Button(this);
        toggleConnections.setAllCaps(false);
        toggleConnections.setText("Hide settings");
        toggleConnections.setTextColor(getColor(R.color.brand_navy));
        toggleConnections.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.brand_accent)));
        toggleConnections.setOnClickListener(v -> setSetupExpanded(!setupExpanded));
        topBar.addView(toggleConnections, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, dp(46)));
        content.addView(topBar);
        connectionPanel = new LinearLayout(this);
        connectionPanel.setOrientation(LinearLayout.VERTICAL);
        content.addView(connectionPanel);

        ImageView brandImage = new ImageView(this);
        brandImage.setImageResource(R.drawable.splash_logo);
        brandImage.setAdjustViewBounds(true);
        brandImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
        connectionPanel.addView(brandImage, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(110)));

        TextView heading = new TextView(this);
        heading.setText("One Movie. Every Screen. Together.");
        heading.setTextSize(17);
        heading.setTextColor(getColor(R.color.brand_text_primary));
        connectionPanel.addView(heading);

        address = new EditText(this);
        address.setSingleLine(true);
        address.setHint("http://192.168.1.50:8787");
        address.setTextColor(getColor(R.color.brand_text_primary));
        address.setHintTextColor(getColor(R.color.brand_text_secondary));
        address.setText(getPreferences(MODE_PRIVATE).getString(URL_KEY, ""));
        connectionPanel.addView(address, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        Button connect = new Button(this);
        connect.setText("Connect to companion");
        connect.setTextColor(getColor(R.color.brand_navy));
        connect.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.brand_accent)));
        connectionPanel.addView(connect);
        connect.setOnClickListener(v -> connectToServer(address.getText().toString().trim()));

        stayAwake = new CheckBox(this);
        stayAwake.setText("Keep screen awake while Backseat Movies is open");
        stayAwake.setTextColor(getColor(R.color.brand_text_primary));
        stayAwake.setChecked(getPreferences(MODE_PRIVATE).getBoolean(AWAKE_KEY, true));
        stayAwake.setOnCheckedChangeListener((button, checked) -> {
            getPreferences(MODE_PRIVATE).edit().putBoolean(AWAKE_KEY, checked).apply();
            applyScreenAwake();
        });
        connectionPanel.addView(stayAwake);

        status = new TextView(this);
        status.setText("Start the companion on your laptop, then enter its LAN address.");
        status.setTextColor(getColor(R.color.brand_text_secondary));
        connectionPanel.addView(status);

        offlineConnections = new OfflineConnections(this, status, this::showWifiJoinQr);
        mobileMovieServer = new MobileMovieServer(this);

        Button share = new Button(this);
        share.setText("Share Movie from this device");
        share.setTextColor(getColor(R.color.brand_navy));
        share.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.brand_accent)));
        share.setOnClickListener(v -> openNativeMoviePicker());
        connectionPanel.addView(share);
        Button localWifi = new Button(this);
        localWifi.setText("Offline connection options (experimental)");
        localWifi.setTextColor(getColor(R.color.brand_navy));
        localWifi.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.brand_accent)));
        localWifi.setOnClickListener(v -> new AlertDialog.Builder(this)
                .setTitle("Internet-free local connections")
                .setMessage(offlineConnections.describeCapabilities())
                .setPositiveButton("Create local Wi-Fi", (dialog, which) -> offlineConnections.startHotspot())
                .setNeutralButton("Stop local Wi-Fi", (dialog, which) -> offlineConnections.stopHotspot())
                .setNegativeButton("Close", null)
                .show());
        connectionPanel.addView(localWifi);

        Button scan = new Button(this);
        scan.setText("Scan room QR");
        scan.setAllCaps(false);
        scan.setTextColor(getColor(R.color.brand_navy));
        scan.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.brand_accent)));
        scan.setOnClickListener(v -> new IntentIntegrator(this)
                .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                .setPrompt("Scan the room QR on the parent screen")
                .setBeepEnabled(false)
                .setOrientationLocked(false)
                .initiateScan());
        connectionPanel.addView(scan);

        player = new WebView(this);
        player.setBackgroundColor(getColor(R.color.brand_navy));
        player.getSettings().setJavaScriptEnabled(true);
        player.getSettings().setDomStorageEnabled(true);
        // Playback permission remains controlled by the web player; automatic
        // synchronized starts may occur after Prepare's explicit user tap.
        player.getSettings().setMediaPlaybackRequiresUserGesture(false);
        player.getSettings().setAllowFileAccess(false);
        player.getSettings().setAllowContentAccess(true);
        // Only exposes a user-confirmed ACTION_OPEN_DOCUMENT chooser, never
        // filesystem APIs or an arbitrary command interface to web content.
        player.addJavascriptInterface(new ShareMovieBridge(), "BackseatNative");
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
                    compactStatus.setText("Connection failed");
                    setSetupExpanded(true);
                }
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                status.setText("Connected to " + connectedOrigin + " · Share Movie here or join an existing room.");
                compactStatus.setText("Backseat Movies · Connected");
                setSetupExpanded(false);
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

    private void setSetupExpanded(boolean expanded) {
        setupExpanded = expanded;
        if (connectionPanel != null)
            connectionPanel.setVisibility(expanded ? View.VISIBLE : View.GONE);
        if (toggleConnections != null)
            toggleConnections.setText(expanded ? "Hide settings" : "Connection");
    }

    private static String escapeWifiQr(String value) {
        return value.replace("\\", "\\\\")
                .replace(";", "\\;")
                .replace(":", "\\:")
                .replace(",", "\\,")
                .replace("\"", "\\\"");
    }

    private void showWifiJoinQr(String ssid, String password) {
        try {
            String payload = "WIFI:T:WPA;S:" + escapeWifiQr(ssid) +
                    ";P:" + escapeWifiQr(password) + ";;";
            BitMatrix bits = new QRCodeWriter().encode(payload,
                    BarcodeFormat.QR_CODE, 360, 360);
            Bitmap bitmap = Bitmap.createBitmap(360, 360, Bitmap.Config.ARGB_8888);
            for (int y = 0; y < 360; y++)
                for (int x = 0; x < 360; x++)
                    bitmap.setPixel(x, y, bits.get(x, y) ? Color.BLACK : Color.WHITE);
            ImageView qrImage = new ImageView(this);
            qrImage.setImageBitmap(bitmap);
            qrImage.setAdjustViewBounds(true);
            qrImage.setPadding(dp(16), dp(16), dp(16), dp(16));
            new AlertDialog.Builder(this)
                    .setTitle("Scan to join Backseat Wi-Fi")
                    .setMessage("Scan with the other device's Wi-Fi QR scanner. " +
                        "If it cannot scan, enter the network name and password in Wi-Fi settings.")
                    .setView(qrImage)
                    .setPositiveButton("Done", null)
                    .show();
        } catch (Exception error) {
            status.setText("Wi-Fi QR unavailable: " + error.getMessage());
            setSetupExpanded(true);
        }
    }

    private final class ShareMovieBridge {
        @JavascriptInterface
        public void pickMovie() {
            runOnUiThread(() -> openNativeMoviePicker());
        }
    }

    private void openNativeMoviePicker() {
        // Prevent a forged/untrusted page from triggering even the picker.
        if (connectedOrigin == null || !connectedOrigin.equals(originOf(player.getUrl()))) {
            status.setText("Connect to a trusted companion before offering a movie.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("video/*");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION |
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(intent, SHARE_MOVIE_REQUEST);
        } catch (ActivityNotFoundException error) {
            status.setText("This device does not provide a document picker for videos.");
        }
    }

    private void startSharingDocument(Uri movieUri, Intent data) {
        if (movieUri == null) return;
        try {
            int permitted = data.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION;
            if (permitted != 0) getContentResolver().takePersistableUriPermission(movieUri, permitted);
        } catch (SecurityException ignored) {
            // The active picker grant remains valid for this foreground session.
        }
        status.setText("Preparing locally hosted movie…");
        new Thread(() -> {
            try {
                MobileMovieServer.Movie movie = mobileMovieServer.share(movieUri);
                JSONObject message = new JSONObject();
                message.put("name", movie.name);
                message.put("size", movie.size);
                message.put("url", movie.url);
                runOnUiThread(() -> {
                    status.setText("Sharing " + movie.name + " over local Wi-Fi. Keep this app open. The room parent may need to approve it.");
                    if (connectedOrigin != null && connectedOrigin.equals(originOf(player.getUrl()))) {
                        player.evaluateJavascript("window.backseatReceiveNativeShare && window.backseatReceiveNativeShare(" +
                                message.toString() + ");", null);
                    }
                });
            } catch (Exception error) {
                runOnUiThread(() -> status.setText("Cannot serve movie: " + error.getMessage()));
            }
        }, "backseat-share-prepare").start();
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
        String destination = origin;
        try {
            URI parsed = new URI(url);
            String query = parsed.getRawQuery();
            if (query != null && query.matches("join=[0-9]{6}"))
                destination += "/?" + query;
            else if (query != null) {
                status.setText("This QR does not contain a valid six-digit room invitation.");
                setSetupExpanded(true);
                return;
            }
        } catch (Exception ignored) {}
        player.loadUrl(destination);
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
        IntentResult scanned = IntentIntegrator.parseActivityResult(requestCode, resultCode, data);
        if (scanned != null) {
            if (scanned.getContents() != null) {
                String invite = scanned.getContents();
                String qrOrigin = originOf(invite);
                if (qrOrigin != null && isAllowedLanOrigin(qrOrigin) &&
                        invite.matches("https?://[^?#]+/\\?join=[0-9]{6}")) {
                    address.setText(qrOrigin);
                    connectToServer(invite);
                } else {
                    status.setText("Scan a local Backseat Movies room invitation.");
                    setSetupExpanded(true);
                }
            }
            return;
        }
        if (requestCode == FILE_PICKER_REQUEST && pendingFiles != null) {
            pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            pendingFiles = null;
        } else if (requestCode == SHARE_MOVIE_REQUEST && resultCode == RESULT_OK && data != null) {
            startSharingDocument(data.getData(), data);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (offlineConnections != null)
            offlineConnections.permissionsReturned(requestCode, grantResults);
    }

    @Override
    protected void onDestroy() {
        if (offlineConnections != null) offlineConnections.stopHotspot();
        if (mobileMovieServer != null) mobileMovieServer.close();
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
