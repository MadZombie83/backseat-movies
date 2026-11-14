package com.backseatmovies.player;

import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

final class PlexAuth {
    private static final String PINS = "https://plex.tv/api/v2/pins";
    private static final String RESOURCES =
            "https://clients.plex.tv/api/v2/resources?includeHttps=1&includeRelay=0&includeIPv6=1";
    private static final String PRODUCT = "Backseat Movies";

    record Pin(long id, Uri page, long expires) {}
    record Server(String title, List<PlexClient> connections) {}
    private record Address(String uri, boolean local) {}

    private final String clientId;

    PlexAuth(String clientId) {
        this.clientId = clientId;
    }

    Pin start() throws Exception {
        JSONObject pin = (JSONObject) request(PINS + "?strong=true", "POST", null);
        long id = pin.optLong("id");
        String code = pin.optString("code");
        if (id < 1 || !code.matches("[a-zA-Z0-9]{4,128}")) {
            throw new IOException("Plex returned an invalid sign-in link.");
        }
        String query = new Uri.Builder().appendQueryParameter("clientID", clientId)
                .appendQueryParameter("code", code)
                .appendQueryParameter("context[device][product]", PRODUCT).build().getEncodedQuery();
        return new Pin(id, Uri.parse("https://app.plex.tv/auth#?" + query),
                android.os.SystemClock.elapsedRealtime() + 1000L * Math.min(300, pin.optInt("expiresIn", 300)));
    }

    String awaitToken(Pin pin, PlexClient.Transfer attempt) throws Exception {
        while (android.os.SystemClock.elapsedRealtime() < pin.expires()) {
            attempt.check();
            Thread.sleep(1000);
            attempt.check();
            JSONObject state = (JSONObject) request(PINS + "/" + pin.id(), "GET", null);
            String token = state.isNull("authToken") ? "" : state.optString("authToken");
            if (!token.isEmpty()) {
                attempt.check();
                return token;
            }
        }
        throw new IOException("The Plex sign-in link expired. Try signing in again.");
    }

    static final class Expired extends IOException {
        Expired() { super("Plex sign-in expired. Sign in again."); }
    }

    List<Server> servers(String token) throws Exception {
        return servers((JSONArray) request(RESOURCES, "GET", token));
    }

    private List<Server> servers(JSONArray resources) {
        List<Server> servers = new ArrayList<>();
        for (int index = 0; index < resources.length(); index++) {
            JSONObject item = resources.optJSONObject(index);
            if (item == null || !java.util.Arrays.asList(item.optString("provides").split(",")).contains("server")
                    || item.isNull("accessToken")) continue;
            JSONArray entries = item.optJSONArray("connections");
            if (entries == null) continue;
            List<Address> addresses = new ArrayList<>();
            for (int i = 0; i < entries.length(); i++) {
                JSONObject entry = entries.optJSONObject(i);
                if (entry != null && !entry.optBoolean("relay")) {
                    addresses.add(new Address(entry.optString("uri"), entry.optBoolean("local")));
                }
            }
            addresses.sort(Comparator.comparing((Address a) -> !a.local())
                    .thenComparing(a -> !a.uri().startsWith("https:")));
            List<PlexClient> connections = new ArrayList<>();
            for (Address address : addresses) {
                try {
                    connections.add(new PlexClient(address.uri(), item.optString("accessToken"), clientId));
                } catch (IOException ignored) {
                    // Skip unusable addresses while retaining other routes to this server.
                }
            }
            if (!connections.isEmpty()) servers.add(new Server(item.optString("name", "Plex Media Server"), connections));
        }
        return servers;
    }

    private Object request(String address, String method, String token) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        try {
            connection.setRequestMethod(method);
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(15000);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("X-Plex-Product", PRODUCT);
            connection.setRequestProperty("X-Plex-Client-Identifier", clientId);
            if (token != null) connection.setRequestProperty("X-Plex-Token", token);
            int status = connection.getResponseCode();
            if (token != null && (status == 401 || status == 498)) throw new Expired();
            if (status == 404 || status == 410)
                throw new IOException("The Plex sign-in link expired. Try signing in again.");
            if (status < 200 || status >= 300) throw new IOException("Plex sign-in returned HTTP " + status + ".");
            try (InputStream input = connection.getInputStream()) {
                ByteArrayOutputStream data = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (data.size() + count > 1024 * 1024) throw new IOException("The Plex response is too large.");
                    data.write(buffer, 0, count);
                }
                return new JSONTokener(new String(data.toByteArray(), StandardCharsets.UTF_8)).nextValue();
            }
        } finally {
            connection.disconnect();
        }
    }
}
