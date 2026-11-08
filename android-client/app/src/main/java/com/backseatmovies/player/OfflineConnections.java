package com.backseatmovies.player;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.widget.TextView;
import java.util.function.BiConsumer;

/**
 * Experimental *link only* for infrastructure-free Backseat Movies.
 *
 * Android's local-only hotspot creates a private Wi-Fi network without
 * upstream Internet. This does NOT embed the synchronization or media server:
 * those are separate milestones and must not be misrepresented in the UI.
 *
 * Wi-Fi Direct is probed, not activated, because real Fire OS and Linux peer
 * capability/driver support must be tested before peer grouping is built.
 */
final class OfflineConnections {
    static final int PERMISSION_REQUEST = 202;
    private final Activity activity;
    private final TextView status;
    private final BiConsumer<String,String> showWifiQr;
    private String activeSsid;
    private String activePassword;
    private WifiManager.LocalOnlyHotspotReservation reservation;
    private boolean starting;
    private boolean cancelled;

    OfflineConnections(Activity activity, TextView status, BiConsumer<String,String> showWifiQr) {
        this.activity = activity;
        this.status = status;
        this.showWifiQr = showWifiQr;
    }

    String describeCapabilities() {
        boolean wifiDirectFeature = activity.getPackageManager().hasSystemFeature(
                PackageManager.FEATURE_WIFI_DIRECT);
        Object p2pManager = activity.getSystemService(Context.WIFI_P2P_SERVICE);
        WifiManager wifiManager = (WifiManager) activity.getApplicationContext()
                .getSystemService(Context.WIFI_SERVICE);
        String wifiState;
        try {
            wifiState = wifiManager == null ? "unavailable"
                    : wifiManager.isWifiEnabled() ? "on" : "off";
        } catch (SecurityException error) {
            wifiState = "permission required";
        }
        return "Android API " + Build.VERSION.SDK_INT
                + " | Wi-Fi: " + wifiState
                + "\nWi-Fi Direct feature: " + (wifiDirectFeature && p2pManager != null ? "reported" : "not reported")
                + "\nLocal-only hotspot API: " + (Build.VERSION.SDK_INT >= 26 ? "present, device support unverified" : "unavailable")
                + "\nNo internet is required by either local connection type. "
                + "Actual pairing, media hosting, and Fire tablet support are not yet implemented.";
    }

    private String hotspotPermission() {
        return Build.VERSION.SDK_INT >= 33
                ? Manifest.permission.NEARBY_WIFI_DEVICES
                : Manifest.permission.ACCESS_FINE_LOCATION;
    }

    void startHotspot() {
        if (reservation != null) {
            status.setText("Offline Wi-Fi group is already active. Scan the QR to join.");
            if (activeSsid != null && activePassword != null)
                showWifiQr.accept(activeSsid, activePassword);
            return;
        }
        if (starting) return;
        if (activity.checkSelfPermission(hotspotPermission()) != PackageManager.PERMISSION_GRANTED) {
            status.setText("Android requires nearby-device/location permission to create a local-only hotspot.");
            activity.requestPermissions(new String[]{hotspotPermission()}, PERMISSION_REQUEST);
            return;
        }

        WifiManager manager = (WifiManager) activity.getApplicationContext()
                .getSystemService(Context.WIFI_SERVICE);
        if (manager == null) {
            status.setText("This device does not provide the Android Wi-Fi manager.");
            return;
        }
        starting = true;
        cancelled = false;
        status.setText("Requesting an offline Wi-Fi group. Support depends on this device's radio and Fire OS build…");
        try {
            manager.startLocalOnlyHotspot(new WifiManager.LocalOnlyHotspotCallback() {
                @Override
                public void onStarted(WifiManager.LocalOnlyHotspotReservation newReservation) {
                    starting = false;
                    if (cancelled) {
                        newReservation.close();
                        return;
                    }
                    reservation = newReservation;
                    try {
                        // SoftApConfiguration was introduced in API 30; Fire OS 7
                        // uses the older API 26-29 WifiConfiguration interface.
                        String ssid;
                        String password;
                        if (Build.VERSION.SDK_INT >= 30) {
                            android.net.wifi.SoftApConfiguration config =
                                    newReservation.getSoftApConfiguration();
                            ssid = config.getSsid();
                            password = config.getPassphrase();
                        } else {
                            WifiConfiguration config = newReservation.getWifiConfiguration();
                            ssid = config == null ? null : config.SSID;
                            password = config == null ? null : config.preSharedKey;
                        }
                        if (ssid == null || password == null) {
                            status.setText("Offline Wi-Fi created, but Android did not expose credentials. Check the device Wi-Fi settings.");
                        } else {
                            activeSsid = ssid.replaceAll("^\\\"|\\\"$", "");
                            activePassword = password.replaceAll("^\\\"|\\\"$", "");
                            showWifiQr.accept(activeSsid, activePassword);
                            status.setText("Offline Wi-Fi started (no Internet).\nNetwork: " + ssid
                                    + "\nUse the QR dialog's Show password button for manual Wi-Fi setup."
                                    + "\nOther devices may join this Wi-Fi group. The movie/coordinator server is NOT hosted here yet. Tap Stop when finished.");
                        }
                    } catch (Exception exception) {
                        status.setText("Offline Wi-Fi group is active, but credentials are unavailable: "
                                + exception.getClass().getSimpleName());
                    }
                }

                @Override
                public void onStopped() {
                    starting = false;
                    reservation = null;
                    activeSsid = null;
                    activePassword = null;
                    status.setText("Offline Wi-Fi group stopped.");
                }

                @Override
                public void onFailed(int reason) {
                    starting = false;
                    reservation = null;
                    status.setText("This device could not create a local-only hotspot (Android reason " + reason
                            + "). Try another Android device, or stay on the ordinary LAN.");
                }
            }, new Handler(Looper.getMainLooper()));
        } catch (SecurityException exception) {
            starting = false;
            status.setText("Wi-Fi permission or system location setting is missing. Check Android settings.");
        } catch (RuntimeException exception) {
            starting = false;
            status.setText("Wi-Fi hotspot unavailable on this device: " + exception.getClass().getSimpleName());
        }
    }

    void permissionsReturned(int requestCode, int[] grantResults) {
        if (requestCode != PERMISSION_REQUEST) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            startHotspot();
        } else {
            status.setText("Offline Wi-Fi creation was not authorized. The existing LAN player is unaffected.");
        }
    }

    void stopHotspot() {
        cancelled = true;
        starting = false;
        if (reservation != null) {
            reservation.close();
            reservation = null;
        }
        activeSsid = null;
        activePassword = null;
        status.setText("Offline Wi-Fi group closed (or not active).");
    }
}
