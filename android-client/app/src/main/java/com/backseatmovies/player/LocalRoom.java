package com.backseatmovies.player;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.security.SecureRandom;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.LongSupplier;

/** Single-room implementation of the Backseat v1 wire contract. Called on one event loop. */
final class LocalRoom {
    interface Peer {
        void send(JSONObject message);
        void close();
        boolean isLocal();
    }

    private static final SecureRandom RANDOM = new SecureRandom();
    private final String code = Integer.toString(100000 + RANDOM.nextInt(900000));
    private final Map<String, Member> members = new LinkedHashMap<>();
    private final LongSupplier clock;
    private MovieSource movie;
    private PlexMovie converting;
    private final java.util.concurrent.Executor streamWorker;
    private final java.util.concurrent.Executor eventLoop;
    private long mediaRevision;
    private final java.util.concurrent.Executor reporter;
    private long reportAt;
    private long reportSeq;
    private double reportDuration;
    private volatile String host;
    private long seq;
    private double position;
    private long at;
    private boolean playing;
    private boolean ended;
    private boolean viewerPause;
    private String reason = "Prepare every screen";

    LocalRoom(LongSupplier clock, MovieSource source, java.util.concurrent.Executor reporter,
              java.util.concurrent.Executor streamWorker, java.util.concurrent.Executor eventLoop) {
        this.clock = clock;
        movie = source;
        this.streamWorker = streamWorker;
        this.eventLoop = eventLoop;
        this.reporter = reporter;
        at = clock.getAsLong();
    }

    private static final class Member {
        final String id = token(8);
        final String token = token(24);
        final String name;
        Peer peer;
        String streamToken;
        double duration;
        boolean ready;
        boolean movieUpdates;
        JSONObject playback;

        boolean supportsHls() {
            return movieUpdates && playback != null && Boolean.TRUE.equals(playback.opt("hls"));
        }

        boolean canDirectPlay(PlexMovie.Format format) {
            return playback == null || format == null || format.canDirectPlay(
                    Boolean.TRUE.equals(playback.opt("avc")), Boolean.TRUE.equals(playback.opt("hevc")));
        }
        long left;
        Long drift;

        Member(String name) { this.name = name; }
    }

    Connection connect(Peer peer) { return new Connection(peer); }

    final class Connection {
        private final Peer peer;
        private Member member;
        private long window = clock.getAsLong();
        private int messages;

        Connection(Peer peer) { this.peer = peer; }

        void receive(String raw) {
            if (member != null && member.peer != peer) return;
            long now = clock.getAsLong();
            if (now - window >= 1000) {
                window = now;
                messages = 0;
            }
            if (++messages > 30) {
                peer.close();
                return;
            }
            try {
                JSONObject message = new JSONObject(raw);
                if (!(message.opt("v") instanceof Number) || message.optDouble("v") != 1) {
                    error("Unsupported protocol version");
                    return;
                }
                String type = message.getString("type");
                if ("ping".equals(type)) {
                    double t0 = number(message, "t0");
                    peer.send(json("v", 1, "type", "pong", "t0", t0, "server", now));
                } else if (member == null) {
                    if ("hello".equals(type)) join(message, now);
                    else error("Pair first");
                } else {
                    if (("ready".equals(type) || "buffer".equals(type) || "command".equals(type) || "telemetry".equals(type)
                            || "picture-problem".equals(type))
                            && finiteOrZero(message, "mediaRevision") != mediaRevision) return;
                    switch (type) {
                        case "picture-problem":
                            checkCompatibility(peer);
                            break;
                        case "ready":
                            JSONObject media = message.optJSONObject("media");
                            Object ready = message.opt("ready");
                            if (!(ready instanceof Boolean)) throw new JSONException("ready");
                            member.duration = media == null ? 0 : finiteOrZero(media, "duration");
                            member.ready = Boolean.TRUE.equals(ready) && media != null
                                    && finiteOrZero(media, "size") == movie.size()
                                    && member.duration > 0 && member.duration <= 604800;
                            if (!member.ready) pause("A screen is not ready", now);
                            broadcast();
                            break;
                        case "buffer":
                            member.ready = false;
                            pause("A screen is buffering; wait until ready, then the host presses Play", now);
                            broadcast();
                            break;
                        case "end-room":
                        case "leave-room":
                            if (member.id.equals(host)) {
                                end();
                            } else if ("end-room".equals(type)) {
                                error("Only the host can end the room.");
                            } else {
                                members.remove(member.id);
                                member.peer = null;
                                peer.send(json("v", 1, "type", "room-left"));
                                broadcast();
                            }
                            break;
                        case "viewer-pause":
                            if (!member.id.equals(host)) {
                                error("Only the host can change viewer pause permission.");
                            } else if (message.opt("allowed") instanceof Boolean) {
                                viewerPause = message.getBoolean("allowed");
                                broadcast();
                            } else {
                                error("Invalid message");
                            }
                            break;
                        case "remove-screen":
                            removeScreen(message.getString("id"));
                            break;
                        case "command":
                            command(message, now);
                            break;
                        case "telemetry":
                            member.drift = Math.round(number(message, "drift") * 1000);
                            break;
                        case "signal":
                            Member recipient = members.get(message.getString("to"));
                            JSONObject data = message.getJSONObject("data");
                            if (recipient != null && recipient.peer != null && data.toString().length() < 10000) {
                                recipient.peer.send(json("v", 1, "type", "signal", "from", member.id, "data", data));
                            }
                            break;
                        default:
                            error("Invalid message");
                    }
                }
            } catch (JSONException invalid) {
                error("Invalid message");
            }
        }

        private void join(JSONObject message, long now) throws JSONException {
            if (ended) {
                error("This room ended. Open a new invitation.");
                return;
            }
            boolean create = Boolean.TRUE.equals(message.opt("create"));
            if (create) {
                if (!peer.isLocal()) {
                    error("Create the room from the device hosting the movie.");
                    return;
                }
                if (host != null) {
                    error("This device already hosts a room. Stop hosting to start a new room.");
                    return;
                }
            } else if (host == null || !code.equals(message.opt("code"))) {
                error("Session not found. Check address and code.");
                return;
            }
            boolean supportsUpdates = Boolean.TRUE.equals(message.opt("movieUpdates"));
            if (mediaRevision > 0 && !supportsUpdates) {
                error("Update Backseat Movies to join this room.");
                return;
            }
            JSONObject playback = message.optJSONObject("playback");
            if ((converting != null || movie instanceof PlexHls)
                    && (!supportsUpdates || playback == null || !Boolean.TRUE.equals(playback.opt("hls")))) {
                error("This screen needs an updated H.264-compatible player to join.");
                return;
            }
            String resumeToken = message.optString("token", "");
            for (Member candidate : members.values()) {
                if (candidate.token.equals(resumeToken)) member = candidate;
            }
            if (member == null && !resumeToken.isEmpty()) {
                error("This screen's room access expired. Enter the room code again.");
                return;
            }
            if (member == null) {
                if (members.size() >= 4) {
                    error("This session already has four players");
                    return;
                }
                String name = message.optString("name", "Screen").trim();
                if (name.isEmpty()) name = "Screen";
                member = new Member(name.substring(0, Math.min(30, name.length())));
                members.put(member.id, member);
                if (create) host = member.id;
            }
            member.movieUpdates = supportsUpdates;
            member.playback = playback;
            Peer previous = member.peer;
            member.peer = peer;
            if (previous != null) previous.close();
            member.ready = false;
            member.streamToken = token(24);
            pause("A screen joined; prepare it, then the host presses Play", now);
            peer.send(json("v", 1, "type", "welcome", "id", member.id, "token", member.token, "code", code,
                    "mediaRevision", mediaRevision, "sharedMovie", sharedMovie(member)));
            broadcast();
            checkCompatibility(null);
        }

        private void removeScreen(String id) {
            if (!member.id.equals(host)) {
                error("Only the host can remove a screen.");
                return;
            }
            Member screen = members.get(id);
            if (screen == null || id.equals(host) || screen.peer != null) {
                error("Only a disconnected viewer can be removed.");
                return;
            }
            members.remove(id);
            broadcast();
        }

        private void command(JSONObject message, long now) throws JSONException {
            String action = message.getString("action");
            if (converting != null && "play".equals(action)) {
                error("Plex is preparing the compatible stream.");
                return;
            }
            double next = number(message, "position");
            if (next < 0 || next > 604800 || !("play".equals(action)
                    || "pause".equals(action) || "seek".equals(action))) {
                error("Invalid playback command");
                return;
            }
            if (!member.id.equals(host)) {
                if (!viewerPause || !"pause".equals(action)) {
                    error("Only the host screen controls playback");
                } else if (playing) {
                    pause(member.name + " paused playback", now);
                    broadcast();
                }
                return;
            }
            if ("play".equals(action)) {
                double duration = members.get(host).duration;
                for (Member player : members.values()) {
                    if (player.peer == null || !player.ready || Math.abs(player.duration - duration) > 0.5) {
                        error("Every screen must be connected, prepared, and have matching movie size and duration");
                        return;
                    }
                }
            }
            seq++;
            position = next;
            at = now + ("play".equals(action) ? 800 : 0);
            playing = "play".equals(action) || ("seek".equals(action) && playing);
            reason = action;
            broadcast();
        }

        void disconnect() {
            if (member == null || member.peer != peer) return;
            member.peer = null;
            member.ready = false;
            member.left = clock.getAsLong();
            pause("A screen disconnected", member.left);
            broadcast();
        }

        private void error(String message) {
            peer.send(json("v", 1, "type", "error", "message", message));
        }
    }

    void replaceMovie(MovieSource source) throws java.io.IOException {
        if (ended || host == null || members.get(host).peer == null)
            throw new java.io.IOException("The host room changed. Open the movie picker again.");
        for (Member player : members.values()) {
            if (!player.movieUpdates)
                throw new java.io.IOException("Update older viewers before changing movies.");
        }
        updateMovie(source, false);
        checkCompatibility(null);
    }

    private void updateMovie(MovieSource source, boolean sameMovie) {
        converting = null;
        if (!sameMovie) {
            reportPlayback(true);
            closePlexHls(movie);
            position = 0;
        }
        movie = source;
        mediaRevision++;
        playing = false;
        pause(sameMovie ? "Plex compatibility stream. Prepare this screen." : "New movie. Prepare this screen.", clock.getAsLong());
        for (Member player : members.values()) {
            player.ready = false;
            player.duration = 0;
            player.drift = null;
            player.streamToken = player.peer == null ? null : token(24);
            if (player.peer != null) player.peer.send(json("v", 1, "type", "movie-changed",
                    "mediaRevision", mediaRevision, "sharedMovie", sharedMovie(player)));
        }
        broadcast();
    }

    private void checkCompatibility(Peer reportedBy) {
        if (!(movie instanceof PlexMovie original) || original.converter() == null || converting != null) return;
        if (reportedBy == null && members.values().stream().filter(screen -> screen.peer != null)
                .allMatch(screen -> screen.canDirectPlay(original.format()))) return;
        if (members.values().stream().anyMatch(screen -> screen.peer != null && !screen.supportsHls())) {
            if (reportedBy != null) reportedBy.send(json("v", 1, "type", "error", "message",
                    "Every screen needs an updated H.264-compatible player before Plex can convert this movie."));
            return;
        }
        if (host == null || members.get(host).peer == null) return;
        converting = original;
        pause("Plex is preparing a compatible picture for everyone…", clock.getAsLong());
        broadcast();
        try {
            streamWorker.execute(() -> {
                PlexHls compatible;
                try {
                    compatible = original.converter().open(original);
                } catch (java.io.IOException failure) {
                    onLoop(() -> conversionFailed(original), null);
                    return;
                }
                onLoop(() -> {
                    if (converting == original) updateMovie(compatible, true);
                    else closePlexHls(compatible);
                }, compatible);
            });
        } catch (java.util.concurrent.RejectedExecutionException unavailable) {
            conversionFailed(original);
        }
    }

    private void onLoop(Runnable update, PlexHls resource) {
        try {
            eventLoop.execute(update);
        } catch (java.util.concurrent.RejectedExecutionException closed) {
            if (resource != null) resource.close();
        }
    }

    private void conversionFailed(PlexMovie original) {
        if (converting != original) return;
        converting = null;
        pause("Plex could not convert this movie. Check transcoding on the Plex server or choose another movie.",
                clock.getAsLong());
        broadcast();
    }

    private void closePlexHls(MovieSource source) {
        if (source instanceof PlexHls hls) {
            try {
                streamWorker.execute(hls::close);
            } catch (java.util.concurrent.RejectedExecutionException closed) {
                // Plex expires an abandoned transcode session.
            }
        }
    }

    private JSONObject sharedMovie(Member player) {
        String url = "/stream/" + code + "/" + player.streamToken;
        if (movie instanceof PlexHls hls)
            return json("name", movie.name(), "size", movie.size(), "url", url + "/hls/" + PlexHls.ROOT,
                    "delivery", "hls", "duration", hls.duration());
        return json("name", movie.name(), "size", movie.size(), "url", url);
    }

    void end() {
        reportPlayback(true);
        converting = null;
        closePlexHls(movie);
        ended = true;
        for (Member player : members.values()) {
            if (player.peer != null) player.peer.send(json("v", 1, "type", "room-ended"));
            player.peer = null;
        }
        members.clear();
        host = null;
        playing = false;
        viewerPause = false;
        position = 0;
        at = clock.getAsLong();
        seq++;
    }

    String inviteCode() { return host == null ? null : code; }

    MovieSource streamSource(String path) {
        for (Member player : members.values()) {
            if (player.peer != null && path.equals("/stream/" + code + "/" + player.streamToken)) return movie;
        }
        return null;
    }

    void sweep() {
        long now = clock.getAsLong();
        members.values().removeIf(player -> !player.id.equals(host) && player.peer == null && now - player.left > 60000);
        broadcast();
    }

    private void pause(String message, long now) {
        if (playing) position += Math.max(0, now - at) / 1000.0;
        seq++;
        at = now;
        playing = false;
        reason = message;
    }

    private void reportPlayback(boolean stopped) {
        PlexMovie.Timeline timeline = movie.timeline();
        if (timeline == null) return;
        long current = clock.getAsLong();
        if ((reportDuration == 0 && (stopped || !playing)) || (!stopped && playing && current < at)) return;
        if (!stopped && reportDuration > 0 && reportSeq == seq && current - reportAt < 10000) return;
        Member owner = members.get(host);
        double duration = owner != null && owner.duration > 0 ? owner.duration : reportDuration;
        if (duration == 0) return;
        String mode = stopped ? "stopped" : playing ? "playing" : "paused";
        long time = Math.round(Math.min(duration, position + (playing ? Math.max(0, current - at) / 1000.0 : 0)) * 1000);
        reportSeq = seq;
        reportAt = current;
        reportDuration = stopped ? 0 : duration;
        PlexMovie.Timeline target = timeline;
        reporter.execute(() -> target.report(mode, time, Math.round(duration * 1000)));
    }

    private void broadcast() {
        JSONArray roster = new JSONArray();
        for (Member player : members.values()) {
            roster.put(json("id", player.id, "name", player.name, "online", player.peer != null,
                    "ready", player.ready, "drift", player.drift == null ? JSONObject.NULL : player.drift));
        }
        JSONObject message = json("v", 1, "type", "state", "code", code, "host", host, "viewerPause", viewerPause,
                "state", json("seq", seq, "position", position, "at", at, "playing", playing, "reason", reason),
                "players", roster, "plexDirect", movie instanceof PlexMovie plex && plex.converter() != null);
        for (Member player : members.values()) if (player.peer != null) player.peer.send(message);
        reportPlayback(false);
    }

    private static double finiteOrZero(JSONObject object, String key) {
        Object value = object.opt(key);
        if (!(value instanceof Number)) return 0;
        double number = ((Number) value).doubleValue();
        return Double.isFinite(number) ? number : 0;
    }

    private static double number(JSONObject object, String key) throws JSONException {
        Object value = object.opt(key);
        if (value instanceof Number && Double.isFinite(((Number) value).doubleValue())) {
            return ((Number) value).doubleValue();
        }
        throw new JSONException(key);
    }

    private static JSONObject json(Object... fields) {
        JSONObject object = new JSONObject();
        try {
            for (int i = 0; i < fields.length; i += 2) object.put((String) fields[i], fields[i + 1]);
        } catch (JSONException impossible) {
            throw new IllegalArgumentException(impossible);
        }
        return object;
    }

    private static String token(int length) {
        byte[] bytes = new byte[length];
        RANDOM.nextBytes(bytes);
        char[] chars = new char[length * 2];
        for (int i = 0; i < length; i++) {
            chars[2 * i] = Character.forDigit((bytes[i] >>> 4) & 15, 16);
            chars[2 * i + 1] = Character.forDigit(bytes[i] & 15, 16);
        }
        return new String(chars);
    }
}
