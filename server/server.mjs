import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { networkInterfaces } from "node:os";
import http from "node:http";
import https from "node:https";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import { createCoordinator } from "./coordinator.mjs";
import { openSharedMovie, serveSharedMovie } from "./shared-media.mjs";
const assets = new Map(
  [
    "index.html",
    "help.html",
    "help.css",
    "app.mjs",
    "bug-report.mjs",
    "bug-report-ui.mjs",
    "display.mjs",
    "vendor/NoSleep.min.js",
    "vendor/qrcode.mjs",
    "vendor/hls.light.min.js",
    "vendor/hls.LICENSE.txt",
    "vendor/qrcode.LICENSE.txt",
    "vendor/NoSleep.LICENSE.txt",
    "sync.mjs",
    "style.css",
    "sw.js",
    "manifest.webmanifest",
    "icon.svg",
    "icon-192.png",
    "icon-512.png",
    "brand.png",
  ].map((f) => [
    "/" + f,
    readFileSync(fileURLToPath(new URL("../web/" + f, import.meta.url))),
  ]),
);
const mime = {
  html: "text/html",
  mjs: "text/javascript",
  js: "text/javascript",
  css: "text/css",
  webmanifest: "application/manifest+json",
  svg: "image/svg+xml",
  png: "image/png",
};
async function serveHls(req, res, hls, key) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405);
    res.end();
    return;
  }
  const job = new AbortController();
  res.on("close", () => job.abort());
  try {
    const resource = await hls.open(key, job.signal);
    if (!resource?.body) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      "Content-Type": resource.headers.get("Content-Type") || "video/mp2t",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") {
      await resource.body.cancel();
      res.end();
    } else {
      await pipeline(Readable.fromWeb(resource.body), res);
    }
  } catch {
    if (res.destroyed) return;
    if (!res.headersSent) res.writeHead(502);
    res.end();
  }
}

export function createApp({
  now = () => performance.now(),
  sharedMoviePath,
  takeLaunchMovie,
} = {}) {
  const coordinator = createCoordinator({
    now,
    sharedMovie: openSharedMovie(sharedMoviePath),
    takeLaunchMovie,
  });
  const handler = (req, res) => {
    const path = new URL(req.url, "http://local").pathname;
    const stream =
      /^\/stream\/(\d{6})\/([a-f0-9]{48})(?:\/hls\/(movie\.m3u8|\d+(?:\.m3u8)?))?$/.exec(
        path,
      );
    if (stream) {
      const movie = coordinator.movieForStream(stream[1], stream[2]);
      if (movie?.hls && stream[3])
        return void serveHls(req, res, movie.hls, stream[3]);
      if (movie && !movie.hls && !stream[3])
        return serveSharedMovie(req, res, movie);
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
  wss.on("connection", (ws, req) => {
    if (
      req.headers.origin &&
      req.headers.origin !==
        `${process.env.TLS_CERT && process.env.TLS_KEY ? "https" : "http"}://${req.headers.host}`
    ) {
      ws.close(1008, "Origin denied");
      return;
    }
    ws.alive = true;
    ws.on("pong", () => {
      ws.alive = true;
    });
    const connection = coordinator.connect({
      send(message) {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
      },
      close: (code, reason) => ws.close(code, reason),
    });
    ws.on("message", (raw) => connection.receive(raw.toString()));
    ws.on("close", connection.disconnect);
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
    coordinator.sweep();
  }, 2000);
  timer.unref();
  server.on("close", () => {
    clearInterval(timer);
    wss.close();
  });
  return {
    server,
    wss,
    rooms: coordinator.rooms,
    endRoom: coordinator.endRoom,
    replaceMovie: coordinator.replaceMovie,
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server } = createApp({
    sharedMoviePath: process.env.BACKSEAT_SHARED_MOVIE,
  });
  const host =
    process.env.HOST ||
    (process.argv.includes("--lan") ? "0.0.0.0" : "127.0.0.1");
  server.listen(Number(process.env.PORT || 8787), host, () => {
    const port = server.address().port;
    const scheme =
      process.env.TLS_CERT && process.env.TLS_KEY ? "https" : "http";
    if (host === "127.0.0.1") {
      console.log(`Backseat Movies: ${scheme}://127.0.0.1:${port}`);
      console.log(
        "For other devices on your private Wi-Fi, restart with npm start -- --lan.",
      );
      return;
    }
    const addresses =
      host === "0.0.0.0"
        ? Object.values(networkInterfaces())
            .flat()
            .filter((ip) => !ip.internal && ip.family === "IPv4")
            .map((ip) => ip.address)
        : [host];
    console.log(
      "Open one of these addresses on another device on the same Wi-Fi:",
    );
    for (const address of addresses)
      console.log(`  ${scheme}://${address}:${port}`);
    if (!addresses.length)
      console.log(
        "No network IPv4 address found. Connect to Wi-Fi and restart.",
      );
  });
}
