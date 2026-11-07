package com.backseatmovies.player;

import java.net.URI;
import java.util.Locale;

/** Validation shared by the native address field and the camera QR scanner. */
final class InvitePolicy {
    private InvitePolicy() {}

    static String originOf(String input) {
        if (input == null) return null;
        try {
            URI uri = new URI(input);
            String scheme = uri.getScheme();
            String host = uri.getHost();
            if (scheme == null || host == null || uri.getUserInfo() != null) return null;
            if (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https")) return null;
            int port = uri.getPort();
            if (port < -1 || port > 65535 || port == 0) return null;
            return scheme.toLowerCase(Locale.ROOT) + "://" +
                    host.toLowerCase(Locale.ROOT) + (port == -1 ? "" : ":" + port);
        } catch (Exception error) {
            return null;
        }
    }

    static boolean isAllowedLanOrigin(String origin) {
        try {
            URI uri = new URI(origin);
            String host = uri.getHost();
            if (host == null) return false;
            host = host.toLowerCase(Locale.ROOT);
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

    static boolean isRoomInvite(String input) {
        if (input == null || !input.matches("https?://[^?#]+/\\?join=[0-9]{6}")) return false;
        String origin = originOf(input);
        return origin != null && isAllowedLanOrigin(origin);
    }
}
