import test from "node:test";
import assert from "node:assert/strict";
import {
  createPlexClient,
  mapPlexLibraries,
  mapPlexMovies,
  movieFromMetadata,
  normalizePlexBase,
  plexConfigFromEnv,
} from "../src/plex.mjs";

test("Plex origin and environment configuration reject paths and missing secrets", () => {
  assert.equal(normalizePlexBase("http://192.168.1.20:32400/"), "http://192.168.1.20:32400");
  assert.equal(normalizePlexBase("https://plex.example"), "https://plex.example");
  for (const bad of [
    "http://192.168.1.20:32400/library",
    "http://user:pass@192.168.1.20:32400",
    "ftp://192.168.1.20:32400",
    "not a url",
  ])
    assert.equal(normalizePlexBase(bad), null, bad);
  assert.equal(
    plexConfigFromEnv({ PLEX_URL: "http://192.168.1.20:32400", PLEX_TOKEN: "secret" })
      .baseUrl,
    "http://192.168.1.20:32400",
  );
  assert.equal(plexConfigFromEnv({ PLEX_URL: "http://192.168.1.20:32400" }), null);
});

test("Plex library and movie mapping keeps only movie records", () => {
  const libraries = mapPlexLibraries({
    MediaContainer: {
      Directory: [
        { key: "1", title: "Movies", type: "movie" },
        { key: "2", title: "TV", type: "show" },
      ],
    },
  });
  assert.deepEqual(libraries, [{ id: "1", title: "Movies" }]);
  const movies = mapPlexMovies({
    MediaContainer: {
      Metadata: [
        { ratingKey: "42", title: "Frosty", year: 1998, duration: 120000, type: "movie" },
        { ratingKey: "43", title: "Episode", type: "episode" },
      ],
    },
  });
  assert.deepEqual(movies, [
    { ratingKey: "42", title: "Frosty", year: 1998, duration: 120000 },
  ]);
});

test("Plex metadata returns a validated direct-play part without exposing its path", () => {
  const movie = movieFromMetadata({
    MediaContainer: {
      Metadata: [{
        ratingKey: "42",
        type: "movie",
        title: "Frosty",
        year: 1998,
        duration: 120000,
        Media: [{
          container: "mp4",
          duration: 120000,
          Part: [{ key: "/library/parts/9/frosty.mp4", size: 12345, container: "mp4" }],
        }],
      }],
    },
  }, "42");
  assert.equal(movie.name, "Frosty (1998).mp4");
  assert.equal(movie.size, 12345);
  assert.equal(movie.duration, 120);
  assert.equal(movie.streamPath, "/library/parts/9/frosty.mp4");
  assert.equal(movie.contentType, "video/mp4");
  assert.equal("path" in movie, false);
  assert.throws(() => movieFromMetadata({
    MediaContainer: { Metadata: [{ ratingKey: "42", type: "movie", title: "Bad", Media: [{ Part: [{ key: "https://evil.example/file.mp4", size: 1 }] }] }] },
  }, "42"), /direct-play/);
});

test("Plex client sends the token only in the server-side request header", async () => {
  const calls = [];
  const client = createPlexClient({
    baseUrl: "http://192.168.1.20:32400",
    token: "server-secret",
    fetchImpl: async (url, init) => {
      calls.push({
        url: String(url),
        token: new Headers(init.headers).get("X-Plex-Token"),
      });
      return new Response(JSON.stringify({
        MediaContainer: {
          Metadata: [{
            ratingKey: "42",
            type: "movie",
            title: "Frosty",
            duration: 1000,
            Media: [{
              duration: 1000,
              container: "mp4",
              Part: [{ key: "/library/parts/1/frosty.mp4", size: 10 }],
            }],
          }],
        },
      }), { status: 200 });
    },
  });
  const movie = await client.movie("42");
  assert.equal(movie.name, "Frosty.mp4");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, "server-secret");
  assert.equal(calls[0].url.includes("server-secret"), false);
});
