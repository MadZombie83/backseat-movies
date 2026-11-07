import { createReadStream, statSync } from "node:fs";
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
  const stat = statSync(path);
  if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size < 1)
    throw new Error("Shared movie must be a nonempty regular file");
  return {
    path,
    name: basename(path),
    size: stat.size,
    modified: stat.mtimeMs,
    contentType: MIME[extname(path).toLowerCase()] || "application/octet-stream",
  };
}

// Only a single byte range is supported. Browsers normally request ranges
// for MP4 seek/playback; we never load the complete movie into memory.
export function parseMovieRange(range, size) {
  if (!Number.isSafeInteger(size) || size < 1) return null;
  if (range == null)
    return { start: 0, end: size - 1, status: 200 };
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
  // The configured file is the only movie ever served. If it changes on disk,
  // refuse stale ranges rather than mixing bytes from different versions.
  let stat;
  try {
    stat = statSync(movie.path);
  } catch {
    res.writeHead(404, { "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (
    !stat.isFile() ||
    stat.size !== movie.size ||
    stat.mtimeMs !== movie.modified
  ) {
    res.writeHead(409, { "Cache-Control": "no-store" });
    res.end("Shared movie changed; restart companion with the new file");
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
  res.writeHead(status, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(movie.path, { start, end });
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}
