import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { constants, statSync } from "node:fs";
import { open, stat } from "node:fs/promises";
import { basename, extname, resolve } from "node:path";

const MIME = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
};

export function openSharedMovie(filePath) {
  if (!filePath) return null;
  const path = resolve(filePath);
  return describeMovie(path, statSync(path));
}

export async function openSharedMovieFile(filePath) {
  if (!filePath) return null;
  const path = resolve(filePath);
  return describeMovie(path, await stat(path));
}

function describeMovie(path, stat) {
  if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size < 1)
    throw new Error("Shared movie must be a nonempty regular file");
  return {
    path,
    name: basename(path),
    size: stat.size,
    modified: stat.mtimeMs,
    device: stat.dev,
    inode: stat.ino,
    contentType:
      MIME[extname(path).toLowerCase()] || "application/octet-stream",
  };
}

// Only a single byte range is supported. Browsers normally request ranges
// for MP4 seek/playback; we never load the complete movie into memory.
export function parseMovieRange(range, size) {
  if (!Number.isSafeInteger(size) || size < 1) return null;
  if (range == null) return { start: 0, end: size - 1, status: 200 };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start, end;
  if (match[1]) {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start >= size ||
      end < start
    )
      return null;
    end = Math.min(end, size - 1);
  } else {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  }
  return { start, end, status: 206 };
}

export function serveSharedMovie(req, res, movie) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }
  const selected = parseMovieRange(req.headers.range, movie.size);
  const common = {
    "Accept-Ranges": "bytes",
    "Content-Type": movie.contentType,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (!selected) {
    res.writeHead(416, {
      ...common,
      "Content-Range": `bytes */${movie.size}`,
      "Content-Length": "0",
    });
    res.end();
    return;
  }
  const { start, end, status } = selected;
  const headers = {
    ...common,
    "Content-Length": String(end - start + 1),
  };
  if (status === 206)
    headers["Content-Range"] = `bytes ${start}-${end}/${movie.size}`;
  if (movie.openRange) {
    if (req.method === "HEAD") {
      res.writeHead(status, headers).end();
      return;
    }
    void proxyRange(res, movie, selected, headers);
    return;
  }
  void serveFileRange(req, res, movie, { start, end, status }, headers);
}

async function serveFileRange(
  req,
  res,
  movie,
  { start, end, status },
  headers,
) {
  // Validate the opened file so a replacement between lookup and open cannot
  // serve bytes from a different movie under the same stream URL.
  let file;
  let current;
  try {
    file = await open(movie.path, constants.O_RDONLY | constants.O_NONBLOCK);
    current = await file.stat();
  } catch {
    await file?.close().catch(() => {});
    if (res.destroyed) return;
    res.writeHead(404, { "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (res.destroyed) {
    await file.close().catch(() => {});
    return;
  }
  if (
    !current.isFile() ||
    current.size !== movie.size ||
    current.mtimeMs !== movie.modified ||
    current.dev !== movie.device ||
    current.ino !== movie.inode
  ) {
    await file.close().catch(() => {});
    if (res.destroyed) return;
    res.writeHead(409, { "Cache-Control": "no-store" });
    res.end("Shared movie changed. Select it again on the host.");
    return;
  }
  res.writeHead(status, headers);
  if (req.method === "HEAD") {
    res.end();
    await file.close().catch(() => {});
    return;
  }
  const stream = file.createReadStream({ start, end });
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

async function proxyRange(res, movie, { start, end, status }, headers) {
  const cancelled = new AbortController();
  res.once("close", () => cancelled.abort());
  let remaining = end - start + 1;
  let timer;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(() => cancelled.abort(), 30000);
  };
  try {
    refresh();
    const body = await movie.openRange(start, end, cancelled.signal);
    if (res.destroyed) {
      await body.cancel();
      return;
    }
    res.writeHead(status, headers);
    await pipeline(
      Readable.fromWeb(body),
      new Transform({
        transform(chunk, _, callback) {
          remaining -= chunk.length;
          refresh();
          if (remaining < 0) callback(new Error("Upstream sent excess bytes"));
          else callback(null, chunk);
        },
        flush(callback) {
          callback(
            remaining
              ? new Error("Upstream ended before the range finished")
              : null,
          );
        },
      }),
      res,
      { signal: cancelled.signal },
    );
  } catch {
    if (!res.destroyed && !res.headersSent)
      res.writeHead(502, { "Cache-Control": "no-store" }).end();
    else if (!res.destroyed) res.destroy();
  } finally {
    clearTimeout(timer);
  }
}
