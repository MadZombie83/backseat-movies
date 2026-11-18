import test from "node:test";
import assert from "node:assert/strict";
import { createPlexHls } from "../desktop/plex-hls.mjs";
import { createApp } from "../server/server.mjs";

const universal = "/video/:/transcode/universal/";
const origin = "https://plex.example";
const session = "fixture-session";

test("Plex conversion uses one H.264/AAC session and returns playlist and media through room authorization", async (t) => {
  async function request(path, options) {
    const url = new URL(path, origin);
    assert.equal(options.headers["X-Plex-Session-Identifier"], session);
    switch (url.pathname) {
      case universal + "start.m3u8":
        assert.equal(url.searchParams.get("session"), session);
        assert.equal(url.searchParams.get("path"), "/library/metadata/3");
        assert.equal(url.searchParams.get("mediaIndex"), "1");
        assert.equal(url.searchParams.get("directPlay"), "0");
        assert.equal(url.searchParams.get("directStream"), "0");
        assert.equal(url.searchParams.get("videoResolution"), "1280x720");
        assert.match(
          url.searchParams.get("X-Plex-Client-Profile-Extra"),
          /videoCodec=h264&audioCodec=aac/,
        );
        return new Response(
          "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3000000\nsession/fixture/base/index.m3u8?X-Plex-Token=SECRET",
        );
      case universal + "session/fixture/base/index.m3u8":
        assert.equal(url.searchParams.has("X-Plex-Token"), false);
        return new Response("#EXTM3U\n#EXTINF:4,\n0.ts\n#EXT-X-ENDLIST");
      case universal + "session/fixture/base/0.ts":
        return new Response("transport stream", {
          headers: { "content-type": "video/mp2t" },
        });
      default:
        assert.fail("Unexpected request " + path);
    }
  }
  const hls = await createPlexHls({
    request,
    origin,
    movieId: "3",
    mediaIndex: 1,
    session,
    signal: new AbortController().signal,
  });
  const { server, wss } = createApp({
    takeLaunchMovie: () => ({ name: "Test", size: 123, duration: 4, hls }),
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    for (const peer of wss.clients) peer.terminate();
    server.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const ws = new WebSocket(base.replace("http:", "ws:"));
  await new Promise((resolve) =>
    ws.addEventListener("open", resolve, { once: true }),
  );
  const welcome = new Promise((resolve) =>
    ws.addEventListener("message", ({ data }) => resolve(JSON.parse(data)), {
      once: true,
    }),
  );
  ws.send(
    JSON.stringify({
      v: 1,
      type: "hello",
      create: true,
      launch: "a".repeat(48),
      movieUpdates: true,
      playback: { avc: true, hls: true },
    }),
  );
  const movie = (await welcome).sharedMovie;
  const root = new URL(movie.url, base);
  const master = await (await fetch(root)).text();
  assert.doesNotMatch(master, /plex\.example|SECRET|fixture/);
  const media = await (
    await fetch(new URL(master.split("\n").at(-1), root))
  ).text();
  const segment = new URL(media.split("\n")[2], root);
  assert.equal(await (await fetch(segment)).text(), "transport stream");
  assert.equal(
    (await fetch(segment.href.replace(/[a-f0-9]{48}/, "0".repeat(48)))).status,
    404,
  );
  assert.equal((await fetch(new URL("99999", root))).status, 404);
});

test("a Plex playlist cannot redirect requests to another origin or Plex resource", async () => {
  for (const uri of ["https://other.example/a.ts", "/library/metadata/3"]) {
    const request = async () => new Response("#EXTM3U\n" + uri);
    await assert.rejects(
      createPlexHls({
        request,
        origin,
        movieId: "3",
        mediaIndex: 0,
        session,
        signal: new AbortController().signal,
      }),
      /unsupported playlist address/,
    );
  }
});
