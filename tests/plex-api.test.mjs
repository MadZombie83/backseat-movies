import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createApp } from "../src/server.mjs";

async function client(url, hello) {
  const ws = new WebSocket(url);
  const queue = [];
  ws.on("message", (data) => queue.push(JSON.parse(data)));
  await new Promise((resolve) => ws.on("open", resolve));
  ws.send(JSON.stringify({ v: 1, type: "hello", ...hello }));
  const wait = async (predicate) => {
    for (let i = 0; i < 200; i++) {
      const index = queue.findIndex(predicate);
      if (index >= 0) return queue.splice(index, 1)[0];
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("Timed out waiting for " + predicate + "; " + JSON.stringify(queue));
  };
  return { ws, wait };
}

test("any joined screen can select a Plex movie and clients receive only a scoped stream URL", async (t) => {
  const streamed = [];
  const plex = {
    libraries: async () => [{ id: "1", title: "Movies" }],
    movies: async (section) => section === "1"
      ? [{ ratingKey: "42", title: "Frosty", year: 1998, duration: 120000 }]
      : [],
    movie: async (ratingKey) => ({
      ratingKey,
      name: "Frosty (1998).mp4",
      size: 11,
      duration: 120,
      streamPath: "/library/parts/42/frosty.mp4",
      contentType: "video/mp4",
    }),
    stream: async (path, { range, method }) => {
      streamed.push({ path, range, method });
      return new Response(method === "HEAD" ? null : Buffer.from("hello plex!"), {
        status: range ? 206 : 200,
        headers: {
          "Content-Type": "video/mp4",
          "Content-Range": range ? `bytes 0-10/11` : "",
          "Content-Length": "11",
          "Accept-Ranges": "bytes",
        },
      });
    },
  };
  const app = createApp({ plex });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const root = `http://127.0.0.1:${app.server.address().port}`;
  const sockets = [];
  t.after(() => {
    for (const socket of sockets) socket.terminate();
    app.wss.close();
    app.server.close();
  });

  const parent = await client(root.replace("http", "ws"), { create: true, name: "Parent" });
  sockets.push(parent.ws);
  const parentWelcome = await parent.wait((message) => message.type === "welcome");
  const child = await client(root.replace("http", "ws"), {
    code: parentWelcome.code, name: "Fire",
  });
  sockets.push(child.ws);
  const childWelcome = await child.wait((message) => message.type === "welcome");

  const status = await fetch(`${root}/api/plex/status`);
  assert.deepEqual(await status.json(), { configured: true });
  const libraries = await fetch(`${root}/api/plex/libraries`);
  assert.deepEqual(await libraries.json(), { libraries: [{ id: "1", title: "Movies" }] });
  const movies = await fetch(`${root}/api/plex/libraries/1/movies`);
  assert.deepEqual((await movies.json()).movies[0].title, "Frosty");

  const unjoined = await fetch(`${root}/api/plex/select`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: root },
    body: JSON.stringify({
      room: parentWelcome.code, token: "not-a-room-token", ratingKey: "42",
    }),
  });
  assert.equal(unjoined.status, 403);

  const selected = await fetch(`${root}/api/plex/select`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: root },
    body: JSON.stringify({
      room: parentWelcome.code, token: childWelcome.token, ratingKey: "42",
    }),
  });
  assert.equal(selected.status, 200);
  assert.deepEqual(await selected.json(), {
    movie: { name: "Frosty (1998).mp4", size: 11 },
  });
  const shared = await child.wait((message) =>
    message.type === "state" && message.sharedMovie?.provider === "plex",
  );
  assert.equal(shared.sharedMovie.name, "Frosty (1998).mp4");
  assert.match(shared.sharedMovie.url, /^\/plex-stream\/\d{6}\/[a-f0-9]{48}$/);
  assert.equal(JSON.stringify(shared).includes("server-secret"), false);

  const streamedResponse = await fetch(root + shared.sharedMovie.url, {
    headers: { Range: "bytes=0-10" },
  });
  assert.equal(streamedResponse.status, 206);
  assert.equal(await streamedResponse.text(), "hello plex!");
  assert.equal(streamed.at(-1).path, "/library/parts/42/frosty.mp4");
  assert.equal(streamed.at(-1).range, "bytes=0-10");
});
