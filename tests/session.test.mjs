import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { createApp } from "../src/server.mjs";
async function start(t, options) {
  const app = createApp(options);
  const clients = [];
  t.after(async () => {
    for (const c of clients) c.ws.terminate();
    app.wss.close();
    if (app.server.listening)
      await new Promise((resolve) => app.server.close(resolve));
  });
  await new Promise((resolve, reject) => {
    app.server.once("error", reject);
    app.server.listen(0, "127.0.0.1", resolve);
  });
  const host = `127.0.0.1:${app.server.address().port}`;
  const add = async (hello) => {
    const c = await client(`ws://${host}`, hello);
    clients.push(c);
    return c;
  };
  return { add, root: `http://${host}` };
}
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
  const { add } = await start(t);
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
  rejoin.send({ type: "remove-screen", id: wa.id });
  assert.match(
    (await rejoin.wait((m) => m.type === "error")).message,
    /parent/,
  );
  a.send({ type: "remove-screen", id: wb.id });
  assert.match(
    (await a.wait((m) => m.type === "error")).message,
    /disconnected/,
  );
  rejoin.ws.close();
  await a.wait((m) => m.players?.some((p) => p.id === wb.id && !p.online));
  a.send({ type: "remove-screen", id: wb.id });
  await a.wait(
    (m) => m.players?.length === 3 && m.players.every((p) => p.id !== wb.id),
  );
  const removed = await add({ code: wa.code, token: wb.token });
  assert.match(
    (await removed.wait((m) => m.type === "error")).message,
    /expired/,
  );
});

test("serve authorized byte ranges and replace stream access on rejoin", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "backseat-stream-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = join(directory, "movie.mp4");
  const bytes = Buffer.from("0123456789");
  writeFileSync(filename, bytes);
  const { add, root } = await start(t, { sharedMoviePath: filename });
  const welcome = (screen) => screen.wait((m) => m.type === "welcome");
  const parent = await add({ create: true });
  const room = await welcome(parent);
  const viewer = await add({ code: room.code });
  const member = await welcome(viewer);
  const other = await welcome(await add({ create: true }));
  assert.equal(member.sharedMovie.name, "movie.mp4");
  assert.equal(member.sharedMovie.size, bytes.length);
  assert.notEqual(room.sharedMovie.url, member.sharedMovie.url);
  const url = root + member.sharedMovie.url;
  const crossed = url.replace(
    `/stream/${room.code}/`,
    `/stream/${other.code}/`,
  );
  assert.equal((await fetch(crossed)).status, 404);
  const part = await fetch(url, { headers: { Range: "bytes=2-4" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 2-4/10");
  assert.equal(await part.text(), "234");
  const head = await fetch(url, {
    method: "HEAD",
    headers: { Range: "bytes=-2" },
  });
  assert.equal(head.status, 206);
  assert.equal(head.headers.get("content-length"), "2");
  assert.equal(await head.text(), "");
  const invalid = await fetch(url, { headers: { Range: "bytes=10-" } });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get("content-range"), "bytes */10");
  const replacement = await welcome(
    await add({ code: room.code, token: member.token }),
  );
  assert.equal(replacement.id, member.id);
  assert.equal((await fetch(url)).status, 404);
  const active = root + replacement.sharedMovie.url;
  assert.equal(await (await fetch(active)).text(), bytes.toString());
  writeFileSync(filename, "replaced");
  assert.equal((await fetch(active)).status, 409);
});
