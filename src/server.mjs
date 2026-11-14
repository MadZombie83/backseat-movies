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
    "display.mjs",
    "vendor/NoSleep.min.js",
    "vendor/NoSleep.LICENSE.txt",
    "sync.mjs",
    "style.css",
    "sw.js",
    "manifest.webmanifest",
    "icon.svg",
    "brand.png",
  ].map((f) => [
    "/" + f,
    readFileSync(fileURLToPath(new URL("../public/" + f, import.meta.url))),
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
    const stream = /^\/stream\/(\d{6})\/([a-f0-9]{48})$/.exec(path);
    if (stream) {
      const movie = coordinator.movieForStream(stream[1], stream[2]);
      if (movie) return serveSharedMovie(req, res, movie);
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
        `${process.env.TLS_CERT ? "https" : "http"}://${req.headers.host}`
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
  return { server, wss, rooms: coordinator.rooms };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { server } = createApp({
    sharedMoviePath: process.env.BACKSEAT_SHARED_MOVIE,
  });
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
