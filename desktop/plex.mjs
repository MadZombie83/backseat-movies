import { createPlexHls } from "./plex-hls.mjs";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, statfs } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const pageSize = 50;
const movieFile = /^[\w .()-]{1,110} - [a-f0-9-]{36}\.(mp4|m4v|mkv|mov|webm)$/;
const id = (value) => /^\d{1,20}$/.test(String(value));
const list = (value) => (Array.isArray(value) ? value : []);
const format = (media) => String(media.container).toLowerCase();
const supported = /^(mp4|m4v|mkv|mov|webm)$/;

export function createPlexClient(
  address,
  token,
  fetchRequest = fetch,
  clientId,
) {
  let server;
  try {
    server = new URL(address);
  } catch {
    throw new Error(
      "Enter a Plex server address, such as http://192.168.1.20:32400.",
    );
  }
  if (
    !["http:", "https:"].includes(server.protocol) ||
    server.username ||
    server.password ||
    server.pathname !== "/" ||
    server.search ||
    server.hash
  )
    throw new Error("Enter only the Plex server address and port.");
  const octets = server.hostname.split(".").map(Number);
  const local =
    server.hostname === "localhost" ||
    server.hostname === "127.0.0.1" ||
    (octets.length === 4 &&
      (octets[0] === 10 ||
        (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
        (octets[0] === 192 && octets[1] === 168)));
  if (server.protocol === "http:" && !local)
    throw new Error("Use HTTPS for Plex servers outside your private network.");
  if (typeof token !== "string" || !/^[\x21-\x7e]{1,8192}$/.test(token))
    throw new Error("Enter your Plex access token.");

  async function request(
    path,
    { method = "GET", signal, paging, headers, status = 200, download = false } = {},
  ) {
    const response = await fetchRequest(new URL(path, server.origin), {
      redirect: "error",
      method,
      signal,
      headers: {
        Accept: download ? "application/octet-stream" : "application/json",
        "Accept-Encoding": "identity",
        "X-Plex-Token": token,
        "X-Plex-Product": "Backseat Movies",
        ...(clientId && { "X-Plex-Client-Identifier": clientId }),
        ...paging,
        ...headers,
      },
    }).catch((error) => {
      if (signal?.aborted) throw error;
      throw new Error(
        "Could not reach Plex. Check the server address and connection.",
      );
    });
    if (response.status === status) return response;
    await response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403)
      throw new Error(
        download
          ? "Plex denied the download. Check your account’s download permission."
          : "Plex denied access. Check your token and library access.",
      );
    throw new Error(`Plex returned HTTP ${response.status}.`);
  }
  async function container(path, paging, signal) {
    const response = await request(path, {
      paging,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
    });
    const data = await response.json().catch(() => null);
    if (!data?.MediaContainer)
      throw new Error("This address did not return a Plex library response.");
    return data.MediaContainer;
  }
  async function selectMovie(movieId, signal) {
    if (!id(movieId)) throw new Error("Choose a Plex movie.");
    const data = await container(
      `/library/metadata/${movieId}`,
      undefined,
      signal,
    );
    const movie = list(data.Metadata).find(
      (entry) => entry.type === "movie" && String(entry.ratingKey) === movieId,
    );
    const candidates = list(movie?.Media).filter(
      (media) =>
        supported.test(format(media)) &&
        media.Part?.length === 1 &&
        /^\/library\/parts\/\d+\/\d+\/[^/?#\\]+$/.test(media.Part[0]?.key),
    );
    const media =
      candidates.find(
        (entry) =>
          format(entry) === "mp4" &&
          entry.videoCodec === "h264" &&
          entry.audioCodec === "aac",
      ) ?? candidates[0];
    if (!media)
      throw new Error("This movie has no supported single-file version.");
    const part = media.Part[0];
    const expected = Number(part.size);
    if (!Number.isSafeInteger(expected) || expected <= 0)
      throw new Error("Plex did not provide the movie size.");
    return { part, media, expected, movie };
  }
  return {
    async libraries() {
      const data = await container("/library/sections/all");
      return list(data.Directory)
        .filter((entry) => entry.type === "movie" && id(entry.key))
        .map(({ key, title }) => ({ id: String(key), title: String(title) }));
    },
    async movies(section, offset) {
      if (!id(section) || !Number.isInteger(offset) || offset < 0)
        throw new Error("Choose a Plex movie library.");
      const data = await container(`/library/sections/${section}/all`, {
        "X-Plex-Container-Start": String(offset),
        "X-Plex-Container-Size": String(pageSize),
      });
      const entries = list(data.Metadata);
      const next = offset + entries.length;
      return {
        movies: entries
          .filter((entry) => entry.type === "movie" && id(entry.ratingKey))
          .map(({ ratingKey, title, year }) => ({
            id: String(ratingKey),
            title: String(title),
            year,
          })),
        next:
          entries.length > 0 &&
          (Number.isFinite(+data.totalSize)
            ? next < +data.totalSize
            : entries.length >= pageSize)
            ? next
            : null,
      };
    },
    async streamMovie(movieId, signal) {
      const { part, media, expected, movie } = await selectMovie(
        movieId,
        signal,
      );
      const contentType = {
        mp4: "video/mp4",
        m4v: "video/mp4",
        mkv: "video/x-matroska",
        mov: "video/quicktime",
        webm: "video/webm",
      }[format(media)];
      const openRange = async (start, end, signal) => {
        const response = await request(part.key, {
          signal,
          headers: { Range: `bytes=${start}-${end}`, Accept: contentType },
          status: 206,
        });
        if (
          !response.body ||
          response.headers.get("content-range") !==
            `bytes ${start}-${end}/${expected}`
        ) {
          await response.body?.cancel();
          throw new Error("Plex did not return the requested movie range.");
        }
        return response.body;
      };
      const probe = await openRange(0, 0, AbortSignal.timeout(15000));
      await probe.cancel();
      const session = randomUUID();
      let queued;
      let reporting = false;
      async function reportTimeline(state, time, duration) {
        queued = { state, time, duration };
        if (reporting) return;
        reporting = true;
        while (queued) {
          const update = queued;
          queued = undefined;
          const query = new URLSearchParams({
            ratingKey: movieId,
            key: `/library/metadata/${movieId}`,
            identifier: "com.plexapp.plugins.library",
            state: update.state,
            time: String(update.time),
            duration: String(update.duration),
          });
          try {
            const response = await request("/:/timeline?" + query, {
              method: "POST",
              signal: AbortSignal.timeout(4000),
              headers: { "X-Plex-Session-Identifier": session },
            });
            await response.body?.cancel();
          } catch {
            // Dashboard reporting is independent of room playback.
          }
        }
        reporting = false;
      }
      const video = list(part.Stream).find((stream) => Number(stream.streamType) === 1);
      return {
        name: String(movie.title),
        size: expected,
        contentType,
        openRange,
        reportTimeline,
        directPlayback: {
          container: format(media),
          video: media.videoCodec,
          audio: media.audioCodec,
          profile: String(media.videoProfile || video?.profile || "").toLowerCase(),
          bitDepth: Number(video?.bitDepth) || 8,
          level: Number(video?.level) || 0,
          width: Number(media.width),
          height: Number(media.height),
        },
        async transcode(signal) {
          const hls = await createPlexHls({
            request,
            origin: server.origin,
            movieId,
            mediaIndex: list(movie.Media).indexOf(media),
            session,
            signal,
          });
          return {
            name: String(movie.title),
            size: expected,
            duration: Number(media.duration || movie.duration) / 1000,
            hls,
            reportTimeline,
          };
        },
      };
    },
    async download(movieId, folder, signal, progress) {
      const { part, media, expected, movie } = await selectMovie(
        movieId,
        signal,
      );
      await mkdir(folder, { recursive: true });
      const space = await statfs(folder);
      if (expected > space.bavail * space.bsize)
        throw new Error("There is not enough storage for this movie.");
      const title =
        String(movie.title)
          .replace(/[^\w .()-]/g, "_")
          .trim()
          .slice(0, 100) || "Plex movie";
      const name = `${title} - ${randomUUID()}.${format(media)}`;
      const output = join(folder, name);
      const temporary = output + ".partial";
      const connectionTimeout = new AbortController();
      const headerTimer = setTimeout(() => connectionTimeout.abort(), 30000);
      let response;
      try {
        response = await request(part.key + "?download=1", {
          signal: AbortSignal.any([signal, connectionTimeout.signal]),
          download: true,
        });
      } finally {
        clearTimeout(headerTimer);
      }
      if (
        /^(text\/|application\/(json|xml))/i.test(
          response.headers.get("content-type") ?? "",
        ) ||
        (response.headers.has("content-length") &&
          Number(response.headers.get("content-length")) !== expected)
      ) {
        await response.body?.cancel();
        throw new Error("Plex returned an unexpected download format or size.");
      }
      let received = 0;
      let lastUpdate = 0;
      let idleTimer;
      const resetTimeout = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(
          () =>
            counter.destroy(new Error("The Plex download stopped responding.")),
          30000,
        );
      };
      const counter = new Transform({
        transform(chunk, _, callback) {
          received += chunk.length;
          if (received > expected)
            return callback(
              new Error("The movie exceeded the size reported by Plex."),
            );
          resetTimeout();
          if (Date.now() - lastUpdate > 250) {
            lastUpdate = Date.now();
            progress(received, expected);
          }
          callback(null, chunk);
        },
      });
      try {
        resetTimeout();
        await pipeline(
          Readable.fromWeb(response.body),
          counter,
          createWriteStream(temporary, { flags: "wx" }),
          { signal },
        );
        if (received !== expected)
          throw new Error("The Plex download was incomplete.");
        signal.throwIfAborted();
        await rename(temporary, output);
        return name;
      } finally {
        clearTimeout(idleTimer);
        await rm(temporary, { force: true });
      }
    },
  };
}

export async function plexDownloads(folder) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(
    (error) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  return entries
    .filter((entry) => entry.isFile() && movieFile.test(entry.name))
    .map((entry) => ({
      id: entry.name,
      title: entry.name.replace(/ - [a-f0-9-]{36}\.[a-z0-9]+$/, ""),
    }))
    .sort((left, right) => left.title.localeCompare(right.title));
}
