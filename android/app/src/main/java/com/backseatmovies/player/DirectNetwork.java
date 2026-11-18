package com.backseatmovies.player;

import android.content.Context;
import android.net.wifi.p2p.WifiP2pGroup;
import android.net.wifi.p2p.WifiP2pManager;
import android.os.Handler;
import android.os.Looper;

import java.util.function.Consumer;

final class DirectNetwork implements AutoCloseable {
    private final WifiP2pManager manager;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private WifiP2pManager.Channel channel;
    private WifiP2pGroup group;
    private int generation;
    private boolean starting;
    private boolean ownsGroup;

    DirectNetwork(Context context) {
        manager = context.getApplicationContext().getSystemService(WifiP2pManager.class);
    }

    boolean active() { return group != null; }
    boolean pending() { return starting; }
    WifiInvitation invitation() {
        return group == null ? null : new WifiInvitation(group.getNetworkName(), group.getPassphrase());
    }
    String networkInterface() { return group == null ? null : group.getInterface(); }

    void start(Context context, Consumer<String> result) {
        if (active() || pending()) return;
        if (manager == null) {
            result.accept("This device does not support Wi-Fi Direct.");
            return;
        }
        int request = ++generation;
        try {
            channel = manager.initialize(context.getApplicationContext(), handler.getLooper(), () -> {
                if (request != generation) return;
                channel = null;
                starting = false;
                group = null;
                ownsGroup = false;
                result.accept("Wi-Fi Direct disconnected.");
            });
            if (channel == null) throw new IllegalStateException();
            starting = true;
            WifiP2pManager.Channel requestChannel = channel;
            manager.createGroup(channel, new WifiP2pManager.ActionListener() {
                @Override public void onSuccess() {
                    if (request != generation) {
                        removeGroup(requestChannel);
                        return;
                    }
                    ownsGroup = true;
                    readGroup(request, 20, result);
                }

                @Override public void onFailure(int reason) {
                    if (request != generation) {
                        closeChannel(requestChannel);
                        return;
                    }
                    starting = false;
                    close();
                    result.accept("Could not start Wi-Fi Direct. Turn Wi-Fi on and turn off other hotspots.");
                }
            });
        } catch (RuntimeException error) {
            starting = false;
            close();
            result.accept("Wi-Fi Direct is unavailable. Check Wi-Fi and app permissions.");
        }
    }

    private void readGroup(int request, int attempts, Consumer<String> result) {
        try {
            manager.requestGroupInfo(channel, info -> {
                if (request != generation) return;
                if (info != null && info.isGroupOwner() && info.getPassphrase() != null) {
                    group = info;
                    starting = false;
                    result.accept("Wi-Fi Direct is ready.");
                } else if (attempts > 0) {
                    handler.postDelayed(() -> {
                        if (request == generation) readGroup(request, attempts - 1, result);
                    }, 300);
                } else fail(result);
            });
        } catch (RuntimeException error) {
            fail(result);
        }
    }

    private void fail(Consumer<String> result) {
        close();
        result.accept("Could not get the Wi-Fi Direct network. Check Wi-Fi and try again.");
    }

    @Override public void close() {
        generation++;
        group = null;
        WifiP2pManager.Channel old = channel;
        channel = null;
        boolean remove = ownsGroup;
        boolean waiting = starting && !ownsGroup;
        ownsGroup = false;
        starting = false;
        if (old == null || waiting) return;
        if (remove) removeGroup(old);
        else closeChannel(old);
    }

    private void removeGroup(WifiP2pManager.Channel old) {
        try {
            manager.removeGroup(old, new WifiP2pManager.ActionListener() {
                @Override public void onSuccess() { closeChannel(old); }
                @Override public void onFailure(int reason) { closeChannel(old); }
            });
        } catch (RuntimeException ignored) {
            closeChannel(old);
        }
    }

    private static void closeChannel(WifiP2pManager.Channel channel) {
        if (android.os.Build.VERSION.SDK_INT >= 27) channel.close();
    }
}
