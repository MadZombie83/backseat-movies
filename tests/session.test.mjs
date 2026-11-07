import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createApp } from "../src/server.mjs";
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
  assert.match((await a.wait((m) => m.type === "error")).message, /prepared/);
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
  assert.match((await a.wait((m) => m.type === "error")).message, /matching/);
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
    bufferedAheadMs: 6100,
  });
  await parent.wait((m) => m.type === "state" && m.players[0].ready === true);
  parent.send({ type: "command", action: "play", position: 0 });
  const playing = await parent.wait((m) =>
    m.type === "state" && m.state.playing === true,
  );
  assert.equal(playing.state.position, 0);
});
