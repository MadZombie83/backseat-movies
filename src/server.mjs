import http from "node:http";
import https from "node:https";
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { fileURLToPath } from "node:url";
import { randomBytes, randomInt } from "node:crypto";
import { Readable } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";
import { VERSION, validPosition, targetTime, normalizeDelay } from "../public/sync.mjs";
import { openSharedMovie, serveSharedMovie } from "./shared-media.mjs";
import { requiredStartupSeconds } from "../public/playback-metrics.mjs";
import { plexBaseFromEnv, plexConfigFromEnv } from "./plex.mjs";
import { createPlexAuth, PlexAuthError } from "./plex-auth.mjs";
const assets = new Map(
  [
    "index.html",
    "app.mjs",
    "display.mjs",
    "vendor/NoSleep.min.js",
    "vendor/NoSleep.LICENSE.txt",
    "vendor/qrcode.js",
    "vendor/qrcode.LICENSE.txt",
    "sync.mjs",
    "rolling-cache.mjs",
    "playback-metrics.mjs",
    "pause-recovery.mjs",
    "style.css",
    "sw.js",
    "manifest.webmanifest",
    "icon.svg",
  ].map((f) => [
    "/" + f,
    readFileSync(fileURLToPath(new URL("../public/" + f, import.meta.url))),
  ]),
);
// Native Android hosts only offer local, random-token byte-range URLs.
// Strictly limit destinations to RFC1918 IPv4 addresses on private Wi-Fi.
export function validateMobileOffer(movie) {
  if (!movie || typeof movie !== "object" ||
      typeof movie.name !== "string" || movie.name.length < 1 ||
      movie.name.length > 180 || !Number.isSafeInteger(movie.size) ||
      movie.size < 1 || typeof movie.url !== "string") return null;
  try {
    const url = new URL(movie.url);
    const parts = url.hostname.split(".").map(Number);
    if (url.protocol !== "http:" || parts.length !== 4 ||
        parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255) ||
        !(parts[0] === 10 || parts[0] === 192 && parts[1] === 168 ||
          parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        !/^\/stream\/[a-f0-9]{64}$/.test(url.pathname) || url.search || url.hash ||
        url.username || url.password || !url.port || Number(url.port) < 1024)
      return null;
    return { name: movie.name, size: movie.size, url: url.href };
  } catch { return null; }
}
// Interfaces that are virtual, container-only, or VPN tunnels must never be
// offered as the preferred address for a room QR. The address range check
// alone is insufficient because Docker and VPNs commonly use 10/8 or 172.16/12.
const VIRTUAL_INTERFACE =
  /^(?:docker|podman|br-|veth|virbr|vmnet|vboxnet|vnet|tun|tap|wg|tailscale|zerotier|zt|utun|ppp|ipsec|nordlynx|mullvad|proton|ham|lxc|lxd|incus|kube|cni|flannel|cali|lo|awdl|llw|bridge\d*|vethernet|hyper-v|virtualbox|vmware)/i;

export function isPrivateLanIPv4(address) {
  const parts = String(address).split(".").map(Number);
  return parts.length === 4 &&
    parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
    (parts[0] === 10 ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168));
}

function interfacePriority(name) {
  const lower = String(name).toLowerCase();
  if (/^(wl|wifi|wlan)/.test(lower)) return 0;
  if (/^(en|eth|eno|enp|ens)/.test(lower)) return 1;
  return 2;
}

export function connectInfo(network = networkInterfaces()) {
  const found = new Map();
  for (const [name, items] of Object.entries(network || {})) {
    if (VIRTUAL_INTERFACE.test(name)) continue;
    for (const item of items || []) {
      if (!item || item.internal || item.family !== "IPv4" ||
          !isPrivateLanIPv4(item.address)) continue;
      const previous = found.get(item.address);
      if (!previous || interfacePriority(name) < interfacePriority(previous.interface))
        found.set(item.address, { address: item.address, interface: name });
    }
  }
  const entries = [...found.values()].sort((a, b) =>
    interfacePriority(a.interface) - interfacePriority(b.interface) ||
    a.address.localeCompare(b.address));
  return {
    addresses: entries.map((entry) => entry.address),
    preferred: entries[0]?.address || null,
  };
}
const mime = {
  html: "text/html",
  mjs: "text/javascript",
  js: "text/javascript",
  css: "text/css",
  webmanifest: "application/manifest+json",
  svg: "image/svg+xml",
};

function sendJson(res, status, value) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(value));
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    // A TLS-terminating reverse proxy forwards HTTP to this server while the
    // browser correctly sends an https:// Origin. Rejecting that breaks an
    // otherwise same-host room or Plex request, so validate the host instead
    // of assuming this process owns the browser-facing scheme.
    return (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.host === req.headers.host;
  } catch {
    return false;
  }
}

function readJsonBody(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > limit) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

// Proxy only the selected Plex part. The Plex token remains on this server;
// clients receive a room-, member- and token-scoped URL instead.
async function proxyPlexMovie(req, res, movie, plex) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end();
    return;
  }
  let upstream;
  try {
    upstream = await plex.stream(movie.streamPath, {
      method: req.method,
      range: req.headers.range,
    });
  } catch {
    sendJson(res, 502, { error: "Plex stream is unavailable" });
    return;
  }
  if (![200, 206, 416].includes(upstream.status)) {
    try { await upstream.body?.cancel(); } catch {}
    sendJson(res, 502, { error: "Plex stream request failed" });
    return;
  }
  const headers = {
    "Accept-Ranges": upstream.headers.get("accept-ranges") || "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  for (const name of [
    "content-type", "content-length", "content-range", "last-modified", "etag",
  ]) {
    const value = upstream.headers.get(name);
    if (value) headers[name] = value;
  }
  if (!headers["content-type"])
    headers["content-type"] = movie.contentType || "video/mp4";
  res.writeHead(upstream.status, headers);
  if (req.method === "HEAD" || upstream.status === 416 || !upstream.body) {
    try { await upstream.body?.cancel(); } catch {}
    res.end();
    return;
  }
  // Destroying the Node readable cancels the web stream. Do not call
  // upstream.body.cancel() directly here: Readable.fromWeb owns the lock.
  const stream = Readable.fromWeb(upstream.body);
  res.on("close", () => {
    if (!res.writableEnded) stream.destroy();
  });
  stream.on("error", () => res.destroy()).pipe(res);
}
export function createApp({
  now = () => performance.now(),
  sharedMoviePath = process.env.BACKSEAT_SHARED_MOVIE,
  plex = null,
  plexAuth = null,
} = {}) {
  const rooms = new Map();
  const auth = plexAuth || createPlexAuth({
    baseUrl: plexBaseFromEnv(),
    token: plexConfigFromEnv()?.token || "",
  });
  let activePlex = plex || auth.client;
  const currentPlex = () => activePlex || auth.client;
  const memberFromBody = (body) => {
    const room = rooms.get(String(body?.room || ""));
    const member = room && [...room.members.values()].find(
      (entry) => entry.token === body?.token,
    );
    return { room, member };
  };
  let sharedMovie = openSharedMovie(sharedMoviePath);
  let plexMovie = null;
  const handler = (req, res) => {
    const path = new URL(req.url, "http://local").pathname;
    if (path === "/connect-info") {
      // LAN-only invite addresses: never embed localhost, public, container
      // bridge or VPN addresses in a room QR. Native hosts still require the
      // same room code. The browser can also accept a manually corrected
      // private address when interface detection is incomplete.
      sendJson(res, 200, connectInfo());
      return;
    }
    if (path === "/api/plex/status") {
      sendJson(res, 200, { configured: !!currentPlex() });
      return;
    }
    if (path === "/api/plex/libraries") {
      const active = currentPlex();
      if (!active) return sendJson(res, 503, { error: "Plex is not configured on this companion" });
      void active.libraries()
        .then((libraries) => sendJson(res, 200, { libraries }))
        .catch(() => sendJson(res, 502, { error: "Plex library request failed" }));
      return;
    }
    const plexLibrary = /^\/api\/plex\/libraries\/(\d+)\/movies$/.exec(path);
    if (plexLibrary) {
      const active = currentPlex();
      if (!active) return sendJson(res, 503, { error: "Plex is not configured on this companion" });
      void active.movies(plexLibrary[1])
        .then((movies) => sendJson(res, 200, { movies }))
        .catch(() => sendJson(res, 502, { error: "Plex movie request failed" }));
      return;
    }
    if (path === "/api/plex/auth/start" || path === "/api/plex/auth/status" || path === "/api/plex/auth/cancel") {
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" });
        res.end();
        return;
      }
      if (!sameOrigin(req)) {
        sendJson(res, 403, { error: "Origin denied" });
        return;
      }
      void (async () => {
        let body;
        try {
          body = await readJsonBody(req);
        } catch {
          return sendJson(res, 400, { error: "Invalid Plex sign-in request" });
        }
        const { room, member } = memberFromBody(body);
        if (!room || !member || room.host !== member.id) {
          sendJson(res, 403, { error: "Only the parent can sign in to Plex on this companion" });
          return;
        }
        let result;
        if (path.endsWith("/start")) result = await auth.start();
        else if (path.endsWith("/status")) result = await auth.poll();
        else result = auth.cancel();
        const nextPlex = auth.client;
        if (nextPlex && nextPlex !== activePlex) {
          activePlex = nextPlex;
          for (const active of rooms.values()) broadcast(active);
        }
        sendJson(res, 200, result);
      })().catch((error) => {
        if (res.headersSent) return res.destroy();
        sendJson(
          res,
          error instanceof PlexAuthError ? error.status : 502,
          { error: error instanceof PlexAuthError ? error.message : "Plex sign-in failed" },
        );
      });
      return;
    }
    if (path === "/api/plex/select") {
      if (req.method !== "POST") {
        res.writeHead(405, { Allow: "POST" });
        res.end();
        return;
      }
      if (!sameOrigin(req)) {
        sendJson(res, 403, { error: "Origin denied" });
        return;
      }
      const active = currentPlex();
      if (!active) {
        sendJson(res, 503, { error: "Plex is not configured on this companion" });
        return;
      }
      void (async () => {
        let body;
        try {
          body = await readJsonBody(req);
        } catch {
          return sendJson(res, 400, { error: "Invalid Plex selection" });
        }
        const { room, member } = memberFromBody(body);
        if (!room || !member) {
          sendJson(res, 403, { error: "Join the room before choosing the Plex movie" });
          return;
        }
        const selected = await active.movie(String(body.ratingKey || ""));
        if (!selected || !selected.size) throw new Error("Plex movie has no playable part");
        plexMovie = selected;
        sharedMovie = null;
        for (const active of rooms.values()) {
          active.source = null;
          pause(active, "Plex movie selected; prepare every playback screen");
          for (const m of active.members.values()) {
            m.ready = m.role === "controller";
            m.media = null;
            m.playback = null;
            m.bufferAheadMs = null;
            m.streaming = false;
          }
          broadcast(active);
        }
        sendJson(res, 200, {
          movie: { name: selected.name, size: selected.size },
        });
      })().catch(() => {
        if (!res.headersSent) sendJson(res, 502, { error: "Plex movie could not be selected" });
        else res.destroy();
      });
      return;
    }
    if (path.startsWith("/plex-stream/")) {
      const parts = path.split("/");
      const room = parts.length === 4 ? rooms.get(parts[2]) : null;
      const member = room && [...room.members.values()].find(
        (entry) => entry.streamToken === parts[3],
      );
      const active = currentPlex();
      if (!plexMovie || !member || !member.ws || !active) {
        res.writeHead(404, {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        });
        res.end("Not found");
        return;
      }
      void proxyPlexMovie(req, res, plexMovie, active).catch(() => {
        if (!res.headersSent) sendJson(res, 502, { error: "Plex stream is unavailable" });
        else res.destroy();
      });
      return;
    }
    if (path.startsWith("/stream/")) {
      const parts = path.split("/");
      const room = parts.length === 4 ? rooms.get(parts[2]) : null;
      const authorized =
        room &&
        [...room.members.values()].some(
          (member) => member.ws && member.streamToken === parts[3],
        );
      if (!sharedMovie || !authorized) {
        res.writeHead(404, {
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        });
        res.end("Not found");
        return;
      }
      serveSharedMovie(req, res, sharedMovie);
      return;
    }
    const key = path === "/" ? "/index.html" : path;
    if (!assets.has(key)) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, {
      "Content-Type": mime[key.split(".").pop()] || "text/plain",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    res.end(assets.get(key));
  };
  const server =
    process.env.TLS_CERT && process.env.TLS_KEY
      ? https.createServer(
          {
            cert: readFileSync(process.env.TLS_CERT),
            key: readFileSync(process.env.TLS_KEY),
          },
          handler,
        )
      : http.createServer(handler);
  const wss = new WebSocketServer({ server, maxPayload: 16384 });
  const send = (ws, msg) => {
    if (ws?.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({ v: VERSION, ...msg }));
  };
  const movieFor = (r, member) => r.source?.movie ||
    (plexMovie ? {
      url: `/plex-stream/${r.code}/${member.streamToken}`,
      name: plexMovie.name, size: plexMovie.size, provider: "plex",
    } : null) ||
    (sharedMovie ? {
      url: `/stream/${r.code}/${member.streamToken}`,
      name: sharedMovie.name, size: sharedMovie.size,
    } : null);
  const snapshot = (r, member) => ({
    type: "state",
    state: r.state,
    sharedMovie: movieFor(r, member),
    players: [...r.members.values()].map((m) => ({
      id: m.id,
      name: m.name,
      online: !!m.ws,
      ready: m.ready,
      role: m.role || "play",
      media: m.media,
      drift: m.drift,
      playback: m.ws?.readyState === WebSocket.OPEN ? (m.playback || null) : null,
      bufferAheadMs: m.bufferAheadMs ?? null,
      streaming: !!m.streaming,
    })),
    host: r.host,
    code: r.code,
    plexConfigured: !!currentPlex(),
  });
  const broadcast = (r) => {
    for (const m of r.members.values()) send(m.ws, snapshot(r, m));
  };
  const pause = (r, reason) => {
    r.state = {
      seq: r.state.seq + 1,
      position: targetTime(r.state, now()),
      at: now(),
      playing: false,
      reason,
    };
  };
  // Electron's privileged native picker can select a file without exposing
  // arbitrary filesystem paths to LAN clients or renderer JavaScript.
  const setSharedMovie = (path) => {
    const next = openSharedMovie(path);
    sharedMovie = next;
    plexMovie = null;
    for (const room of rooms.values()) {
      room.source = null;
      pause(room, "Movie source changed; prepare playback screens again");
      for (const m of room.members.values()) {
        m.ready = m.role === "controller";
        m.media = null;
        m.playback = null;
        m.bufferAheadMs = null;
        m.streaming = false;
      }
      broadcast(room);
    }
    return { name: next.name, size: next.size };
  };
  const activateOffer = (room, owner) => {
    room.source = { movie: owner.offer, ownerId: owner.id };
    pause(room, "New shared movie; prepare playback screens again");
    for (const m of room.members.values()) {
      m.ready = m.role === "controller";
      m.media = null;
      m.playback = null;
      m.bufferAheadMs = null;
      m.streaming = false;
    }
    broadcast(room);
  };
  wss.on("connection", (ws, req) => {
    if (!sameOrigin(req)) {
      ws.close(1008, "Origin denied");
      return;
    }
    ws.alive = true;
    ws.on("pong", () => {
      ws.alive = true;
    });
    let room,
      member,
      windowAt = now(),
      count = 0;
    const fail = (message) => send(ws, { type: "error", message });
    ws.on("message", (raw) => {
      try {
        if (now() - windowAt > 1000) {
          count = 0;
          windowAt = now();
        }
        if (++count > 30) return ws.close(1008, "Too many messages");
        const m = JSON.parse(raw);
        if (m.v !== VERSION) return fail("Unsupported protocol version");
        if (m.type === "ping")
          return send(ws, { type: "pong", t0: m.t0, server: now() });
        if (!member) {
          if (m.type !== "hello") return fail("Pair first");
          if (m.create) {
            if (rooms.size >= 100) return fail("Session limit reached");
            let code;
            do {
              code = String(randomInt(100000, 1000000));
            } while (rooms.has(code));
            room = {
              code,
              members: new Map(),
              host: null,
              source: null,
              state: {
                seq: 0,
                position: 0,
                at: now(),
                playing: false,
                reason: "Choose a movie and prepare every screen",
              },
              touched: now(),
            };
            rooms.set(code, room);
          } else room = rooms.get(String(m.code));
          if (!room) return fail("Session not found. Check address and code.");
          member = m.token
            ? [...room.members.values()].find((p) => p.token === m.token)
            : null;
          const rejoined = !!member;
          if (!member) {
            if (room.members.size >= 5 ||
                (m.role !== "controller" &&
                 [...room.members.values()].filter((p) => p.role !== "controller").length >= 4))
              return fail("This session supports a parent controller plus up to four playback screens");
            member = {
              id: randomBytes(8).toString("hex"),
              token: randomBytes(24).toString("hex"),
              // Separate per-player stream bearer capability, never a room code.
              streamToken: randomBytes(24).toString("hex"),
              name: String(m.name || "Screen").slice(0, 30),
              ready: m.role === "controller",
              role: m.role === "controller" ? "controller" : "play",
              media: null,
            };
            room.members.set(member.id, member);
            if (!room.host) room.host = member.id;
          } else {
            // A token rejoin must adopt the role the client is actually in.
            // Otherwise a controller-only screen can reconnect as a playback
            // screen (and block readiness forever), or the reverse.
            const requestedRole = m.role === "controller" ? "controller" : "play";
            const otherPlayers = [...room.members.values()].filter(
              (p) => p.id !== member.id && p.role !== "controller",
            ).length;
            if (
              requestedRole !== member.role &&
              (requestedRole === "controller" || otherPlayers < 4)
            ) {
              member.role = requestedRole;
              member.media = null;
              member.streaming = false;
            }
            // If every playback seat is taken, keep the previous role; the
            // welcome carries the authoritative role so the client can sync
            // its Controller Only checkbox instead of disagreeing with us.
          }
          if (member.ws) member.ws.close(1000, "Replaced by rejoin");
          member.ws = ws;
          member.ready = member.role === "controller";
          member.playback = null;
          member.bufferAheadMs = null;
          room.touched = now();
          // A token rejoin is a reconnect, not a new screen. Keeping the room
          // clock running prevents a minimized window or a short network drop
          // from forcing every other screen to pause and prepare again.
          if (!rejoined) pause(room, "A screen joined; prepare it, then parent presses Play");
          send(ws, {
            type: "welcome",
            id: member.id,
            token: member.token,
            code: room.code,
            role: member.role,
            sharedMovie: movieFor(room, member),
            plexConfigured: !!currentPlex(),
          });
          broadcast(room);
          return;
        }
        room.touched = now();
        if (m.type === "role") {
          if (!["play", "controller"].includes(m.role))
            return fail("Invalid screen role");
          if (m.role === "play" && member.role !== "play" &&
              [...room.members.values()].filter((p) => p.role === "play").length >= 4)
            return fail("This room already has four playback screens");
          if (member.role !== m.role) {
            member.role = m.role;
            member.ready = m.role === "controller";
            member.media = null;
            member.bufferAheadMs = null;
            member.playback = null;
            pause(room, "Screen role changed; prepare active players again");
            broadcast(room);
          }
        } else if (m.type === "offer-movie") {
          const offer = validateMobileOffer(m.movie);
          if (!offer) return fail("Invalid local movie source; choose a playable movie on the source device");
          member.offer = offer;
          if (member.id === room.host) activateOffer(room, member);
          else send(room.members.get(room.host)?.ws, {
            type: "movie-offer", from: member.id, name: offer.name, size: offer.size,
            device: member.name,
          });
        } else if (m.type === "approve-movie") {
          if (member.id !== room.host) return fail("Only the parent approves a movie from another device");
          const owner = room.members.get(m.from);
          if (!owner || !owner.ws || !owner.offer)
            return fail("Movie source is no longer connected");
          activateOffer(room, owner);
        } else if (m.type === "ready") {
          if (member.role === "controller") {
            member.ready = true;
            member.media = null;
            member.streaming = false;
            broadcast(room);
            return;
          }
          member.ready = m.ready === true;
          member.media =
            m.media &&
            typeof m.media.size === "number" &&
            Number.isFinite(m.media.duration) &&
            m.media.duration > 0
              ? { size: m.media.size, duration: m.media.duration }
              : null;
          member.streaming = m.streaming === true;
          member.positionMs = Number.isSafeInteger(m.positionMs) &&
            m.positionMs >= 0 && m.positionMs <= 604800000
            ? m.positionMs : Math.round(room.state.position * 1000);
          member.bufferAheadMs = Number.isFinite(m.bufferedAheadMs) &&
            m.bufferedAheadMs >= 0 && m.bufferedAheadMs <= 600000
            ? Math.round(m.bufferedAheadMs) : null;
          // A streaming screen may only report Ready after the browser has
          // enough contiguous decoded media to start safely.
          if (!member.media ||
              (member.streaming && (member.bufferAheadMs ?? 0) + 150 <
                requiredStartupSeconds(member.positionMs / 1000,
                  member.media.duration) * 1000))
            member.ready = false;
          if (!member.ready) pause(room, `${member.name} needs preparation or buffer recovery`);
          broadcast(room);
        } else if (m.type === "buffer") {
          if (member.role === "controller") return;
          member.ready = false;
          pause(
            room,
            `${member.name} is buffering; wait until ready, then parent presses Play`,
          );
          broadcast(room);
        } else if (m.type === "telemetry") {
          member.drift = Number.isFinite(m.drift) && Math.abs(m.drift) <= 10
            ? Math.round(m.drift * 1000) : null;
          // The server timestamps receipt with its own monotonic clock.
          // Client clocks are not trusted as a common time reference.
          const valid =
            Number.isSafeInteger(m.positionMs) && m.positionMs >= 0 &&
            m.positionMs <= 604800000 &&
            Number.isFinite(m.rate) && m.rate >= 0 && m.rate <= 2 &&
            typeof m.paused === "boolean" &&
            typeof m.buffering === "boolean" &&
            Number.isSafeInteger(m.bufferedAheadMs) &&
            m.bufferedAheadMs >= 0 && m.bufferedAheadMs <= 600000;
          if (valid) {
            member.playback = {
              positionMs: m.positionMs, rate: m.rate, paused: m.paused,
              timingDelayMs: Number.isFinite(m.timingDelayMs)
                ? normalizeDelay(m.timingDelayMs) : 0,
              buffering: m.buffering, bufferedAheadMs: m.bufferedAheadMs,
              serverAtMs: now(),
              clockRttMs: Number.isFinite(m.clockRttMs) &&
                m.clockRttMs >= 0 && m.clockRttMs <= 10000
                ? Math.round(m.clockRttMs * 10) / 10 : null,
            };
            member.bufferAheadMs = m.bufferedAheadMs;
          }
        } else if (m.type === "signal") {
          const peer = room.members.get(m.to);
          if (peer && JSON.stringify(m.data).length < 10000)
            send(peer.ws, { type: "signal", from: member.id, data: m.data });
        } else if (m.type === "remove-offline") {
          if (member.id !== room.host) return fail("Only the parent can remove a disconnected screen");
          const stale = room.members.get(m.to);
          if (!stale || stale.id === room.host || stale.ws) {
            return fail("That screen is no longer disconnected");
          }
          // A disconnected participant remains in the room temporarily for
          // reconnect. Only a deliberate parent action excludes it from the
          // all-players-ready Play gate. Revokes its previous stream token.
          room.members.delete(stale.id);
          room.touched = now();
          broadcast(room);
        } else if (m.type === "command") {
          if (member.id !== room.host)
            return fail("Only the parent screen controls playback");
          if (
            !["play", "pause", "seek", "stop"].includes(m.action) ||
            (m.action !== "stop" && !validPosition(m.position))
          )
            return fail("Invalid playback command");
          if (m.action === "stop") {
            room.state = {
              seq: room.state.seq + 1,
              position: 0,
              at: now(),
              playing: false,
              reason: "Stopped. Parent can play from the beginning.",
            };
            broadcast(room);
            return;
          }
          const players = [...room.members.values()].filter((p) => p.role !== "controller"),
            base = players.find((p) => p.media)?.media;
          if (m.action === "play") {
            const problems = [];
            if (!players.length) problems.push("No playback screens joined");
            for (const p of players) {
              const device = p.name.replace(/[<>]/g, "").slice(0, 30) || "Screen";
              if (!p.ws) {
                problems.push(`${device}: disconnected (parent can remove offline screen)`);
              } else if (!p.media) {
                problems.push(`${device}: movie not loaded; tap Prepare`);
              } else if (!base ||
                  p.media.size !== base.size ||
                  Math.abs(p.media.duration - base.duration) > 0.5) {
                problems.push(`${device}: movie does not match other players`);
              } else if (!p.ready) {
                problems.push(`${device}: needs preparation or buffer recovery`);
              } else if (p.streaming) {
                const needed = requiredStartupSeconds(m.position, p.media.duration);
                if (needed === null ||
                    (p.bufferAheadMs ?? 0) + 150 < needed * 1000) {
                  problems.push(`${device}: buffered ${((p.bufferAheadMs ?? 0) / 1000).toFixed(1)}s, need ${(needed ?? 2).toFixed(1)}s at restart`);
                }
              }
            }
            if (problems.length) return fail("Cannot resume: " + problems.join("; "));
          }
          room.state = {
            seq: room.state.seq + 1,
            position: m.position,
            at: now() + (m.action === "play" ? 800 : 0),
            playing:
              m.action === "play" ||
              (m.action === "seek" && room.state.playing),
            reason: m.action,
          };
          broadcast(room);
        }
      } catch {
        fail("Invalid message");
      }
    });
    ws.on("close", () => {
      if (member && member.ws === ws) {
        member.ws = null;
        member.ready = member.role === "controller";
        member.playback = null;
        member.bufferAheadMs = null;
        member.left = now();
        // A reconnecting source re-announces its movie; never keep a stale
        // offer that could be approved into a dead stream URL.
        member.offer = null;
        if (room.source?.ownerId === member.id) {
          // Do not advertise an unreachable Android/Fire movie source.
          room.source = null;
          for (const m of room.members.values()) {
            m.ready = m.role === "controller";
            m.media = null;
            m.playback = null;
            m.bufferAheadMs = null;
            m.streaming = false;
          }
          pause(room, "Shared movie source disconnected; choose another source");
        } else {
          // A minimized, backgrounded or briefly disconnected playback screen
          // must not stop the movie. Keep the authoritative room clock moving;
          // the screen reconnects and resumes from the same state.
        }
        broadcast(room);
      }
    });
    ws.on("error", () => {});
  });
  const timer = setInterval(() => {
    for (const client of wss.clients) {
      if (client.alive === false) {
        client.terminate();
        continue;
      }
      client.alive = false;
      client.ping();
    }
    for (const [code, r] of rooms) {
      if (now() - r.touched > 7200000) {
        for (const m of r.members.values()) m.ws?.close();
        rooms.delete(code);
        continue;
      }
      for (const [id, m] of r.members)
        if (!m.ws && id !== r.host && now() - m.left > 60000)
          r.members.delete(id);
      broadcast(r);
    }
  }, 2000);
  timer.unref();
  // Push small peer snapshots periodically, independently of the 2s
  // heartbeat. 250ms client telemetry enables interactive shared diagnostics.
  const telemetryTimer = setInterval(() => {
    for (const room of rooms.values()) {
      if ([...room.members.values()].some((m) => m.ws?.readyState === WebSocket.OPEN))
        broadcast(room);
    }
  }, 300);
  telemetryTimer.unref();
  server.on("close", () => {
    clearInterval(timer);
    clearInterval(telemetryTimer);
    wss.close();
  });
  return { server, wss, rooms, setSharedMovie, get plexMovie() { return plexMovie; } };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server } = createApp();
  server.listen(
    Number(process.env.PORT || 8787),
    process.env.HOST || "127.0.0.1",
    () =>
      console.log(
        "Backseat Movies: port " +
          (process.env.PORT || 8787) +
          " (set HOST=0.0.0.0 for tablets)",
      ),
  );
}
