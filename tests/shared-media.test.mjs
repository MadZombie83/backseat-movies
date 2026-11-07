import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { createApp } from "../src/server.mjs";
import { openSharedMovie, parseMovieRange } from "../src/shared-media.mjs";

test("single-range parser clamps, validates and handles suffixes", () => {
  assert.deepEqual(parseMovieRange(undefined, 100), { start: 0, end: 99, status: 200 });
  assert.deepEqual(parseMovieRange("bytes=10-19", 100), { start: 10, end: 19, status: 206 });
  assert.deepEqual(parseMovieRange("bytes=99-", 100), { start: 99, end: 99, status: 206 });
  assert.deepEqual(parseMovieRange("bytes=90-999", 100), { start: 90, end: 99, status: 206 });
  assert.deepEqual(parseMovieRange("bytes=-15", 100), { start: 85, end: 99, status: 206 });
  assert.deepEqual(parseMovieRange("bytes=-999", 100), { start: 0, end: 99, status: 206 });
  for (const bad of ["bytes=100-", "bytes=99-10", "bytes=-0", "bytes=-", "bytes=0-2,4-6", "items=0-2", "bytes=9999999999999999999999-", "bytes=wat-12"])
    assert.equal(parseMovieRange(bad, 100), null, bad);
  assert.equal(parseMovieRange(undefined, 0), null);
});

test("movie source only allows explicit regular nonempty file", () => {
  const dir = mkdtempSync(join(tmpdir(), "backseat-source-"));
  try {
    assert.equal(openSharedMovie(null), null);
    assert.throws(() => openSharedMovie(dir), /regular file/);
    const empty = join(dir, "empty.mp4");
    writeFileSync(empty, "");
    assert.throws(() => openSharedMovie(empty), /nonempty/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("companion shares one movie to approved room players via byte ranges", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "backseat-stream-"));
  const filename = join(dir, "shared.mp4");
  const bytes = Buffer.from(Array.from({ length: 131072 }, (_, i) => i % 251));
  writeFileSync(filename, bytes);
  const app = createApp({ sharedMoviePath: filename });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const root = `http://127.0.0.1:${app.server.address().port}`;
  const sockets = [];
  t.after(() => {
    for (const ws of sockets) ws.terminate();
    app.wss.close();
    app.server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  async function pair(hello) {
    const ws = new WebSocket(root.replace("http", "ws"));
    sockets.push(ws);
    await new Promise((resolve) => ws.once("open", resolve));
    const welcome = new Promise((resolve) => {
      ws.on("message", (data) => {
        const message = JSON.parse(data);
        if (message.type === "welcome") resolve(message);
      });
    });
    ws.send(JSON.stringify({ v: 1, type: "hello", ...hello }));
    return { ws, info: await welcome };
  }
  const owner = await pair({ create: true, name: "Parent" });
  const child = await pair({ code: owner.info.code, name: "Fire tablet" });
  assert.ok(owner.info.sharedMovie.url.startsWith("/stream/"));
  assert.notEqual(owner.info.sharedMovie.url, child.info.sharedMovie.url);
  assert.equal(owner.info.sharedMovie.name, "shared.mp4");
  assert.equal(child.info.sharedMovie.size, bytes.length);
  const url = root + child.info.sharedMovie.url;

  const first = await fetch(url);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("accept-ranges"), "bytes");
  assert.equal(first.headers.get("content-type"), "video/mp4");
  assert.equal(first.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await first.arrayBuffer()), bytes);

  const partial = await fetch(url, { headers: { Range: "bytes=32-47" } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get("content-range"), `bytes 32-47/${bytes.length}`);
  assert.equal(partial.headers.get("content-length"), "16");
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), bytes.subarray(32, 48));

  const suffix = await fetch(url, { headers: { Range: "bytes=-5" } });
  assert.equal(suffix.status, 206);
  assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), bytes.subarray(-5));

  const openEnd = await fetch(url, { headers: { Range: "bytes=131070-" } });
  assert.equal(openEnd.status, 206);
  assert.deepEqual(Buffer.from(await openEnd.arrayBuffer()), bytes.subarray(131070));

  const head = await fetch(url, { method: "HEAD", headers: { Range: "bytes=10-19" } });
  assert.equal(head.status, 206);
  assert.equal(head.headers.get("content-length"), "10");
  assert.equal((await head.arrayBuffer()).byteLength, 0);

  for (const invalid of ["bytes=999999-", "bytes=40-20", "bytes=0-1,20-21"]) {
    const result = await fetch(url, { headers: { Range: invalid } });
    assert.equal(result.status, 416, invalid);
    assert.equal(result.headers.get("content-range"), `bytes */${bytes.length}`);
  }
  const forbidden = await fetch(root + "/stream/" + owner.info.code + "/bad-token");
  assert.equal(forbidden.status, 404);
  const missing = await fetch(root + "/stream/not-a-room/" + child.info.sharedMovie.url.split("/").at(-1));
  assert.equal(missing.status, 404);
  const post = await fetch(url, { method: "POST" });
  assert.equal(post.status, 405);

  // A rejoined device must receive a new short-lived media capability.
  // The old URL must stop authorizing fresh requests immediately.
  const renewed = await pair({
    code: owner.info.code,
    token: child.info.token,
    name: "Fire tablet reconnected",
  });
  assert.equal(renewed.info.id, child.info.id);
  assert.notEqual(renewed.info.sharedMovie.url, child.info.sharedMovie.url);
  assert.equal((await fetch(url)).status, 404);
  const renewedGet = await fetch(root + renewed.info.sharedMovie.url, {
    headers: { Range: "bytes=0-3" },
  });
  assert.equal(renewedGet.status, 206);
  assert.deepEqual(Buffer.from(await renewedGet.arrayBuffer()), bytes.subarray(0, 4));

  // The server must not return bytes from a different file after a mutation.
  writeFileSync(filename, Buffer.from("changed"));
  const stale = await fetch(root + renewed.info.sharedMovie.url);
  assert.equal(stale.status, 409);
});
