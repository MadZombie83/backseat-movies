import test from "node:test";
import assert from "node:assert/strict";
import { createCoordinator } from "../server/coordinator.mjs";

function screen(coordinator, hello) {
  const messages = [];
  const connection = coordinator.connect({
    send: (message) => messages.push(message),
    close: () => {},
  });
  const send = (message) =>
    connection.receive(JSON.stringify({ v: 1, ...message }));
  const latest = (type) =>
    messages.findLast((message) => message.type === type);
  send({ type: "hello", ...hello });
  return { ...connection, send, latest, messages };
}

test("replaced parent cannot send commands or pause the replacement on close", () => {
  const coordinator = createCoordinator({ now: () => 500 });
  const parent = screen(coordinator, { create: true });
  const { code, token, id } = parent.latest("welcome");
  const child = screen(coordinator, { code });
  const replacement = screen(coordinator, { code, token });
  assert.equal(replacement.latest("welcome").id, id);
  for (const player of [replacement, child]) {
    player.send({
      type: "ready",
      ready: true,
      media: { size: 512, duration: 30 },
    });
  }
  replacement.send({ type: "command", action: "play", position: 5 });
  const before = child.latest("state").state;
  assert.equal(before.playing, true);
  assert.equal(before.at, 1300);
  parent.send({ type: "command", action: "pause", position: 0 });
  parent.disconnect();
  assert.deepEqual(child.latest("state").state, before);
  child.disconnect();
  assert.equal(replacement.latest("state").state.playing, false);
  assert.equal(replacement.latest("state").state.position, 5);
});

test("invalid metadata cannot prepare a screen and malformed messages leave rooms isolated", () => {
  const coordinator = createCoordinator({ now: () => 500 });
  const first = screen(coordinator, { create: true });
  const second = screen(coordinator, { create: true });
  const before = second.messages.length;
  first.send({ type: "ready", ready: true, media: { size: -1, duration: 0 } });
  assert.equal(first.latest("state").players[0].ready, false);
  first.receive("null");
  assert.match(first.latest("error").message, /Invalid message/);
  first.send({ type: "command", action: "seek", position: -1 });
  assert.match(first.latest("error").message, /Invalid playback command/);
  first.send({
    type: "signal",
    to: second.latest("welcome").id,
    data: { type: "offer" },
  });
  assert.equal(second.messages.length, before);
});

test("parent can grant and revoke viewer pause without giving up the timeline", () => {
  let now = 500;
  const coordinator = createCoordinator({ now: () => now });
  const parent = screen(coordinator, { create: true });
  const viewer = screen(coordinator, { code: parent.latest("welcome").code });
  for (const player of [parent, viewer]) {
    player.send({
      type: "ready",
      ready: true,
      media: { size: 512, duration: 30 },
    });
  }
  const command = (player, action, position) =>
    player.send({ type: "command", action, position });
  const status = () => viewer.latest("state");

  command(parent, "play", 5);
  assert.equal(status().viewerPause, false);
  viewer.send({ type: "viewer-pause", allowed: true });
  assert.match(viewer.latest("error").message, /Only the host can change/);
  command(viewer, "pause", 0);
  assert.equal(status().state.playing, true);

  parent.send({ type: "viewer-pause", allowed: true });
  assert.equal(status().viewerPause, true);
  const running = status().state;
  command(viewer, "seek", 0);
  command(viewer, "play", 0);
  assert.deepEqual(status().state, running);
  now = running.at + 1250;
  command(viewer, "pause", 0);
  assert.equal(status().state.playing, false);
  assert.equal(status().state.position, 6.25);
  const paused = status().state;
  command(viewer, "pause", 0);
  assert.deepEqual(status().state, paused);

  parent.send({ type: "viewer-pause", allowed: false });
  command(parent, "play", 6.25);
  command(viewer, "pause", 0);
  assert.equal(status().viewerPause, false);
  assert.equal(status().state.playing, true);
});

test("a desktop file selection applies only to the room created with its launch token", () => {
  const token = "a".repeat(48);
  const movie = { name: "Chosen.mp4", size: 600 };
  let pending = movie;
  const coordinator = createCoordinator({
    takeLaunchMovie(key) {
      if (key !== token) return null;
      const result = pending;
      pending = null;
      return result;
    },
  });
  const ordinary = screen(coordinator, { create: true });
  assert.equal(ordinary.latest("welcome").sharedMovie, undefined);
  const parent = screen(coordinator, { create: true, launch: token });
  assert.equal(parent.latest("welcome").sharedMovie.name, movie.name);
  const viewer = screen(coordinator, { code: parent.latest("welcome").code });
  assert.equal(viewer.latest("welcome").sharedMovie.name, movie.name);
  assert.notEqual(
    viewer.latest("welcome").sharedMovie.url,
    parent.latest("welcome").sharedMovie.url,
  );
  const replay = screen(coordinator, { create: true, launch: token });
  assert.match(replay.latest("error").message, /selection expired/);
});

test("leaving removes viewers and ending the room revokes all invitations", () => {
  const coordinator = createCoordinator({
    now: () => 500,
    sharedMovie: { name: "Film", size: 50 },
  });
  const host = screen(coordinator, { create: true });
  const { code } = host.latest("welcome");
  const viewer = screen(coordinator, { code });
  const departed = viewer.latest("welcome");
  viewer.send({ type: "end-room" });
  assert.match(viewer.latest("error").message, /Only the host/);
  viewer.send({ type: "leave-room" });
  assert.ok(viewer.latest("room-left"));
  assert.equal(host.latest("state").players.length, 1);
  assert.equal(
    coordinator.movieForStream(
      code,
      departed.sharedMovie.url.split("/").at(-1),
    ),
    null,
  );
  const next = screen(coordinator, { code });
  host.send({ type: "end-room" });
  assert.ok(next.latest("room-ended"));
  assert.equal(coordinator.rooms.size, 0);
  assert.match(
    screen(coordinator, { code }).latest("error").message,
    /Session not found/,
  );
});

test("a host changes movies without losing seats and old source messages cannot affect playback", () => {
  const first = { name: "First", size: 100 };
  const second = { name: "Second", size: 100 };
  const coordinator = createCoordinator({ now: () => 500, sharedMovie: first });
  const host = screen(coordinator, { create: true, movieUpdates: true });
  const credentials = host.latest("welcome");
  const { code } = credentials;
  const viewer = screen(coordinator, { code, movieUpdates: true });
  const prior = viewer.latest("welcome");
  const ready = {
    type: "ready",
    ready: true,
    media: { size: 100, duration: 20 },
  };
  for (const device of [host, viewer]) device.send(ready);
  host.send({ type: "command", action: "play", position: 5 });
  assert.equal(viewer.latest("state").state.playing, true);
  assert.throws(
    () => coordinator.replaceMovie(prior, second),
    /host room changed/,
  );
  coordinator.replaceMovie(credentials, second);
  assert.equal(viewer.latest("state").state.playing, false);
  assert.equal(viewer.latest("state").state.position, 0);
  assert.equal(viewer.latest("state").code, code);
  assert.deepEqual(
    viewer.latest("state").players.map((player) => [player.id, player.ready]),
    [
      [credentials.id, false],
      [prior.id, false],
    ],
  );
  assert.equal(
    coordinator.movieForStream(code, prior.sharedMovie.url.split("/").at(-1)),
    null,
  );
  const changed = viewer.latest("movie-changed");
  assert.equal(
    coordinator.movieForStream(code, changed.sharedMovie.url.split("/").at(-1)),
    second,
  );
  viewer.send(ready);
  assert.equal(host.latest("state").players[1].ready, false);
  for (const device of [host, viewer])
    device.send({ ...ready, mediaRevision: changed.mediaRevision });
  host.send({
    type: "command",
    action: "play",
    position: 0,
    mediaRevision: changed.mediaRevision,
  });
  viewer.send({ type: "buffer", mediaRevision: 0 });
  assert.equal(viewer.latest("state").state.playing, true);
});

test("live Plex reporting follows the room timeline once despite multiple screens", () => {
  let now = 500;
  const reports = [];
  const coordinator = createCoordinator({
    now: () => now,
    takeLaunchMovie: () => ({
      name: "Plex movie",
      size: 512,
      reportTimeline: (...report) => reports.push(report),
    }),
  });
  const host = screen(coordinator, { create: true, launch: "a".repeat(48) });
  const { code } = host.latest("welcome");
  const viewer = screen(coordinator, { code });
  for (const player of [host, viewer])
    player.send({ type: "ready", ready: true, media: { size: 512, duration: 60 } });
  host.send({ type: "command", action: "play", position: 5 });
  assert.deepEqual(reports, []);
  now = 1300;
  coordinator.sweep();
  now = 11300;
  coordinator.sweep();
  host.send({ type: "command", action: "pause", position: 15 });
  host.send({ type: "end-room" });
  assert.deepEqual(reports, [
    ["playing", 5000, 60000],
    ["playing", 15000, 60000],
    ["paused", 15000, 60000],
    ["stopped", 15000, 60000],
  ]);
});

test("a screen that cannot decode HEVC requests one compatible Plex stream for the room", async () => {
  const compatibilityMovie = {
    name: "Plex movie",
    size: 512,
    duration: 60,
    hls: { close() {} },
  };
  let requests = 0;
  const movie = {
    name: compatibilityMovie.name,
    size: compatibilityMovie.size,
    directPlayback: { container: "mp4", video: "hevc", audio: "aac", width: 1920, height: 1080, profile: "main" },
    async transcode() {
      requests++;
      return compatibilityMovie;
    },
  };
  const coordinator = createCoordinator({ now: () => 500, takeLaunchMovie: () => movie });
  const capabilities = { movieUpdates: true, playback: { avc: true, hevc: true, hls: true } };
  const host = screen(coordinator, { ...capabilities, create: true, launch: "a".repeat(48) });
  const before = host.latest("welcome");
  assert.equal(requests, 0);
  host.send({ type: "command", action: "seek", position: 12 });
  const viewer = screen(coordinator, { ...capabilities, code: before.code, playback: { ...capabilities.playback, hevc: false } });
  viewer.send({ type: "picture-problem" });
  await Promise.resolve();
  assert.equal(requests, 1);
  const after = host.latest("movie-changed");
  assert.equal(after.mediaRevision, 1);
  assert.equal(after.sharedMovie.delivery, "hls");
  assert.equal(viewer.latest("state").state.position, 12);
  assert.equal(viewer.latest("state").state.playing, false);
  assert.equal(coordinator.movieForStream(before.code, before.sharedMovie.url.split("/").at(-1)), null);
  assert.equal(coordinator.rooms.get(before.code).members.size, 2);

  host.send({ type: "picture-problem", mediaRevision: 1 });
  assert.equal(requests, 1);
});
