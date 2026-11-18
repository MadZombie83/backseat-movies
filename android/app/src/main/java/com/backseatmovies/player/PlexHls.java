package com.backseatmovies.player;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class PlexHls implements MovieSource {
    static final String ROOT = "movie.m3u8";
    private static final String UNIVERSAL = "/video/:/transcode/universal/";
    private static final String PROFILE = "add-transcode-target(type=videoProfile&context=streaming&protocol=hls"
            + "&container=mpegts&videoCodec=h264&audioCodec=aac&replace=true)"
            + "+add-limitation(scope=videoCodec&scopeName=h264&type=upperBound&name=video.level&value=41&isRequired=true)"
            + "+add-limitation(scope=videoAudioCodec&scopeName=aac&type=upperBound&name=audio.channels&value=2&isRequired=true)";
    private static final Pattern URI_ATTRIBUTE = Pattern.compile("\\bURI=\"([^\"]+)\"");

    interface Request { InputStream open(String path) throws IOException; }
    record Resource(String type, byte[] data) {}

    private final PlexMovie original;
    private final double duration;
    private final Request request;
    private final URI server;
    private final String session;
    private final Map<String, String> keys = new LinkedHashMap<>();
    private final Map<String, String> upstream = new LinkedHashMap<>();
    private final Resource initial;
    private final String root;
    private final boolean complete;

    PlexHls(PlexMovie original, double duration, URI server, String id, int mediaIndex, String session,
            Request request) throws IOException {
        this.original = original;
        this.duration = duration;
        this.server = server;
        this.request = request;
        this.session = session;
        root = UNIVERSAL + "start.m3u8?path=%2Flibrary%2Fmetadata%2F" + id + "&mediaIndex=" + mediaIndex
                + "&partIndex=0&protocol=hls&directPlay=0&directStream=0&directStreamAudio=0"
                + "&videoResolution=1280x720&videoBitrate=3000&subtitles=none&secondsPerSegment=4"
                + "&session=" + session + "&X-Plex-Session-Identifier=" + session
                + "&X-Plex-Client-Profile-Name=generic&X-Plex-Client-Profile-Extra="
                + URLEncoder.encode(PROFILE, StandardCharsets.UTF_8.name());
        try {
            initial = playlist(root);
            String content = new String(initial.data(), StandardCharsets.UTF_8);
            complete = content.contains("#EXT-X-STREAM-INF:") || content.contains("#EXT-X-ENDLIST");
        } catch (IOException error) {
            close();
            throw error;
        }
    }

    @Override public String name() { return original.name(); }
    @Override public long size() { return original.size(); }
    @Override public String mimeType() { return "application/vnd.apple.mpegurl"; }
    @Override public PlexMovie.Timeline timeline() { return original.timeline(); }
    double duration() { return duration; }

    Resource open(String key) throws IOException {
        if (ROOT.equals(key)) return complete ? initial : playlist(root);
        String path;
        synchronized (this) { path = upstream.get(key); }
        if (path == null) return null;
        if (key.endsWith(".m3u8")) return playlist(path);
        return new Resource("video/mp2t", read(path, 8_000_000));
    }

    void close() {
        try (InputStream ignored = request.open(UNIVERSAL + "stop?session=" + session)) {
            // Plex expires an abandoned transcode session.
        } catch (IOException ignored) { }
    }

    private byte[] read(String path, int limit) throws IOException {
        try (InputStream input = request.open(path)) {
            java.io.ByteArrayOutputStream result = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[16384];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (result.size() + count > limit) throw new IOException("Plex response is too large.");
                result.write(buffer, 0, count);
            }
            return result.toByteArray();
        }
    }

    private Resource playlist(String path) throws IOException {
        String content = new String(read(path, 2_000_000), StandardCharsets.UTF_8);
        if (!content.startsWith("#EXTM3U")) throw new IOException("Plex did not return an HLS playlist.");
        StringBuilder result = new StringBuilder();
        for (String line : content.split("\\r?\\n", -1)) {
            if (!line.trim().isEmpty()) {
                if (!line.startsWith("#")) line = keyFor(line.trim(), path);
                else {
                    Matcher attributes = URI_ATTRIBUTE.matcher(line);
                    StringBuffer rewritten = new StringBuffer();
                    while (attributes.find()) {
                        attributes.appendReplacement(rewritten,
                                Matcher.quoteReplacement("URI=\"" + keyFor(attributes.group(1), path) + "\""));
                    }
                    attributes.appendTail(rewritten);
                    line = rewritten.toString();
                }
            }
            result.append(line).append('\n');
        }
        return new Resource(mimeType(), result.toString().getBytes(StandardCharsets.UTF_8));
    }

    private synchronized String keyFor(String address, String base) throws IOException {
        URI target;
        try {
            target = server.resolve(base).resolve(address).normalize();
        } catch (IllegalArgumentException invalid) {
            throw new IOException("Plex returned an unsupported playlist address.", invalid);
        }
        String path = target.getRawPath();
        if (!server.getScheme().equalsIgnoreCase(target.getScheme())
                || !server.getRawAuthority().equalsIgnoreCase(target.getRawAuthority())
                || !(path.equals(UNIVERSAL + "start.m3u8") || path.startsWith(UNIVERSAL + "session/"))) {
            throw new IOException("Plex returned an unsupported playlist address.");
        }
        if (target.getRawQuery() != null) {
            String query = String.join("&", Arrays.stream(target.getRawQuery().split("&"))
                    .filter(parameter -> !parameter.toLowerCase(java.util.Locale.ROOT).startsWith("x-plex-token="))
                    .toArray(String[]::new));
            if (!query.isEmpty()) path += "?" + query;
        }
        String key = keys.get(path);
        if (key != null) return key;
        if (keys.size() >= 30000) throw new IOException("Plex playlist is too large.");
        key = Integer.toString(keys.size() + 1) + (target.getRawPath().endsWith(".m3u8") ? ".m3u8" : "");
        keys.put(path, key);
        upstream.put(key, path);
        return key;
    }
}
