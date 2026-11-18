import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPlexClient, plexDownloads } from "../desktop/plex.mjs";

function fakePlex(movieResponse) {
  const bytes = Buffer.from("test movie");
  return createPlexClient(
    "http://127.0.0.1:32400",
    "test-token",
    async (url, options) => {
      assert.equal(url.origin, "http://127.0.0.1:32400");
      assert.equal(options.headers["X-Plex-Token"], "test-token");
      assert.equal(options.redirect, "error");
      const json = (data) => Response.json({ MediaContainer: data });
      switch (url.pathname) {
        case "/library/sections/all":
          return json({
            Directory: [
              { type: "movie", key: "1", title: "Family" },
              { type: "show", key: "2" },
            ],
          });
        case "/library/sections/1/all":
          assert.equal(options.headers["X-Plex-Container-Size"], "50");
          return json({
            totalSize: 5,
            Metadata: [{ type: "movie", ratingKey: "3", title: "Movie" }],
          });
        case "/library/metadata/3":
          return json({
            Metadata: [
              {
                type: "movie",
                ratingKey: "3",
                title: "Movie",
                Media: [
                  {
                    container: "mkv",
                    Part: [
                      {
                        key: "/library/parts/1/9/file.mkv",
                        size: bytes.length,
                      },
                    ],
                  },
                  {
                    container: "mp4",
                    videoCodec: "h264",
                    audioCodec: "aac",
                    Part: [
                      {
                        key: "/library/parts/2/9/file.mp4",
                        size: bytes.length,
                      },
                    ],
                  },
                ],
              },
            ],
          });
        case "/library/parts/2/9/file.mp4":
          assert.equal(url.search, "?download=1");
          return movieResponse
            ? movieResponse()
            : new Response(bytes, { headers: { "Content-Type": "video/mp4" } });
        default:
          assert.fail("Unexpected Plex request " + url.pathname);
      }
    },
  );
}

test("browse personal Plex movie libraries and save a complete file for offline hosting", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "backseat-plex-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const plex = fakePlex();
  assert.deepEqual(await plex.libraries(), [{ id: "1", title: "Family" }]);
  const page = await plex.movies("1", 0);
  assert.equal(page.movies[0].title, "Movie");
  assert.equal(page.next, 1);
  const name = await plex.download(
    "3",
    folder,
    new AbortController().signal,
    () => {},
  );
  assert.match(name, /\.mp4$/);
  assert.deepEqual(await plexDownloads(folder), [{ id: name, title: "Movie" }]);
  assert.equal(await readFile(join(folder, name), "utf8"), "test movie");
});

test("leave no saved file when Plex denies or truncates a download", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "backseat-plex-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const download = (response) =>
    fakePlex(response).download(
      "3",
      folder,
      new AbortController().signal,
      () => {},
    );
  await assert.rejects(
    download(() => new Response(null, { status: 403 })),
    /denied the download/,
  );
  await assert.rejects(
    download(() => new Response(Buffer.from("short"))),
    /incomplete/,
  );
  assert.deepEqual(await readdir(folder), []);
  assert.throws(() => createPlexClient("http://example.com", "token"), /HTTPS/);
});

test("cancelling a Plex transfer discards partial bytes", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "backseat-plex-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const job = new AbortController();
  const plex = fakePlex(
    () =>
      new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(new Uint8Array([1, 2, 3]));
          },
        }),
      ),
  );
  await assert.rejects(
    plex.download("3", folder, job.signal, () => job.abort()),
    { name: "AbortError" },
  );
  assert.deepEqual(await readdir(folder), []);
});

test("a Plex stream serves authenticated room ranges without downloading a file", async (t) => {
  const { createApp } = await import("../server/server.mjs");
  const timeline = [];
  const upstream = createPlexClient(
    "https://plex.example",
    "private-test-token",
    async (url, options) => {
      if (url.pathname.startsWith("/library/metadata/")) {
        return Response.json({
          MediaContainer: {
            Metadata: [
              {
                type: "movie",
                ratingKey: "3",
                title: "Film",
                Media: [
                  {
                    container: "mp4",
                    Part: [{ key: "/library/parts/1/1/file.mp4", size: 10 }],
                  },
                ],
              },
            ],
          },
        });
      }
      if (url.pathname === "/:/timeline") {
        assert.equal(options.method, "POST");
        assert.equal(options.headers["X-Plex-Token"], "private-test-token");
        assert.equal(options.headers["X-Plex-Client-Identifier"], "fixture-client");
        timeline.push([options.headers["X-Plex-Session-Identifier"], Object.fromEntries(url.searchParams)]);
        return Response.json({});
      }
      assert.equal(url.search, "");
      assert.equal(options.headers["X-Plex-Token"], "private-test-token");
      const [, first, last] = /^bytes=(\d+)-(\d+)$/.exec(options.headers.Range);
      return new Response("0123456789".slice(+first, +last + 1), {
        status: 206,
        headers: { "Content-Range": `bytes ${first}-${last}/10` },
      });
    },
    "fixture-client",
  );
  const movie = await upstream.streamMovie("3", new AbortController().signal);
  await movie.reportTimeline("playing", 1250, 30000);
  await movie.reportTimeline("stopped", 2250, 30000);
  assert.match(timeline[0][0], /^[a-f0-9-]{36}$/);
  assert.equal(timeline[0][0], timeline[1][0]);
  assert.deepEqual(timeline[0][1], {
    ratingKey: "3",
    key: "/library/metadata/3",
    identifier: "com.plexapp.plugins.library",
    state: "playing",
    time: "1250",
    duration: "30000",
  });
  assert.equal(timeline[1][1].state, "stopped");
  const { server, wss } = createApp({ takeLaunchMovie: () => movie });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    for (const peer of wss.clients) peer.terminate();
    server.close();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const socket = new WebSocket(origin.replace("http:", "ws:"));
  await new Promise((resolve) =>
    socket.addEventListener("open", resolve, { once: true }),
  );
  const welcome = new Promise((resolve) =>
    socket.addEventListener(
      "message",
      ({ data }) => resolve(JSON.parse(data)),
      { once: true },
    ),
  );
  socket.send(
    JSON.stringify({
      v: 1,
      type: "hello",
      create: true,
      launch: "a".repeat(48),
    }),
  );
  const message = await welcome;
  assert.equal(message.type, "welcome");
  assert.doesNotMatch(
    JSON.stringify(message),
    /private-test-token|plex\.example/,
  );
  const response = await fetch(origin + message.sharedMovie.url, {
    headers: { Range: "bytes=3-6" },
  });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-range"), "bytes 3-6/10");
  assert.equal(await response.text(), "3456");
  assert.equal(
    (
      await fetch(
        origin +
          message.sharedMovie.url.replace(/[a-f0-9]{48}$/, "0".repeat(48)),
      )
    ).status,
    404,
  );
});
