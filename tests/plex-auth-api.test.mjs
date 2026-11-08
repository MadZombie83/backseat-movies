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

test("parent signs in to Plex, then any joined screen can choose a movie", async (t) => {
  let signedIn = false;
  const plex = {
    libraries: async () => [{ id: "1", title: "Movies" }],
    movies: async () => [{ ratingKey: "7", title: "Frosty", year: 1998 }],
    movie: async (ratingKey) => ({
      ratingKey,
      name: "Frosty (1998).mp4",
      size: 42,
      duration: 60,
      streamPath: "/library/parts/7/frosty.mp4",
      contentType: "video/mp4",
    }),
  };
  const auth = {
    status: () => ({ configured: signedIn, pending: !signedIn }),
    start: async () => ({
      configured: false,
      pending: true,
      code: "ABCD",
      authUrl: "https://app.plex.tv/auth#?clientID=client&code=ABCD",
    }),
    poll: async () => {
      signedIn = true;
      return { configured: true, pending: false };
    },
    cancel: () => ({ configured: signedIn, pending: false }),
    get client() {
      return signedIn ? plex : null;
    },
  };
  const app = createApp({ plexAuth: auth });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const root = `http://127.0.0.1:${app.server.address().port}`;
  const sockets = [];
  t.after(() => {
    for (const socket of sockets) socket.terminate();
    app.wss.close();
    app.server.close();
  });

  const parent = await client(root.replace("http", "ws"), {
    create: true,
    name: "Parent",
  });
  sockets.push(parent.ws);
  const parentWelcome = await parent.wait((message) => message.type === "welcome");
  const child = await client(root.replace("http", "ws"), {
    code: parentWelcome.code,
    name: "Fire",
  });
  sockets.push(child.ws);
  const childWelcome = await child.wait((message) => message.type === "welcome");

  const post = (path, token, extra = {}) => fetch(root + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: root },
    body: JSON.stringify({ room: parentWelcome.code, token, ...extra }),
  });

  const childStart = await post("/api/plex/auth/start", childWelcome.token);
  assert.equal(childStart.status, 403);
  const started = await post("/api/plex/auth/start", parentWelcome.token);
  assert.equal(started.status, 200);
  assert.deepEqual(await started.json(), {
    configured: false,
    pending: true,
    code: "ABCD",
    authUrl: "https://app.plex.tv/auth#?clientID=client&code=ABCD",
  });

  const completed = await post("/api/plex/auth/status", parentWelcome.token);
  assert.equal(completed.status, 200);
  assert.deepEqual(await completed.json(), { configured: true, pending: false });
  const status = await fetch(root + "/api/plex/status");
  assert.deepEqual(await status.json(), { configured: true });

  const selected = await post("/api/plex/select", childWelcome.token, { ratingKey: "7" });
  assert.equal(selected.status, 200);
  const shared = await child.wait((message) =>
    message.type === "state" && message.sharedMovie?.provider === "plex",
  );
  assert.equal(shared.sharedMovie.name, "Frosty (1998).mp4");
  assert.equal(JSON.stringify(shared).includes("app.plex.tv"), false);
});
