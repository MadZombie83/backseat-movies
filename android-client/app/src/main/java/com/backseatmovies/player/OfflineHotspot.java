package com.backseatmovies.player;

import android.content.Context;
import android.net.wifi.WifiConfiguration;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import java.util.function.Consumer;

/** Owns the reservation for the app's local-only Wi-Fi network. */
final class OfflineHotspot implements AutoCloseable {
    private final WifiManager wifi;
    private WifiManager.LocalOnlyHotspotReservation reservation;
    private int request;
    private boolean pending;

    OfflineHotspot(Context context) {
        wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
    }

    boolean active() { return reservation != null; }
    boolean pending() { return pending; }

    void start(Consumer<String> changed) {
        if (active() || pending) return;
        if (wifi == null) {
            changed.accept("This device does not provide a local hotspot.");
            return;
        }
        int generation = ++request;
        pending = true;
        try {
            wifi.startLocalOnlyHotspot(new WifiManager.LocalOnlyHotspotCallback() {
                @Override public void onStarted(WifiManager.LocalOnlyHotspotReservation started) {
                    if (generation != request) {
                        started.close();
                        return;
                    }
                    pending = false;
                    reservation = started;
                    changed.accept("Offline Wi-Fi is on.");
                }

                @Override public void onStopped() {
                    if (generation != request) return;
                    pending = false;
                    reservation = null;
                    changed.accept("Offline Wi-Fi stopped. Check the network before continuing.");
                }

                @Override public void onFailed(int reason) {
                    if (generation != request) return;
                    pending = false;
                    changed.accept("Could not start offline Wi-Fi (" + reason
                            + "). Turn off any other hotspot and try again.");
                }
            }, new Handler(Looper.getMainLooper()));
        } catch (RuntimeException failure) {
            pending = false;
            changed.accept("Offline Wi-Fi is unavailable. Check Wi-Fi and app permissions.");
        }
    }

    WifiInvitation invitation() {
        if (reservation == null) return null;
        if (Build.VERSION.SDK_INT >= 30) {
            var config = reservation.getSoftApConfiguration();
            return new WifiInvitation(config.getSsid(), config.getPassphrase());
        }
        WifiConfiguration config = reservation.getWifiConfiguration();
        return config == null ? null : new WifiInvitation(unquote(config.SSID), unquote(config.preSharedKey));
    }

    private static String unquote(String value) {
        return value != null && value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")
                ? value.substring(1, value.length() - 1) : value;
    }

    @Override public void close() {
        request++;
        pending = false;
        if (reservation != null) reservation.close();
        reservation = null;
    }
}
