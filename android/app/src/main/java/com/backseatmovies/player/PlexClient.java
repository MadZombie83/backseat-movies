package com.backseatmovies.player;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.function.BiConsumer;
import java.util.regex.Pattern;

final class PlexClient {
    static final int PAGE_SIZE = 50;
    static final Pattern SAVED = Pattern.compile("[\\w .()-]{1,110} - [a-f0-9-]{36}\\.(mp4|m4v|mkv|mov|webm)");
    record Item(String id, String title) {}
    record Page(List<Item> movies, int nextOffset) {}

    private final URI server;
    private final String token;
    private final String clientId;

    PlexClient(String address, String token, String clientId) throws IOException {
        try {
            server = URI.create(address);
        } catch (IllegalArgumentException invalid) {
            throw new IOException("Enter the Plex server address and port.");
        }
        String scheme = server.getScheme();
        String host = server.getHost();
        String path = server.getRawPath();
        if (!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                || host == null || server.getUserInfo() != null || server.getRawQuery() != null
                || server.getRawFragment() != null || !(path.isEmpty() || "/".equals(path))
                || server.getPort() > 65535 || server.getPort() == 0) {
            throw new IOException("Enter only the Plex server address and port.");
        }
        if ("http".equalsIgnoreCase(scheme) && !local(host)) {
            throw new IOException("Use HTTPS for Plex servers outside your private network.");
        }
        if (!token.matches("[!-~]{1,8192}")) throw new IOException("Enter your Plex access token.");
        this.token = token;
        this.clientId = clientId;
    }

    private static boolean local(String host) {
        if ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host)) return true;
        if (!host.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) return false;
        String[] parts = host.split("\\.");
        int first = Integer.parseInt(parts[0]);
        int second = Integer.parseInt(parts[1]);
        return first == 10 || (first == 172 && second >= 16 && second <= 31)
                || (first == 192 && second == 168);
    }

    static final class Transfer {
        private volatile boolean cancelled;

        void cancel() {
            cancelled = true;
        }

        boolean cancelled() { return cancelled; }

        void check() throws IOException {
            if (cancelled) throw new IOException("Download cancelled.");
        }
    }

    private HttpURLConnection request(String path, int offset, Transfer transfer, String range) throws IOException {
        return request(path, offset, transfer, range, null, false);
    }

    private HttpURLConnection request(String path, int offset, Transfer transfer, String range, String session, boolean timeline) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) server.resolve(path).toURL().openConnection();
        boolean download = transfer != null;
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(timeline ? 4000 : 15000);
        connection.setReadTimeout(timeline ? 4000 : download || session != null ? 25000 : 15000);
        connection.setRequestProperty("Accept", download || range != null || (session != null && !timeline) ? "*/*" : "application/json");
        connection.setRequestProperty("Accept-Encoding", "identity");
        connection.setRequestProperty("X-Plex-Token", token);
        connection.setRequestProperty("X-Plex-Client-Identifier", clientId);
        connection.setRequestProperty("X-Plex-Product", "Backseat Movies");
        if (range != null) connection.setRequestProperty("Range", range);
        if (session != null) {
            if (timeline) connection.setRequestMethod("POST");
            connection.setRequestProperty("X-Plex-Session-Identifier", session);
        }
        if (offset >= 0) {
            connection.setRequestProperty("X-Plex-Container-Start", Integer.toString(offset));
            connection.setRequestProperty("X-Plex-Container-Size", Integer.toString(PAGE_SIZE));
        }
        try {
            if (download) {
                transfer.check();
            }
            int status = connection.getResponseCode();
            if (status == (range == null ? 200 : 206)) return connection;
            if (status == 401 || status == 403) {
                throw new IOException(download
                        ? "Plex denied the download. Check your account’s download permission."
                        : "Plex denied access. Check your token and library access.");
            }
            throw new IOException("Plex returned HTTP " + status + ".");
        } catch (IOException error) {
            connection.disconnect();
            throw error;
        }
    }

    private JSONObject container(String path, int offset) throws Exception {
        HttpURLConnection connection = request(path, offset, null, null);
        try (InputStream input = connection.getInputStream()) {
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (data.size() + count > 8 * 1024 * 1024) throw new IOException("Plex metadata is too large.");
                data.write(buffer, 0, count);
            }
            return new JSONObject(new String(data.toByteArray(), StandardCharsets.UTF_8))
                    .getJSONObject("MediaContainer");
        } finally {
            connection.disconnect();
        }
    }

    private static JSONArray entries(JSONObject object, String key) {
        JSONArray entries = object.optJSONArray(key);
        return entries == null ? new JSONArray() : entries;
    }

    List<Item> libraries() throws Exception {
        JSONArray entries = entries(container("/library/sections/all", -1), "Directory");
        List<Item> libraries = new ArrayList<>();
        for (int index = 0; index < entries.length(); index++) {
            JSONObject entry = entries.getJSONObject(index);
            String key = entry.optString("key");
            if ("movie".equals(entry.optString("type")) && key.matches("[0-9]{1,20}")) {
                libraries.add(new Item(key, entry.getString("title")));
            }
        }
        return libraries;
    }

    Page movies(Item section, int offset) throws Exception {
        JSONObject data = container("/library/sections/" + section.id() + "/all", offset);
        JSONArray entries = entries(data, "Metadata");
        List<Item> movies = new ArrayList<>();
        for (int index = 0; index < entries.length(); index++) {
            JSONObject entry = entries.getJSONObject(index);
            String key = entry.optString("ratingKey");
            int year = entry.optInt("year");
            if ("movie".equals(entry.optString("type")) && key.matches("[0-9]{1,20}")) {
                movies.add(new Item(key, entry.getString("title") + (year > 0 ? " (" + year + ")" : "")));
            }
        }
        int total = data.optInt("totalSize", -1);
        int next = offset + entries.length();
        boolean more = entries.length() > 0 && (total >= 0 ? next < total : entries.length() >= PAGE_SIZE);
        return new Page(movies, more ? next : -1);
    }

    private record Part(String key, PlexMovie.Format format, int index, long size, double duration) {}

    private Part selectMovie(Item item) throws Exception {
        JSONArray movies = entries(container("/library/metadata/" + item.id(), -1), "Metadata");
        JSONObject movie = movies.optJSONObject(0);
        if (movie == null || !"movie".equals(movie.optString("type")) || !item.id().equals(movie.optString("ratingKey"))) {
            throw new IOException("Plex could not find the selected movie.");
        }
        JSONArray versions = entries(movie, "Media");
        JSONObject chosen = null;
        JSONObject chosenMedia = null;
        int mediaIndex = -1;
        for (int index = 0; index < versions.length(); index++) {
            JSONObject media = versions.getJSONObject(index);
            JSONArray parts = entries(media, "Part");
            JSONObject part = parts.optJSONObject(0);
            String extension = media.optString("container").toLowerCase(Locale.ROOT);
            if (!extension.matches("mp4|m4v|mkv|mov|webm") || parts.length() != 1 || part == null
                    || !part.optString("key").matches("/library/parts/\\d+/\\d+/[^/?#\\\\]+")) continue;
            boolean preferred = extension.equals("mp4") && "h264".equals(media.optString("videoCodec"))
                    && "aac".equals(media.optString("audioCodec"));
            if (chosen == null || preferred) {
                chosen = part;
                chosenMedia = media;
                mediaIndex = index;
            }
            if (preferred) break;
        }
        if (chosen == null) throw new IOException("This movie has no supported single-file version.");
        long size = chosen.optLong("size");
        if (size <= 0) throw new IOException("Plex did not provide the movie size.");
        JSONObject video = new JSONObject();
        JSONArray streams = entries(chosen, "Stream");
        for (int index = 0; index < streams.length(); index++) {
            JSONObject stream = streams.optJSONObject(index);
            if (stream != null && stream.optInt("streamType") == 1) {
                video = stream;
                break;
            }
        }
        PlexMovie.Format format = new PlexMovie.Format(chosenMedia.optString("container").toLowerCase(Locale.ROOT),
                chosenMedia.optString("videoCodec"), chosenMedia.optString("audioCodec"),
                chosenMedia.optString("videoProfile", video.optString("profile")).toLowerCase(Locale.ROOT),
                chosenMedia.optInt("width"), chosenMedia.optInt("height"), video.optInt("bitDepth", 8),
                video.optInt("level"));
        return new Part(chosen.getString("key"), format, mediaIndex, size,
                chosenMedia.optLong("duration", movie.optLong("duration")) / 1000.0);
    }

    MovieSource streamMovie(Item item) throws Exception {
        Part part = selectMovie(item);
        try (InputStream probe = openRange(part, 0, 1)) {
            if (probe.read() == -1) throw new IOException("Plex returned an empty movie range.");
        }
        String session = UUID.randomUUID().toString();
        return new PlexMovie(item.title(), part.size(), switch (part.format().container()) {
            case "mp4", "m4v" -> "video/mp4";
            case "webm" -> "video/webm";
            case "mov" -> "video/quicktime";
            default -> "video/x-matroska";
        }, (start, length) -> openRange(part, start, length),
                (state, time, duration) -> reportTimeline(item.id(), session, state, time, duration),
                part.format(), original -> new PlexHls(original, part.duration(), server, item.id(), part.index(),
                        session, path -> hlsResource(path, session)));
    }

    private InputStream hlsResource(String path, String session) throws IOException {
        HttpURLConnection connection = request(path, -1, null, null, session, false);
        try {
            return new java.io.FilterInputStream(connection.getInputStream()) {
                @Override public void close() throws IOException {
                    try { super.close(); } finally { connection.disconnect(); }
                }
            };
        } catch (IOException error) {
            connection.disconnect();
            throw error;
        }
    }

    private void reportTimeline(String id, String session, String state, long time, long duration) {
        String path = "/:/timeline?ratingKey=" + id + "&key=%2Flibrary%2Fmetadata%2F" + id
                + "&identifier=com.plexapp.plugins.library&state=" + state + "&time=" + time + "&duration=" + duration;
        try {
            HttpURLConnection connection = request(path, -1, null, null, session, true);
            connection.disconnect();
        } catch (IOException ignored) {
            // Dashboard reporting is independent of room playback.
        }
    }

    private InputStream openRange(Part part, long start, long length) throws IOException {
        long end = start + length - 1;
        HttpURLConnection connection = request(part.key(), -1, null, "bytes=" + start + "-" + end);
        try {
            if (!("bytes " + start + "-" + end + "/" + part.size()).equals(connection.getHeaderField("Content-Range"))) {
                throw new IOException("Plex did not return the requested movie range.");
            }
            return new java.io.FilterInputStream(connection.getInputStream()) {
                @Override public void close() throws IOException {
                    try { super.close(); } finally { connection.disconnect(); }
                }
            };
        } catch (IOException error) {
            connection.disconnect();
            throw error;
        }
    }

    File download(Item item, File directory, Transfer transfer, BiConsumer<Long, Long> progress) throws Exception {
        transfer.check();
        Part part = selectMovie(item);
        long size = part.size();
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Could not open download storage.");
        if (size > directory.getUsableSpace()) throw new IOException("There is not enough storage for this movie.");
        String title = item.title().replaceAll("[^\\w .()-]", "_").trim();
        if (title.isEmpty()) title = "Plex movie";
        title = title.substring(0, Math.min(title.length(), 100));
        File target = new File(directory, title + " - " + UUID.randomUUID() + "." + part.format().container());
        File temporary = new File(directory, target.getName() + ".partial");
        HttpURLConnection connection = request(part.key() + "?download=1", -1, transfer, null);
        try {
            long length = connection.getContentLengthLong();
            String mime = connection.getContentType();
            if ((length >= 0 && length != size) || (mime != null && mime.matches("(?i)^(text/|application/(json|xml)).*"))) {
                throw new IOException("Plex returned an unexpected download format or size.");
            }
            long received = 0;
            long updated = 0;
            byte[] buffer = new byte[128 * 1024];
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(temporary)) {
                int count;
                while ((count = input.read(buffer)) != -1) {
                    transfer.check();
                    received += count;
                    if (received > size) throw new IOException("The movie exceeded the size reported by Plex.");
                    output.write(buffer, 0, count);
                    long now = System.nanoTime();
                    if (now - updated > 250_000_000L) {
                        progress.accept(received, size);
                        updated = now;
                    }
                }
            }
            transfer.check();
            if (received != size) throw new IOException("The Plex download was incomplete.");
            if (!temporary.renameTo(target)) throw new IOException("Could not save the downloaded movie.");
            return target;
        } finally {
            connection.disconnect();
            temporary.delete();
        }
    }
}
