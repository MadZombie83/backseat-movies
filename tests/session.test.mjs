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
  // Children cannot stop or seek the room, even if they forge a command.
  b.send({ type: "command", action: "stop" });
  assert.match((await b.wait((m) => m.type === "error")).message, /parent/);
  a.send({ type: "command", action: "seek", position: 25 });
  const skipped = await b.wait(
    (m) => m.type === "state" && m.state.seq > playing.state.seq,
  );
  assert.equal(skipped.state.playing, true);
  assert.equal(skipped.state.position, 25);
  a.send({ type: "command", action: "stop" });
  const stopped = await b.wait(
    (m) => m.type === "state" && m.state.seq > skipped.state.seq,
  );
  assert.equal(stopped.state.position, 0);
  assert.equal(stopped.state.playing, false);
  assert.equal(stopped.state.reason, "stop");
  assert.ok(stopped.players.every((p) => p.ready), "Stop preserves preparation");
  a.send({ type: "command", action: "play", position: 0 });
  const restarted = await b.wait(
    (m) =>
      m.type === "state" &&
      m.state.seq > stopped.state.seq &&
      m.state.playing,
  );
  assert.equal(restarted.state.position, 0);
  b.send({ type: "buffer" });
  const paused = await a.wait(
    (m) =>
      m.type === "state" && m.state.seq > restarted.state.seq && !m.state.playing,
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
