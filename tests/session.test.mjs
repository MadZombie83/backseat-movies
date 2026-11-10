import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createApp, validateMobileOffer } from "../src/server.mjs";
async function client(url, hello) {
  const ws = new WebSocket(url);
  const queue = [];
  ws.on("message", (d) => queue.push(JSON.parse(d)));
  await new Promise((r) => ws.on("open", r));
  const send = (m) => ws.send(JSON.stringify({ v: 1, ...m }));
  const wait = async (predicate) => {
    for (let i = 0; i < 200; i++) {
      const j = queue.findIndex(predicate);
      if (j >= 0) return queue.splice(j, 1)[0];
      await new Promise((r) => setTimeout(r, 10));
    }
    throw Error("Timed out: " + predicate + "; " + JSON.stringify(queue));
  };
  send({ type: "hello", ...hello });
  return { ws, send, wait };
}
test("pair, enforce parent/ready/media/capacity, buffer, rejoin and validate", async (t) => {
  const app = createApp();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${app.server.address().port}`;
  const clients = [];
  t.after(() => {
    for (const c of clients) c.ws.terminate();
    app.wss.close();
    app.server.close();
  });
  const add = async (h) => {
    const c = await client(url, h);
    clients.push(c);
    return c;
  };
  const a = await add({ create: true, name: "Parent" }),
    wa = await a.wait((m) => m.type === "welcome");
  const b = await add({ code: wa.code, name: "Child" }),
    wb = await b.wait((m) => m.type === "welcome");
  b.send({ type: "command", action: "play", position: 0 });
  assert.match((await b.wait((m) => m.type === "error")).message, /parent/);
  a.send({ type: "command", action: "play", position: 0 });
  assert.match((await a.wait((m) => m.type === "error")).message, /movie not loaded/);
  for (const c of [a, b])
    c.send({ type: "ready", ready: true, media: { size: 123, duration: 100 } });
  await a.wait(
    (m) =>
      m.type === "state" &&
      m.players.length === 2 &&
      m.players.every((p) => p.ready),
  );
  a.send({ type: "command", action: "seek", position: -2 });
  assert.match((await a.wait((m) => m.type === "error")).message, /Invalid/);
  a.send({ type: "command", action: "play", position: 20 });
  const playing = await b.wait((m) => m.type === "state" && m.state.playing);
  assert.equal(playing.state.position, 20);
  b.send({ type: "buffer" });
  const paused = await a.wait(
    (m) =>
      m.type === "state" && m.state.seq > playing.state.seq && !m.state.playing,
  );
  assert.match(paused.state.reason, /buffering/);
  b.ws.close();
  await a.wait(
    (m) =>
      m.type === "state" && m.players.some((p) => p.id === wb.id && !p.online),
  );
  const rejoin = await add({ code: wa.code, token: wb.token });
  assert.equal((await rejoin.wait((m) => m.type === "welcome")).id, wb.id);
  rejoin.send({
    type: "ready",
    ready: true,
    media: { size: 999, duration: 100 },
  });
  await a.wait(
    (m) => m.type === "state" && m.players.some((p) => p.media?.size === 999),
  );
  a.send({ type: "command", action: "play", position: 0 });
  assert.match((await a.wait((m) => m.type === "error")).message, /does not match/);
  for (let i = 0; i < 2; i++) {
    const c = await add({ code: wa.code });
    await c.wait((m) => m.type === "welcome");
  }
  const fifth = await add({ code: wa.code });
  assert.match((await fifth.wait((m) => m.type === "error")).message, /four/);
  a.send({ type: "ping", t0: 42 });
  assert.equal((await a.wait((m) => m.type === "pong")).t0, 42);
  a.send({ type: "signal", to: wb.id, data: { type: "offer", sdp: "probe" } });
  assert.equal((await rejoin.wait((m) => m.type === "signal")).from, wa.id);
});


test("a brief playback-screen disconnect keeps the room playing", async (t) => {
  const app = createApp();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${app.server.address().port}`;
  const clients = [];
  t.after(() => {
    for (const c of clients) c.ws.terminate();
    app.wss.close();
    app.server.close();
  });
  const add = async (hello) => {
    const c = await client(url, hello);
    clients.push(c);
    return c;
  };
  const parent = await add({ create: true, name: "Parent" });
  const welcome = await parent.wait((m) => m.type === "welcome");
  const child = await add({ code: welcome.code, name: "Fire" });
  const childWelcome = await child.wait((m) => m.type === "welcome");
  for (const c of [parent, child])
    c.send({ type: "ready", ready: true, media: { size: 123, duration: 100 } });
  await parent.wait((m) => m.type === "state" &&
    m.players.length === 2 && m.players.every((p) => p.ready));
  parent.send({ type: "command", action: "play", position: 20 });
  const playing = await child.wait((m) => m.type === "state" && m.state.playing);
  assert.equal(playing.state.position, 20);

  child.ws.close();
  const disconnected = await parent.wait((m) =>
    m.type === "state" && m.players.some((p) => p.id === childWelcome.id && !p.online));
  assert.equal(disconnected.state.playing, true);

  const rejoin = await add({
    code: welcome.code, token: childWelcome.token, name: "Fire",
  });
  await rejoin.wait((m) => m.type === "welcome");
  const rejoined = await rejoin.wait((m) => m.type === "state");
  assert.equal(rejoined.state.playing, true);
  assert.equal(rejoined.players.some((p) => p.id === childWelcome.id && p.online), true);
});

test("room broadcasts each device's millisecond playback with server timestamps", async (t) => {
  const app = createApp();
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${app.server.address().port}`;
  const clients = [];
  t.after(() => {
    for (const c of clients) c.ws.terminate();
    app.wss.close();
    app.server.close();
  });
  const add = async (hello) => {
    const c = await client(url, hello);
    clients.push(c);
    return c;
  };
  const parent = await add({ create: true, name: "Galaxy" });
  const welcome = await parent.wait((m) => m.type === "welcome");
  const child = await add({ code: welcome.code, name: "Fire" });
  await child.wait((m) => m.type === "welcome");

  parent.send({
    type: "telemetry", positionMs: 1234567,
    rate: 1.005, paused: false, buffering: false,
    bufferedAheadMs: 52000, clockRttMs: 3.47, drift: 0.012,
    timingDelayMs: -215,
  });
  const snapshot = await child.wait((m) =>
    m.type === "state" && m.players.some(
      (p) => p.name === "Galaxy" && p.playback?.positionMs === 1234567
    ),
  );
  const sample = snapshot.players.find((p) => p.name === "Galaxy").playback;
  assert.equal(sample.positionMs, 1234567);
  assert.equal(sample.bufferedAheadMs, 52000);
  assert.equal(sample.rate, 1.005);
  assert.equal(sample.clockRttMs, 3.5);
  assert.equal(sample.timingDelayMs, -215);
  assert.ok(Number.isFinite(sample.serverAtMs));
  assert.equal(typeof sample.serverAtMs, "number");

  // Never let a connected client inject a non-finite or oversized position.
  parent.send({
    type: "telemetry", positionMs: 9999999999999,
    rate: 99, paused: false, buffering: false,
    bufferedAheadMs: -1,
  });
  const next = await child.wait((m) =>
    m.type === "state" && m.players.some((p) =>
      p.name === "Galaxy" && p.playback?.positionMs === 1234567),
  );
  assert.equal(next.players.find((p) => p.name === "Galaxy").playback.positionMs, 1234567);
  parent.ws.close();
  const disconnected = await child.wait((m) =>
    m.type === "state" &&
    m.players.some((p) => p.name === "Galaxy" && !p.online),
  );
  assert.equal(disconnected.players.find((p) => p.name === "Galaxy").playback, null);
});

test("shared source startup rejects ready clients lacking enough buffered media", async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "backseat-prebuffer-"));
  const filename = join(dir, "movie.mp4");
  writeFileSync(filename, Buffer.alloc(65536, 1));
  const app = createApp({ sharedMoviePath: filename });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${app.server.address().port}`;
  const clients = [];
  t.after(() => {
    for (const c of clients) c.ws.terminate();
    app.wss.close();
    app.server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const parent = await client(url, { create: true, name: "Parent" });
  clients.push(parent);
  await parent.wait((m) => m.type === "welcome");
  parent.send({
    type: "ready", ready: true, streaming: true,
    media: { size: 65536, duration: 60 }, positionMs: 0,
    bufferedAheadMs: 1500,
  });
  const notReady = await parent.wait((m) =>
    m.type === "state" && m.players.length === 1 &&
    m.players[0].streaming && !m.players[0].ready,
  );
  assert.equal(notReady.players[0].bufferAheadMs, 1500);
  parent.send({
    type: "ready", ready: true, streaming: true,
    media: { size: 65536, duration: 60 }, positionMs: 0,
    bufferedAheadMs: 2700,
  });
  await parent.wait((m) => m.type === "state" && m.players[0].ready === true);
  parent.send({ type: "command", action: "play", position: 0 });
  const playing = await parent.wait((m) =>
    m.type === "state" && m.state.playing === true,
  );
  assert.equal(playing.state.position, 0);
});


test("controller-only parent plays remote Android source without loading a movie", async (t) => {
  const app = createApp();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${app.server.address().port}`;
  const connected = [];
  t.after(() => {
    for (const c of connected) c.ws.terminate();
    app.wss.close(); app.server.close();
  });
  const open = async (hello) => {
    const c = await client(url, hello);
    connected.push(c);
    return c;
  };
  const parent = await open({ create: true, name: "Kubuntu", role: "controller" });
  const wp = await parent.wait((m) => m.type === "welcome");
  const galaxy = await open({ code: wp.code, name: "Galaxy", role: "controller" });
  const wg = await galaxy.wait((m) => m.type === "welcome");
  const fire = await open({ code: wp.code, name: "Fire" });
  await fire.wait((m) => m.type === "welcome");

  const mobile = { url: "http://192.168.43.1:45123/stream/" + "a".repeat(64),
    name: "Frosty.mp4", size: 1000000 };
  galaxy.send({ type: "offer-movie", movie: mobile });
  const offer = await parent.wait((m) => m.type === "movie-offer");
  assert.equal(offer.from, wg.id);
  assert.equal(offer.name, "Frosty.mp4");
  assert.equal(offer.device, "Galaxy");

  // The parent must approve; offers cannot replace a family's movie.
  parent.send({ type: "approve-movie", from: wg.id });
  const shared = await fire.wait((m) =>
    m.type === "state" && m.sharedMovie?.url === mobile.url);
  assert.equal(shared.state.playing, false);
  assert.equal(shared.players.find((p) => p.id === wp.id).role, "controller");
  assert.equal(shared.players.find((p) => p.id === wg.id).role, "controller");

  // Neither the laptop parent nor the Galaxy source ever selects/decodes video.
  fire.send({ type: "ready", ready: true, streaming: true,
    media: { size: mobile.size, duration: 120 },
    positionMs: 0, bufferedAheadMs: 2700 });
  await parent.wait((m) => m.type === "state" &&
    m.players.some((p) => p.name === "Fire" && p.ready));
  parent.send({ type: "command", action: "play", position: 0 });
  const playing = await fire.wait((m) =>
    m.type === "state" && m.state.playing === true);
  assert.equal(playing.state.position, 0);

  parent.send({ type: "ready", ready: false, media: null });
  const stillPlaying = await parent.wait((m) =>
    m.type === "state" && m.state.seq === playing.state.seq);
  assert.equal(stillPlaying.state.playing, true);

  // If the source disappears, stop the room and revoke its URL.
  galaxy.ws.close();
  const revoked = await parent.wait((m) => m.type === "state" &&
    m.state.reason.includes("Shared movie source disconnected"));
  assert.equal(revoked.sharedMovie, null);
  assert.equal(revoked.state.playing, false);
});

test("mobile offers validate only local random-token video URLs", () => {
  assert.equal(validateMobileOffer({
    url: "https://example.com/video.mp4", name: "x", size: 12 }), null);
  assert.equal(validateMobileOffer({
    url: "http://8.8.8.8:8788/stream/" + "a".repeat(64), name: "x", size: 12 }), null);
  assert.equal(validateMobileOffer({
    url: "http://192.168.1.1:8788/stream/../../../foo", name: "x", size: 12 }), null);
  assert.equal(validateMobileOffer({
    url: "http://192.168.1.1:8788/stream/" + "a".repeat(64),
    name: "movie.mp4", size: 12 }).name, "movie.mp4");
});

test("desktop picker changes movie source for joined playback screens", async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(join(tmpdir(), "backseat-share-movie-"));
  const filename = join(dir, "frosty.mp4");
  writeFileSync(filename, Buffer.alloc(5000));
  const app = createApp();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  t.after(() => { app.wss.clients.forEach((ws) => ws.terminate());
    app.wss.close(); app.server.close();
    rmSync(dir, { recursive: true, force: true }); });
  const parent = await client(`ws://127.0.0.1:${app.server.address().port}`,
    { create: true, name: "Laptop", role: "controller" });
  const welcome = await parent.wait((m) => m.type === "welcome");
  assert.equal(welcome.sharedMovie, null);
  const selected = app.setSharedMovie(filename);
  assert.equal(selected.name, "frosty.mp4");
  const changed = await parent.wait((m) =>
    m.type === "state" && m.sharedMovie?.name === "frosty.mp4");
  assert.equal(changed.sharedMovie.size, 5000);
  assert.match(changed.sharedMovie.url, /\/stream\//);
  assert.equal(changed.players[0].role, "controller");
});

test("token rejoin adopts the client's current playback role", async (t) => {
  const app = createApp();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${app.server.address().port}`;
  const clients = [];
  t.after(() => {
    for (const c of clients) c.ws.terminate();
    app.wss.close();
    app.server.close();
  });
  const add = async (hello) => {
    const c = await client(url, hello);
    clients.push(c);
    return c;
  };
  const parent = await add({ create: true, name: "Kubuntu", role: "controller" });
  const wp = await parent.wait((m) => m.type === "welcome");
  const fire = await add({ code: wp.code, name: "Fire" });
  const wf = await fire.wait((m) => m.type === "welcome");
  assert.equal(wf.role, "play");

  fire.ws.close();
  await parent.wait((m) => m.type === "state" &&
    m.players.some((p) => p.id === wf.id && !p.online));

  const controller = await add({
    code: wp.code, token: wf.token, name: "Fire", role: "controller",
  });
  assert.equal(
    (await controller.wait((m) => m.type === "welcome")).role,
    "controller",
  );
  const asController = await parent.wait((m) => m.type === "state" &&
    m.players.some((p) => p.id === wf.id && p.role === "controller"));
  assert.equal(asController.players.find((p) => p.id === wf.id).ready, true);

  controller.ws.close();
  await parent.wait((m) => m.type === "state" &&
    m.players.some((p) => p.id === wf.id && !p.online));

  const play = await add({
    code: wp.code, token: wf.token, name: "Fire", role: "play",
  });
  assert.equal((await play.wait((m) => m.type === "welcome")).role, "play");
  await parent.wait((m) => m.type === "state" &&
    m.players.some((p) => p.id === wf.id && p.role === "play" && !p.ready));
});

test("zero-duration media cannot satisfy startup readiness", async (t) => {
  const app = createApp();
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  const url = `ws://127.0.0.1:${app.server.address().port}`;
  const clients = [];
  t.after(() => {
    for (const c of clients) c.ws.terminate();
    app.wss.close();
    app.server.close();
  });
  const fire = await client(url, { create: true, name: "Fire" });
  clients.push(fire);
  await fire.wait((m) => m.type === "welcome");
  fire.send({
    type: "ready", ready: true, streaming: true,
    media: { size: 123, duration: 0 }, positionMs: 0,
    bufferedAheadMs: 3000,
  });
  const invalid = await fire.wait((m) => m.type === "state" &&
    m.players.length === 1 && m.players[0].streaming === true);
  assert.equal(invalid.players[0].ready, false);
  assert.equal(invalid.players[0].media, null);

  fire.send({
    type: "ready", ready: true, streaming: true,
    media: { size: 123, duration: 60 }, positionMs: 0,
    bufferedAheadMs: 3000,
  });
  await fire.wait((m) => m.type === "state" && m.players[0].ready === true);
});

test("parent can resume remaining screens after explicitly removing an offline player", async (t) => {
  const app = createApp();
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${app.server.address().port}`;
  const parent = await client(url, { create: true, name: "Kubuntu" });
  const welcome = await parent.wait((m) => m.type === "welcome");
  const fire = await client(url, { code: welcome.code, name: "Fire Dad" });
  const fireWelcome = await fire.wait((m) => m.type === "welcome");
  t.after(() => {
    parent.ws.terminate(); fire.ws.terminate();
    app.wss.close(); app.server.close();
  });
  for (const c of [parent, fire])
    c.send({ type: "ready", ready: true,
      media: { size: 888, duration: 120 } });
  await parent.wait((m) => m.type === "state" &&
    m.players.length === 2 && m.players.every((p) => p.ready));

  fire.ws.close();
  await parent.wait((m) => m.type === "state" &&
    m.players.some((p) => p.name === "Fire Dad" && !p.online));

  parent.send({ type: "command", action: "play", position: 30 });
  const rejected = await parent.wait((m) => m.type === "error" &&
    m.message.startsWith("Cannot resume:"));
  assert.match(rejected.message, /Fire Dad: disconnected/);

  parent.send({ type: "remove-offline", to: fireWelcome.id });
  await parent.wait((m) => m.type === "state" &&
    m.players.length === 1 && m.players[0].name === "Kubuntu");
  parent.send({ type: "command", action: "play", position: 30 });
  const resumed = await parent.wait((m) => m.type === "state" && m.state.playing);
  assert.equal(resumed.state.position, 30);
});

test("restart rejection names an underbuffered screen, and accepts recovery telemetry", async (t) => {
  const app = createApp();
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const parent = await client(`ws://127.0.0.1:${app.server.address().port}`,
    { create: true, name: "Kubuntu", role: "controller" });
  const welcome = await parent.wait((m) => m.type === "welcome");
  const player = await client(`ws://127.0.0.1:${app.server.address().port}`,
    { code: welcome.code, name: "Fire Mom" });
  t.after(() => {
    parent.ws.terminate(); player.ws.terminate();
    app.wss.close(); app.server.close();
  });
  player.send({ type: "ready", ready: true, streaming: true,
    media: { size: 1234, duration: 120 },
    positionMs: 30000, bufferedAheadMs: 2700 });
  await parent.wait((m) => m.type === "state" &&
    m.players.some((p) => p.name === "Fire Mom" && p.ready));
  player.send({ type: "telemetry", positionMs: 30000, rate: 1,
    paused: true, buffering: false, bufferedAheadMs: 400 });
  await parent.wait((m) => m.type === "state" &&
    m.players.some((p) => p.name === "Fire Mom" && p.bufferAheadMs === 400));
  parent.send({ type: "command", action: "play", position: 30 });
  const blocked = await parent.wait((m) => m.type === "error" &&
    m.message.startsWith("Cannot resume:"));
  assert.match(blocked.message, /Fire Mom: buffered 0\.4s/);

  player.send({ type: "telemetry", positionMs: 30000, rate: 1,
    paused: true, buffering: false, bufferedAheadMs: 2700 });
  await parent.wait((m) => m.type === "state" &&
    m.players.some((p) => p.name === "Fire Mom" && p.bufferAheadMs === 2700));
  parent.send({ type: "command", action: "play", position: 30 });
  const playing = await parent.wait((m) => m.type === "state" && m.state.playing);
  assert.equal(playing.state.position, 30);
});
