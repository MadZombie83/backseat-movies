const MIME_BY_CONTAINER = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
};

const DEFAULT_TIMEOUT_MS = 12000;

function asArray(value) {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

/**
 * Plex servers are normally reached by a bare origin, for example
 * http://192.168.1.20:32400. Do not accept a path, query, credentials, or
 * an arbitrary URL here: this value is controlled by the companion operator
 * and is the only upstream this process will contact for Plex.
 */
export function normalizePlexBase(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.pathname !== "/" && url.pathname !== "") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function plexBaseFromEnv(env = process.env) {
  return normalizePlexBase(env.PLEX_URL || env.PLEX_SERVER);
}

export function plexConfigFromEnv(env = process.env) {
  const baseUrl = plexBaseFromEnv(env);
  const token = typeof env.PLEX_TOKEN === "string" ? env.PLEX_TOKEN.trim() : "";
  if (!baseUrl || !token) return null;
  return { baseUrl, token };
}

function extensionFor(media, part) {
  const candidates = [part?.container, media?.container];
  for (const candidate of candidates) {
    const ext = String(candidate || "").toLowerCase().replace(/^\./, "");
    if (/^[a-z0-9]{2,5}$/.test(ext) && MIME_BY_CONTAINER[ext])
      return { ext, contentType: MIME_BY_CONTAINER[ext] };
  }
  const pathExt = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(String(part?.key || ""));
  const ext = pathExt?.[1]?.toLowerCase() || "mp4";
  return {
    ext,
    contentType: MIME_BY_CONTAINER[ext] || "application/octet-stream",
  };
}

function validPartPath(key) {
  return typeof key === "string" &&
    key.startsWith("/library/parts/") &&
    !key.includes("..") &&
    !/[\s?#]/.test(key);
}

export function mapPlexLibraries(payload) {
  return asArray(payload?.MediaContainer?.Directory)
    .filter((item) => item?.type === "movie" && /^\d+$/.test(String(item.key)))
    .map((item) => ({
      id: String(item.key),
      title: String(item.title || "Movies").slice(0, 120),
    }));
}

export function mapPlexMovies(payload) {
  return asArray(payload?.MediaContainer?.Metadata)
    .filter((item) => item?.type === "movie" && /^\d+$/.test(String(item.ratingKey)))
    .map((item) => ({
      ratingKey: String(item.ratingKey),
      title: String(item.title || "Untitled").slice(0, 180),
      year: Number.isSafeInteger(Number(item.year)) && Number(item.year) > 0
        ? Number(item.year)
        : null,
      duration: Number.isFinite(Number(item.duration)) && Number(item.duration) > 0
        ? Math.round(Number(item.duration))
        : null,
    }));
}

/**
 * Convert Plex's metadata response into the one source the room can play.
 * The raw Plex part path stays on the server and is never sent to clients.
 */
export function movieFromMetadata(payload, expectedRatingKey) {
  const items = asArray(payload?.MediaContainer?.Metadata);
  const item = items.find(
    (entry) => String(entry?.ratingKey) === String(expectedRatingKey),
  ) || items[0];
  if (!item || (item.type && item.type !== "movie"))
    throw new Error("Plex ratingKey did not identify a movie");
  const media = asArray(item.Media)[0];
  const part = asArray(media?.Part)[0];
  if (!media || !part || !validPartPath(part.key))
    throw new Error("Plex movie has no direct-play file part");
  const size = Number(part.size);
  if (part.size != null && (!Number.isSafeInteger(size) || size < 1))
    throw new Error("Plex movie part has an invalid size");
  const durationMs = Number(media.duration ?? item.duration);
  const { ext, contentType } = extensionFor(media, part);
  const title = String(item.title || "Plex movie").slice(0, 180);
  const year = Number(item.year);
  const name = `${title}${Number.isSafeInteger(year) && year > 0 ? ` (${year})` : ""}.${ext}`;
  return {
    ratingKey: String(item.ratingKey || expectedRatingKey),
    title,
    name,
    size: part.size == null ? 0 : size,
    duration: Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : 0,
    streamPath: part.key,
    contentType,
  };
}

function parseContentRange(value) {
  const match = /^bytes\s+(?:\d+-\d+|\*)\/(\d+)$/i.exec(String(value || "").trim());
  if (!match) return 0;
  const total = Number(match[1]);
  return Number.isSafeInteger(total) && total > 0 ? total : 0;
}

export class PlexError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "PlexError";
    this.status = status;
  }
}

export function createPlexClient({
  baseUrl,
  token,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const base = normalizePlexBase(baseUrl);
  const safeToken = typeof token === "string" ? token.trim() : "";
  if (!base || !safeToken) throw new Error("Plex URL and token are required");
  if (typeof fetchImpl !== "function") throw new Error("Plex requires fetch support");

  async function request(path, { method = "GET", range, accept = "application/json" } = {}) {
    if (typeof path !== "string" || !path.startsWith("/")) {
      throw new PlexError("Invalid Plex path", 502);
    }
    const url = new URL(path, base);
    if (url.origin !== base) throw new PlexError("Invalid Plex host", 502);
    const headers = new Headers({ Accept: accept, "X-Plex-Token": safeToken });
    if (range) headers.set("Range", String(range));
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new PlexError("Plex server is unreachable");
    }
    if (response.status >= 300 && response.status < 400) {
      // Never follow a redirect with the Plex token attached.
      throw new PlexError("Plex server returned a redirect", 502);
    }
    return response;
  }

  async function readJson(path) {
    const response = await request(path);
    if (!response.ok) throw new PlexError("Plex request failed", 502);
    try {
      return await response.json();
    } catch {
      throw new PlexError("Plex returned invalid metadata", 502);
    }
  }

  return {
    async libraries() {
      return mapPlexLibraries(await readJson("/library/sections"));
    },
    async movies(sectionId) {
      if (!/^\d+$/.test(String(sectionId)))
        throw new PlexError("Invalid Plex library", 400);
      return mapPlexMovies(
        await readJson(`/library/sections/${encodeURIComponent(sectionId)}/all`),
      );
    },
    async movie(ratingKey) {
      if (!/^\d+$/.test(String(ratingKey)))
        throw new PlexError("Invalid Plex movie", 400);
      const movie = movieFromMetadata(
        await readJson(`/library/metadata/${encodeURIComponent(ratingKey)}`),
        ratingKey,
      );
      if (movie.size > 0) return movie;
      // Some Plex agents omit Part.size from JSON. Probe one byte to learn
      // the total without downloading the movie into the companion.
      const probe = await request(movie.streamPath, {
        range: "bytes=0-0",
        accept: "*/*",
      });
      const total = parseContentRange(probe.headers.get("content-range"));
      try {
        await probe.body?.cancel();
      } catch {}
      if (!total) throw new PlexError("Plex did not report the movie size");
      return { ...movie, size: total };
    },
    async stream(path, { range, method = "GET" } = {}) {
      if (!validPartPath(path))
        throw new PlexError("Invalid Plex movie part", 400);
      return request(path, { method, range, accept: "*/*" });
    },
  };
}
