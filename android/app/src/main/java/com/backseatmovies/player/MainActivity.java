package com.backseatmovies.player;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Build;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.widget.ScrollView;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.qrcode.QRCodeWriter;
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
import java.io.File;
import java.io.IOException;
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
    private static final int HOTSPOT_PERMISSION = 103;
    private static final int DIRECT_PERMISSION = 104;
    private static final String TIMING_KEY = "screen-timing-ms";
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
    private LanDiscovery discovery;
    private DirectNetwork direct;
    private Button directButton;
    private Button directDetails;
    private Button findHosts;
    private Button hostButton;
    private Button plexButton;
    private PlexPicker plexPicker;
    private AlertDialog helpDialog;
    private File hostedDownload;
    private Button connect;
    private String hostAddresses;
    private int hostGeneration;
    private View setupPanel;
    private Button setupToggle;
    private Button inviteButton;
    private Button hotspotButton;
    private Button hotspotDetails;
    private OfflineHotspot hotspot;
    private WebMessagePort timingPort;
    private int hostingPort;
    private boolean setupVisible = true;
    private boolean pageFailed;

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

        hotspot = new OfflineHotspot(this);
        direct = new DirectNetwork(this);
        setupToggle = new Button(this);
        setupToggle.setText("Hide connections");
        LinearLayout shortcuts = new LinearLayout(this);
        shortcuts.setOrientation(LinearLayout.HORIZONTAL);
        content.addView(shortcuts);
        shortcuts.addView(setupToggle, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.4f));
        setupToggle.setOnClickListener(v -> setSetupVisible(!setupVisible));
        ScrollView setupScroll = new ScrollView(this);
        setupPanel = setupScroll;
        LinearLayout setup = new LinearLayout(this);
        setup.setOrientation(LinearLayout.VERTICAL);
        setupScroll.addView(setup);
        content.addView(setupScroll, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, dp(230)));

        ImageView brandImage = new ImageView(this);
        brandImage.setImageResource(R.drawable.splash_logo);
        brandImage.setAdjustViewBounds(true);
        brandImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
        setup.addView(brandImage, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(64)));

        TextView heading = new TextView(this);
        heading.setText("One Movie. Every Screen. Together.");
        heading.setTextSize(17);
        heading.setTextColor(getColor(R.color.brand_text_primary));
        setup.addView(heading);

        address = new EditText(this);
        address.setSingleLine(true);
        findHosts = new Button(this);
        findHosts.setText("Find hosts");
        setup.addView(findHosts);
        findHosts.setOnClickListener(view -> findNearbyHosts());
        address.setHint("Host IP:port or room link");
        address.setTextColor(getColor(R.color.brand_text_primary));
        address.setHintTextColor(getColor(R.color.brand_text_secondary));
        address.setText(getPreferences(MODE_PRIVATE).getString(URL_KEY, ""));
        setup.addView(address, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        connect = new Button(this);
        connect.setText("Join another host");
        connect.setTextColor(getColor(R.color.brand_navy));
        connect.setBackgroundTintList(ColorStateList.valueOf(getColor(R.color.brand_accent)));
        setup.addView(connect);
        connect.setOnClickListener(v -> connectToServer(address.getText().toString().trim()));

        hostButton = new Button(this);
        hostButton.setText("Host local movie");
        setup.addView(hostButton, setup.indexOfChild(findHosts));
        hostButton.setOnClickListener(view -> {
            if (localHost == null) pickMovie();
            else stopHosting();
        });

        plexButton = new Button(this);
        plexButton.setText("Plex");
        shortcuts.addView(plexButton, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        File downloads = new File(getFilesDir(), "plex-downloads");
        plexPicker = new PlexPicker(this, downloads, file -> startHosting(() -> new DownloadedMovie(file), file),
                file -> {
                    String message = file.equals(hostedDownload) ? "Stop hosting before removing this movie."
                            : file.delete() ? "Download removed." : "Could not remove this download.";
                    Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
                }, source -> startHosting(() -> source, null));
        plexButton.setOnClickListener(view -> plexPicker.show());

        Button help = new Button(this);
        help.setText("Help");
        shortcuts.addView(help, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        help.setOnClickListener(view -> {
            android.widget.PopupMenu menu = new android.widget.PopupMenu(this, view);
            menu.getMenu().add("Backseat Movies Help").setOnMenuItemClickListener(item -> {
                showHelp("");
                return true;
            });
            android.view.SubMenu about = menu.getMenu().addSubMenu("About");
            about.add("Legal & Trademarks").setOnMenuItemClickListener(item -> {
                showHelp("legal");
                return true;
            });
            menu.show();
        });

        stayAwake = new CheckBox(this);
        stayAwake.setText("Keep screen awake while Backseat Movies is open");
        stayAwake.setTextColor(getColor(R.color.brand_text_primary));
        stayAwake.setChecked(getPreferences(MODE_PRIVATE).getBoolean(AWAKE_KEY, true));
        stayAwake.setOnCheckedChangeListener((button, checked) -> {
            getPreferences(MODE_PRIVATE).edit().putBoolean(AWAKE_KEY, checked).apply();
            applyScreenAwake();
        });
        setup.addView(stayAwake);

        status = new TextView(this);
        status.setText("Host a movie on this device or enter the address of another host.");
        status.setTextColor(getColor(R.color.brand_text_secondary));
        setup.addView(status);

        inviteButton = new Button(this);
        inviteButton.setText("Invite screens");
        inviteButton.setVisibility(View.GONE);
        content.addView(inviteButton, 1, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        inviteButton.setOnClickListener(v -> showInvite());

        hotspotButton = new Button(this);
        hotspotButton.setText("Start offline Wi-Fi");
        setup.addView(hotspotButton);
        hotspotButton.setOnClickListener(v -> toggleHotspot());

        hotspotDetails = new Button(this);
        hotspotDetails.setText("Show offline Wi-Fi password");
        hotspotDetails.setVisibility(View.GONE);
        setup.addView(hotspotDetails);
        hotspotDetails.setOnClickListener(v -> showHotspotDetails());

        directButton = new Button(this);
        directButton.setText("Start Wi-Fi Direct");
        setup.addView(directButton);
        directButton.setOnClickListener(view -> toggleDirect());
        directDetails = new Button(this);
        directDetails.setText("Show Wi-Fi Direct network");
        directDetails.setVisibility(View.GONE);
        setup.addView(directDetails);
        directDetails.setOnClickListener(view -> showDirectDetails());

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
                if (request.isForMainFrame() && localHost != null && connectedOrigin != null
                        && connectedOrigin.equals(requestedOrigin) && "/change-movie".equals(request.getUrl().getPath())) {
                    pickMovie();
                    return true;
                }
                if (request.isForMainFrame() && localHost != null && connectedOrigin != null
                        && connectedOrigin.equals(requestedOrigin) && "/stop-hosting".equals(request.getUrl().getPath())) {
                    stopHosting();
                    return true;
                }
                if (request.isForMainFrame() && connectedOrigin != null && connectedOrigin.equals(requestedOrigin)
                        && "/help.html".equals(request.getUrl().getPath())) {
                    showHelp("legal".equals(request.getUrl().getFragment()) ? "legal" : "");
                    return true;
                }
                // Do not navigate to untrusted web pages inside the app.
                return connectedOrigin == null || !connectedOrigin.equals(requestedOrigin);
            }
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                pageFailed = false;
            }
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                                        android.webkit.WebResourceError error) {
                if (request.isForMainFrame()) {
                    pageFailed = true;
                    setSetupVisible(true);
                    status.setText("Unable to reach the companion. Check address, Wi-Fi and firewall.");
                }
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                if (pageFailed || connectedOrigin == null || !connectedOrigin.equals(originOf(url))) return;
                connectTimingPreferences(view);
                status.setText(localHost != null ? hostAddresses : "Host address: " + connectedOrigin);
                setSetupVisible(false);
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
        updateSetupForOrientation(getResources().getConfiguration());

        // Restore the address, not a video session: the browser must reselect its
        // local file after process death or reload, as in the existing web player.
        if (savedInstanceState == null && address.length() > 0) {
            connectToServer(address.getText().toString().trim());
        }
    }

    private void findNearbyHosts() {
        if (!connect.isEnabled()) return;
        findHosts.setEnabled(false);
        AlertDialog searching = new AlertDialog.Builder(this).setMessage("Finding hosts on your Wi-Fi…")
                .setNegativeButton("Cancel", null).show();
        hostWorker.execute(() -> {
            java.util.List<String> results;
            try { results = LanDiscovery.findHosts(); }
            catch (IOException error) { results = Collections.emptyList(); }
            java.util.List<String> hosts = results;
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                findHosts.setEnabled(true);
                if (!searching.isShowing()) return;
                searching.dismiss();
                AlertDialog.Builder picker = new AlertDialog.Builder(this).setTitle("Nearby hosts")
                        .setNegativeButton("Enter address", (window, choice) -> address.requestFocus());
                if (hosts.isEmpty()) picker.setMessage("No hosts found. Enter the host’s IP address and port.");
                else picker.setItems(hosts.toArray(new String[0]), (window, choice) -> {
                    address.setText(hosts.get(choice));
                    connectToServer(hosts.get(choice));
                });
                picker.show();
            });
        });
    }

    private void connectToServer(String url) {
        if (!url.contains("://")) url = "http://" + url;
        String origin = originOf(url);
        if (origin == null || !isAllowedLanOrigin(origin)) {
            status.setText("Enter a trusted local companion address, e.g. http://192.168.1.50:8787");
            return;
        }
        connectedOrigin = origin;
        getPreferences(MODE_PRIVATE).edit().putString(URL_KEY, origin).apply();
        status.setText("Connecting to " + origin + "…");
        String room = roomCodeFromInvite(url);
        player.loadUrl(room == null ? origin : origin + "/?room=" + room);
    }

    private interface OpenMovie {
        MovieSource open() throws IOException;
    }

    private void pickMovie() {
        if (!hostButton.isEnabled() || hotspot.pending() || direct.pending()) {
            status.setText("Wait for the network or movie to finish loading.");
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
    }

    private void startHosting(OpenMovie source, File download) {
        int generation = ++hostGeneration;
        LocalHost existing = localHost;
        hostButton.setEnabled(false);
        plexButton.setEnabled(false);
        connect.setEnabled(false);
        status.setText("Opening the selected movie…");
        hostWorker.execute(() -> {
            LocalHost candidate = null;
            try {
                MovieSource movie = source.open();
                if (existing != null) {
                    existing.replaceMovie(movie).get();
                    runOnUiThread(() -> {
                        if (generation != hostGeneration || isDestroyed()) return;
                        hostedDownload = download;
                        hostButton.setEnabled(true);
                        plexButton.setEnabled(true);
                        status.setText(hostAddresses);
                    });
                    return;
                }
                Map<String, LocalHost.Asset> assets = new LinkedHashMap<>();
                loadAsset(assets, "index.html", "text/html; charset=utf-8");
                loadAsset(assets, "help.html", "text/html; charset=utf-8");
                loadAsset(assets, "help.css", "text/css");
                loadAsset(assets, "style.css", "text/css");
                loadAsset(assets, "app.mjs", "text/javascript");
                loadAsset(assets, "display.mjs", "text/javascript");
                loadAsset(assets, "sync.mjs", "text/javascript");
                loadAsset(assets, "vendor/NoSleep.min.js", "text/javascript");
                loadAsset(assets, "vendor/qrcode.mjs", "text/javascript");
                loadAsset(assets, "vendor/hls.light.min.js", "text/javascript");
                loadAsset(assets, "icon.svg", "image/svg+xml");
                loadAsset(assets, "icon-192.png", "image/png");
                loadAsset(assets, "icon-512.png", "image/png");
                loadAsset(assets, "brand.png", "image/png");
                loadAsset(assets, "manifest.webmanifest", "application/manifest+json");
                loadAsset(assets, "sw.js", "text/javascript");
                candidate = new LocalHost(movie, assets, SystemClock::elapsedRealtime);
                int port = candidate.start("0.0.0.0");
                LocalHost started = candidate;
                runOnUiThread(() -> {
                    if (generation != hostGeneration || isDestroyed() || isFinishing()) {
                        started.close();
                        return;
                    }
                    if (discovery != null) discovery.close();
                    if (localHost != null) localHost.close();
                    localHost = started;
                    hostedDownload = download;
                    plexButton.setEnabled(true);
                    hostingPort = port;
                    try { discovery = new LanDiscovery(() -> started.inviteCode() == null ? 0 : port); }
                    catch (IOException unavailable) { discovery = null; }
                    java.util.List<String> addresses = hostUrls();
                    hostAddresses = addresses.isEmpty()
                            ? "No local address found. Connect Wi-Fi or turn on the hotspot before hosting."
                            : "Host address: " + String.join(" · ", addresses);
                    inviteButton.setVisibility(View.VISIBLE);
                    hostButton.setText("Stop hosting");
                    hostButton.setEnabled(true);
                    status.setText(hostAddresses);
                    connectedOrigin = "http://127.0.0.1:" + port;
                    player.loadUrl(connectedOrigin + "/#launch=android");
                });
            } catch (Exception failure) {
                if (candidate != null) candidate.close();
                runOnUiThread(() -> {
                    if (generation != hostGeneration || isDestroyed()) return;
                    hostButton.setEnabled(true);
                    plexButton.setEnabled(true);
                    connect.setEnabled(localHost == null);
                    if (existing != null) {
                        new AlertDialog.Builder(this).setMessage("Could not change the room movie. Check the source and update older viewers.")
                                .setPositiveButton("OK", null).show();
                    } else {
                        status.setText("Could not host this movie. Check the network and choose a video saved on this device.");
                    }
                });
            }
        });
    }

    private void showHelp(String topic) {
        if (helpDialog != null) return;
        WebView guide = new WebView(this);
        guide.setBackgroundColor(getColor(R.color.brand_navy));
        guide.getSettings().setBlockNetworkLoads(true);
        guide.getSettings().setAllowContentAccess(false);
        guide.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !"file:///android_asset/help.html".equals(
                        request.getUrl().buildUpon().fragment(null).build().toString());
            }
        });
        guide.loadUrl("file:///android_asset/help.html" + (topic.isEmpty() ? "" : "#" + topic));
        helpDialog = new AlertDialog.Builder(this)
                .setView(guide)
                .setPositiveButton("Close", null)
                .create();
        helpDialog.setOnDismissListener(dialog -> {
            helpDialog = null;
            if (guide.getParent() instanceof ViewGroup parent) parent.removeView(guide);
            guide.destroy();
        });
        helpDialog.show();
    }

    private void loadAsset(Map<String, LocalHost.Asset> assets, String path, String mime)
            throws java.io.IOException {
        try (InputStream input = getAssets().open(path)) {
            java.io.ByteArrayOutputStream bytes = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
            byte[] content = bytes.toByteArray();
            if ("index.html".equals(path)) {
                var utf8 = java.nio.charset.StandardCharsets.UTF_8;
                content = new String(content, utf8).replace("<body>", "<body data-room-host=\"native\">").getBytes(utf8);
            }
            assets.put("/" + path, new LocalHost.Asset(mime, content));
        }
    }

    private void stopHosting() {
        hostGeneration++;
        if (discovery != null) discovery.close();
        discovery = null;
        if (localHost != null) localHost.close();
        if (timingPort != null) {
            timingPort.close();
            timingPort = null;
        }
        localHost = null;
        hostedDownload = null;
        inviteButton.setVisibility(View.GONE);
        connectedOrigin = null;
        hostButton.setText("Host local movie");
        hostButton.setEnabled(true);
        plexButton.setEnabled(true);
        connect.setEnabled(true);
        player.loadUrl("about:blank");
        setSetupVisible(true);
        status.setText("Hosting stopped.");
    }

    private void setSetupVisible(boolean visible) {
        setupVisible = visible;
        setupPanel.setVisibility(visible ? View.VISIBLE : View.GONE);
        setupToggle.setText(visible ? "Hide connections" : "Connections");
    }

    private void updateSetupForOrientation(Configuration configuration) {
        boolean landscape = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE;
        setupPanel.getLayoutParams().height = dp(landscape ? 126 : 230);
        setSetupVisible(connectedOrigin == null);
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        super.onConfigurationChanged(configuration);
        updateSetupForOrientation(configuration);
    }

    private void connectTimingPreferences(WebView view) {
        if (timingPort != null) timingPort.close();
        WebMessagePort[] ports = view.createWebMessageChannel();
        timingPort = ports[0];
        timingPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort port, WebMessage message) {
                if (port != timingPort) return;
                try {
                    int delay = Integer.parseInt(message.getData());
                    if (delay >= -500 && delay <= 500 && delay % 5 == 0) {
                        getPreferences(MODE_PRIVATE).edit().putInt(TIMING_KEY, delay).apply();
                    }
                } catch (NumberFormatException ignored) { }
            }
        });
        view.postWebMessage(new WebMessage("backseat-timing", new WebMessagePort[]{ports[1]}),
                Uri.parse(connectedOrigin));
        if (getPreferences(MODE_PRIVATE).contains(TIMING_KEY)) {
            timingPort.postMessage(new WebMessage(Integer.toString(
                    getPreferences(MODE_PRIVATE).getInt(TIMING_KEY, 0))));
        }
    }

    private static String roomCodeFromInvite(String address) {
        try {
            URI uri = new URI(address);
            String query = uri.getRawQuery();
            if (query != null && query.matches("room=[0-9]{6}")) return query.substring(5);
        } catch (Exception ignored) { }
        return null;
    }

    private java.util.List<String> hostUrls() {
        java.util.List<String> addresses = new java.util.ArrayList<>();
        try {
            for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!network.isUp() || (direct.active() && !network.getName().equals(direct.networkInterface()))) continue;
                for (InetAddress ip : Collections.list(network.getInetAddresses())) {
                    if (LocalHost.isLan(ip) && !ip.isLoopbackAddress()) {
                        addresses.add("http://" + ip.getHostAddress() + ":" + hostingPort);
                    }
                }
            }
        } catch (java.net.SocketException ignored) { }
        return addresses;
    }

    private void showInvite() {
        String code = localHost == null ? null : localHost.inviteCode();
        if (code == null) {
            new AlertDialog.Builder(this).setMessage("Wait for the movie room to open, then tap Invite screens again.")
                    .setPositiveButton("OK", null).show();
            return;
        }
        java.util.List<String> urls = hostUrls();
        if (urls.isEmpty()) {
            new AlertDialog.Builder(this).setMessage("Connect this device to Wi-Fi or turn on a hotspot, then try again.")
                    .setPositiveButton("OK", null).show();
        } else if (urls.size() == 1) {
            showQr(urls.get(0) + "/?room=" + code);
        } else {
            new AlertDialog.Builder(this).setTitle("Choose the address your screens can reach")
                    .setItems(urls.toArray(new String[0]), (dialog, choice) ->
                            showQr(urls.get(choice) + "/?room=" + code)).show();
        }
    }

    private void showQr(String invite) {
        AlertDialog.Builder dialog = new AlertDialog.Builder(this).setTitle("Scan to join the movie")
                .setMessage(invite + "\n\nRoom code: " + invite.substring(invite.lastIndexOf('=') + 1))
                .setNeutralButton("Copy link", (window, which) -> {
                    ClipboardManager clipboard = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (clipboard != null) clipboard.setPrimaryClip(ClipData.newPlainText("Backseat Movies", invite));
                }).setPositiveButton("Done", null);
        ImageView image = qrImage(invite, "Room QR code");
        if (image != null) dialog.setView(image);
        WifiInvitation network = direct.active() ? direct.invitation() : hotspot.invitation();
        if (network != null) dialog.setNegativeButton("Wi-Fi QR", (window, choice) ->
                showNetworkInvite(network, () -> showQr(invite)));
        dialog.show();
    }

    private ImageView qrImage(String value, String description) {
        try {
            var matrix = new QRCodeWriter().encode(value, BarcodeFormat.QR_CODE, 320, 320,
                    Collections.singletonMap(com.google.zxing.EncodeHintType.CHARACTER_SET, "UTF-8"));
            int[] pixels = new int[320 * 320];
            for (int y = 0; y < 320; y++)
                for (int x = 0; x < 320; x++)
                    pixels[y * 320 + x] = matrix.get(x, y) ? Color.BLACK : Color.WHITE;
            ImageView image = new ImageView(this);
            image.setImageBitmap(Bitmap.createBitmap(pixels, 320, 320, Bitmap.Config.ARGB_8888));
            image.setAdjustViewBounds(true);
            image.setMaxHeight(dp(225));
            image.setContentDescription(description);
            return image;
        } catch (com.google.zxing.WriterException failure) {
            return null;
        }
    }

    private void showNetworkInvite(WifiInvitation network, Runnable next) {
        if (network == null) return;
        AlertDialog.Builder dialog = new AlertDialog.Builder(this).setTitle("Join the Wi-Fi network")
                .setMessage("Scan to join, or enter these details in Wi-Fi settings.\n\n" + network.details());
        String payload = network.qr();
        if (payload != null) {
            ImageView image = qrImage(payload, "Wi-Fi network QR code");
            if (image != null) dialog.setView(image);
        }
        if (next == null) dialog.setPositiveButton("Done", null);
        else dialog.setPositiveButton("Show room QR", (window, choice) -> next.run());
        dialog.show();
    }

    private String hotspotPermission() {
        return Build.VERSION.SDK_INT >= 33 ? Manifest.permission.NEARBY_WIFI_DEVICES
                : Manifest.permission.ACCESS_FINE_LOCATION;
    }

    private void toggleHotspot() {
        if (localHost != null || !hostButton.isEnabled()) {
            status.setText("Stop hosting before changing the network.");
            return;
        }
        if (direct.active() || direct.pending()) {
            status.setText("Stop Wi-Fi Direct first.");
            return;
        }
        if (hotspot.active()) {
            hotspot.close();
            refreshHotspot("Offline Wi-Fi stopped.");
        } else if (checkSelfPermission(hotspotPermission()) != PackageManager.PERMISSION_GRANTED) {
            String[] permissions = Build.VERSION.SDK_INT >= 33
                    ? new String[]{hotspotPermission()}
                    : new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
            requestPermissions(permissions, HOTSPOT_PERMISSION);
        } else {
            startHotspot();
        }
    }

    private void toggleDirect() {
        if (localHost != null || !hostButton.isEnabled() || hotspot.active() || hotspot.pending()) {
            status.setText("Stop hosting and turn off offline Wi-Fi before changing networks.");
            return;
        }
        if (direct.active()) {
            direct.close();
            updateDirect("Wi-Fi Direct stopped.");
        } else if (checkSelfPermission(hotspotPermission()) != PackageManager.PERMISSION_GRANTED) {
            String[] permissions = Build.VERSION.SDK_INT >= 33 ? new String[]{hotspotPermission()}
                    : new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
            requestPermissions(permissions, DIRECT_PERMISSION);
        } else startDirect();
    }

    private void startDirect() {
        directButton.setEnabled(false);
        status.setText("Starting Wi-Fi Direct…");
        direct.start(this, message -> {
            if (!isDestroyed()) updateDirect(message);
        });
    }

    private void updateDirect(String message) {
        status.setText(message);
        directButton.setEnabled(true);
        directButton.setText(direct.active() ? "Stop Wi-Fi Direct" : "Start Wi-Fi Direct");
        directDetails.setVisibility(direct.active() ? View.VISIBLE : View.GONE);
        if (direct.active()) showDirectDetails();
    }

    private void showDirectDetails() {
        showNetworkInvite(direct.invitation(), null);
    }

    private void startHotspot() {
        hotspotButton.setEnabled(false);
        status.setText("Starting offline Wi-Fi…");
        hotspot.start(message -> {
            if (!isDestroyed()) refreshHotspot(message);
        });
    }

    private void refreshHotspot(String message) {
        status.setText(message);
        hotspotButton.setEnabled(true);
        hotspotButton.setText(hotspot.active() ? "Stop offline Wi-Fi" : "Start offline Wi-Fi");
        hotspotDetails.setVisibility(hotspot.active() ? View.VISIBLE : View.GONE);
        if (hotspot.active()) showHotspotDetails();
    }

    private void showHotspotDetails() {
        showNetworkInvite(hotspot.invitation(), null);
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode == DIRECT_PERMISSION) {
            if (checkSelfPermission(hotspotPermission()) == PackageManager.PERMISSION_GRANTED) startDirect();
            else status.setText("Wi-Fi Direct needs nearby Wi-Fi permission.");
            return;
        }
        if (requestCode != HOTSPOT_PERMISSION) return;
        if (checkSelfPermission(hotspotPermission()) == PackageManager.PERMISSION_GRANTED) startHotspot();
        else status.setText("Offline Wi-Fi needs permission. You can still use an existing network.");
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
                (octets[0] == 192 && octets[1] == 168) || (octets[0] == 169 && octets[1] == 254);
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
            Uri uri = data.getData();
            startHosting(() -> new LocalMovie(getContentResolver(), uri), null);
        }
        if (requestCode == FILE_PICKER_REQUEST && pendingFiles != null) {
            pendingFiles.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
            pendingFiles = null;
        }
    }

    @Override
    protected void onDestroy() {
        if (helpDialog != null) helpDialog.dismiss();
        if (plexPicker != null) plexPicker.close();
        hostGeneration++;
        if (discovery != null) discovery.close();
        discovery = null;
        if (localHost != null) localHost.close();
        if (timingPort != null) timingPort.close();
        hotspot.close();
        direct.close();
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
