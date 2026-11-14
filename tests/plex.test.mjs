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
