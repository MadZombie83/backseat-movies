import { randomBytes, randomInt } from "node:crypto";
import { VERSION, targetTime } from "../public/sync.mjs";
import { MessageError, parseClientMessage } from "./protocol.mjs";

// The transport owns framing and liveness. The coordinator owns session state.
export function createCoordinator({
  now = () => performance.now(),
  sharedMovie = null,
  takeLaunchMovie = () => null,
} = {}) {
  const rooms = new Map();
  const send = (peer, msg) => peer?.send({ v: VERSION, ...msg });
  const snapshot = (r) => ({
    type: "state",
    state: r.state,
    players: [...r.members.values()].map((m) => ({
      id: m.id,
      name: m.name,
      online: !!m.peer,
      ready: m.ready,
      media: m.media,
      drift: m.drift,
    })),
    host: r.host,
    viewerPause: r.viewerPause,
    code: r.code,
    ...(r.movie?.transcode && { plexDirect: true }),
  });
  function reportPlayback(room, stopped = false) {
    if (!room.movie?.reportTimeline) return;
    const current = now();
    const mode = stopped
      ? "stopped"
      : room.state.playing
        ? "playing"
        : "paused";
    const previous = room.playbackReport;
    if (
      (!previous && mode !== "playing") ||
      (mode === "playing" && current < room.state.at)
    )
      return;
    if (
      !stopped &&
      previous?.seq === room.state.seq &&
      current - previous.at < 10000
    )
      return;
    const duration =
      room.members.get(room.host)?.media?.duration ?? previous?.duration;
    if (!duration) return;
    room.playbackReport = stopped
      ? null
      : { seq: room.state.seq, at: current, duration };
    void room.movie.reportTimeline(
      mode,
      Math.round(Math.min(duration, targetTime(room.state, current)) * 1000),
      Math.round(duration * 1000),
    );
  }
  const broadcast = (r) => {
    for (const m of r.members.values()) send(m.peer, snapshot(r));
    reportPlayback(r);
  };
  function endRoom(room) {
    reportPlayback(room, true);
    room.transcoding?.abort();
    void room.movie?.hls?.close();
    rooms.delete(room.code);
    for (const member of room.members.values()) {
      const peer = member.peer;
      member.peer = null;
      send(peer, { type: "room-ended" });
      peer?.close(1000, "Room ended");
    }
    room.members.clear();
  }
  const pause = (r, reason) => {
    r.state = {
      seq: r.state.seq + 1,
      position: targetTime(r.state, now()),
      at: now(),
      playing: false,
      reason,
    };
  };
  function movieForMember(room, member) {
    return {
      name: room.movie.name,
      size: room.movie.size,
      url: `/stream/${room.code}/${member.streamToken}${room.movie.hls ? "/hls/movie.m3u8" : ""}`,
      ...(room.movie.hls && {
        delivery: "hls",
        ...(room.movie.duration > 0 && { duration: room.movie.duration }),
      }),
    };
  }

  function replaceMovie(credentials, movie) {
    const room = rooms.get(credentials?.code);
    const host = room?.members.get(room.host);
    if (!host?.peer || host.token !== credentials.token)
      throw new Error("The host room changed. Open the movie picker again.");
    if ([...room.members.values()].some((member) => !member.movieUpdates))
      throw new Error(
        "Update older viewers or remove their disconnected screens before changing movies.",
      );
    updateMovie(room, movie);
    checkPlaybackCompatibility(room);
  }

  function updateMovie(
    room,
    movie,
    position = 0,
    reason = "New movie. Prepare this screen.",
  ) {
    room.transcoding?.abort();
    room.transcoding = null;
    if (!movie.hls) {
      reportPlayback(room, true);
      void room.movie?.hls?.close();
    }
    room.movie = movie;
    room.mediaRevision++;
    room.touched = now();
    room.state = {
      seq: room.state.seq + 1,
      position,
      at: now(),
      playing: false,
      reason,
    };
    for (const member of room.members.values()) {
      member.ready = false;
      member.media = null;
      member.drift = null;
      member.streamToken = member.peer ? randomBytes(24).toString("hex") : null;
      send(member.peer, {
        type: "movie-changed",
        mediaRevision: room.mediaRevision,
        sharedMovie: movieForMember(room, member),
      });
    }
    broadcast(room);
  }

  function canDirectPlay(format, playback) {
    if (!format || !playback) return true;
    const mp4 = ["mp4", "m4v"].includes(format.container);
    const regularSize =
      format.width > 0 &&
      format.width <= 1920 &&
      format.height > 0 &&
      format.height <= 1080;
    if (!mp4 || !regularSize || format.audio !== "aac" || format.bitDepth > 8)
      return false;
    if (format.video === "h264")
      return (
        playback.avc &&
        !(format.level > 41) &&
        ["baseline", "constrained baseline", "main", "high"].includes(
          format.profile,
        )
      );
    if (format.video === "hevc")
      return (
        playback.hevc && !(format.level > 123) && format.profile === "main"
      );
    return false;
  }

  function checkPlaybackCompatibility(room, reportedBy) {
    const original = room.movie;
    if (!original?.transcode || room.transcoding) return;
    const screens = [...room.members.values()].filter((screen) => screen.peer);
    if (
      !reportedBy &&
      screens.every((screen) =>
        canDirectPlay(original.directPlayback, screen.playback),
      )
    )
      return;
    if (
      screens.some((screen) => !screen.playback?.hls || !screen.movieUpdates)
    ) {
      if (reportedBy)
        send(reportedBy, {
          type: "error",
          message:
            "Every screen needs an updated H.264-compatible player before Plex can convert this movie.",
        });
      return;
    }
    const host = room.members.get(room.host);
    if (!host?.peer) return;
    const job = new AbortController();
    room.transcoding = job;
    pause(room, "Plex is preparing a compatible picture for everyone…");
    broadcast(room);
    void (async () => {
      try {
        const compatible = await original.transcode(job.signal);
        if (job.signal.aborted) {
          void compatible.hls.close();
          return;
        }
        room.transcoding = null;
        updateMovie(
          room,
          compatible,
          room.state.position,
          "Plex compatibility stream. Prepare this screen.",
        );
      } catch {
        if (job.signal.aborted) return;
        room.transcoding = null;
        pause(
          room,
          "Plex could not convert this movie. Check transcoding on the Plex server or choose another movie.",
        );
        broadcast(room);
      }
    })();
  }

  function connect(peer) {
    let room,
      member,
      windowAt = now(),
      count = 0;
    const fail = (message) => send(peer, { type: "error", message });
    function receive(raw) {
      if (member && member.peer !== peer) return;
      try {
        if (now() - windowAt > 1000) {
          count = 0;
          windowAt = now();
        }
        if (++count > 30) return peer.close(1008, "Too many messages");
        const m = parseClientMessage(raw);
        if (m.type === "ping")
          return send(peer, { type: "pong", t0: m.t0, server: now() });
        if (!member) {
          if (m.type !== "hello") return fail("Pair first");
          if (m.create) {
            if (rooms.size >= 100) return fail("Session limit reached");
            const movie = m.launch ? takeLaunchMovie(m.launch) : sharedMovie;
            if (m.launch && !movie)
              return fail("Movie selection expired. Choose the file again.");
            let code;
            do {
              code = String(randomInt(100000, 1000000));
            } while (rooms.has(code));
            room = {
              code,
              movie,
              mediaRevision: 0,
              members: new Map(),
              host: null,
              viewerPause: false,
              state: {
                seq: 0,
                position: 0,
                at: now(),
                playing: false,
                reason: "Choose a movie and prepare every screen",
              },
              touched: now(),
            };
            rooms.set(code, room);
          } else room = rooms.get(m.code);
          if (!room) return fail("Session not found. Check address and code.");
          if (room.mediaRevision > 0 && m.movieUpdates !== true)
            return fail("Update Backseat Movies to join this room.");
          if (
            (room.transcoding || room.movie?.hls) &&
            (m.movieUpdates !== true || m.playback?.hls !== true)
          )
            return fail(
              "This screen needs an updated H.264-compatible player to join.",
            );
          member = m.token
            ? [...room.members.values()].find((p) => p.token === m.token)
            : null;
          if (!member && m.token && !m.create)
            return fail(
              "This screen’s room access expired. Enter the room code again.",
            );
          if (!member) {
            if (room.members.size >= 4)
              return fail("This session already has four players");
            member = {
              id: randomBytes(8).toString("hex"),
              token: randomBytes(24).toString("hex"),
              name: (m.name || "Screen").slice(0, 30),
              ready: false,
              media: null,
            };
            room.members.set(member.id, member);
            if (!room.host) room.host = member.id;
          }
          member.movieUpdates = m.movieUpdates === true;
          member.playback =
            m.playback && typeof m.playback === "object"
              ? {
                  avc: m.playback.avc === true,
                  hevc: m.playback.hevc === true,
                  hls: m.playback.hls === true,
                }
              : null;
          const previous = member.peer;
          member.peer = peer;
          previous?.close(1000, "Replaced by rejoin");
          member.ready = false;
          member.streamToken = room.movie
            ? randomBytes(24).toString("hex")
            : null;
          room.touched = now();
          pause(
            room,
            "A screen joined; prepare it, then the host presses Play",
          );
          send(peer, {
            type: "welcome",
            id: member.id,
            token: member.token,
            code: room.code,
            mediaRevision: room.mediaRevision,
            ...(room.movie && { sharedMovie: movieForMember(room, member) }),
          });
          broadcast(room);
          checkPlaybackCompatibility(room);
          return;
        }
        if (
          [
            "ready",
            "buffer",
            "command",
            "telemetry",
            "picture-problem",
          ].includes(m.type) &&
          (m.mediaRevision ?? 0) !== room.mediaRevision
        )
          return;
        room.touched = now();
        if (m.type === "picture-problem") {
          checkPlaybackCompatibility(room, peer);
        } else if (m.type === "ready") {
          member.media = m.media;
          member.ready =
            m.ready &&
            !!m.media &&
            (!room.movie || m.media.size === room.movie.size);
          if (!member.ready) pause(room, "A screen is not ready");
          broadcast(room);
        } else if (m.type === "buffer") {
          member.ready = false;
          pause(
            room,
            "A screen is buffering; wait until ready, then the host presses Play",
          );
          broadcast(room);
        } else if (m.type === "telemetry") {
          member.drift = Number.isFinite(m.drift)
            ? Math.round(m.drift * 1000)
            : null;
        } else if (m.type === "signal") {
          const recipient = room.members.get(m.to);
          if (recipient)
            send(recipient.peer, {
              type: "signal",
              from: member.id,
              data: m.data,
            });
        } else if (m.type === "end-room" || m.type === "leave-room") {
          if (member.id === room.host) {
            endRoom(room);
          } else if (m.type === "end-room") {
            fail("Only the host can end the room.");
          } else {
            member.peer = null;
            room.members.delete(member.id);
            send(peer, { type: "room-left" });
            peer.close(1000, "Left room");
            broadcast(room);
          }
        } else if (m.type === "viewer-pause") {
          if (member.id !== room.host)
            return fail("Only the host can change viewer pause permission.");
          room.viewerPause = m.allowed;
          broadcast(room);
        } else if (m.type === "remove-screen") {
          if (member.id !== room.host)
            return fail("Only the host can remove a screen.");
          const screen = room.members.get(m.id);
          if (!screen || screen.id === room.host || screen.peer)
            return fail("Only a disconnected viewer can be removed.");
          room.members.delete(screen.id);
          broadcast(room);
        } else if (m.type === "command") {
          if (member.id !== room.host) {
            if (!room.viewerPause || m.action !== "pause")
              return fail("Only the host screen controls playback");
            if (room.state.playing) {
              pause(room, member.name + " paused playback");
              broadcast(room);
            }
            return;
          }
          if (room.transcoding && m.action === "play")
            return fail("Plex is preparing the compatible stream.");
          const players = [...room.members.values()],
            base = players[0].media;
          if (
            m.action === "play" &&
            (!base ||
              players.some(
                (p) =>
                  !p.peer ||
                  !p.ready ||
                  !p.media ||
                  p.media.size !== base.size ||
                  Math.abs(p.media.duration - base.duration) > 0.5,
              ))
          )
            return fail(
              "Every screen must be connected, prepared, and have matching movie size and duration",
            );
          room.state = {
            seq: room.state.seq + 1,
            position: m.position,
            at: now() + (m.action === "play" ? 800 : 0),
            playing:
              m.action === "play" ||
              (m.action === "seek" && room.state.playing),
            reason: m.action,
          };
          broadcast(room);
        }
      } catch (error) {
        if (error instanceof MessageError) fail(error.message);
        else throw error;
      }
    }
    function disconnect() {
      if (member && member.peer === peer) {
        member.peer = null;
        member.ready = false;
        member.left = now();
        pause(room, "A screen disconnected");
        broadcast(room);
      }
    }
    return { receive, disconnect };
  }

  function sweep() {
    for (const r of rooms.values()) {
      if (now() - r.touched > 7200000) {
        endRoom(r);
        continue;
      }
      for (const [id, m] of r.members)
        if (!m.peer && id !== r.host && now() - m.left > 60000)
          r.members.delete(id);
      broadcast(r);
    }
  }

  function movieForStream(code, token) {
    const room = rooms.get(code);
    if (!room?.movie) return null;
    for (const member of room.members.values()) {
      if (member.peer && member.streamToken === token) return room.movie;
    }
    return null;
  }

  return { connect, sweep, rooms, movieForStream, endRoom, replaceMovie };
}
