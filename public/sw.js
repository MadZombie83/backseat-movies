const CACHE = "backseat-shell-v10";
const SHELL = [
  "/",
  "/index.html",
  "/app.mjs",
  "/display.mjs",
  "/vendor/NoSleep.min.js",
  "/vendor/qrcode.js",
  "/sync.mjs",
  "/playback-metrics.mjs",
  "/pause-recovery.mjs",
  "/rolling-cache.mjs",
  "/style.css",
  "/manifest.webmanifest",
  "/icon.svg",
];
self.addEventListener("install", (e) =>
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL))),
);
self.addEventListener("activate", (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("fetch", (e) => {
  if (
    e.request.method === "GET" &&
    new URL(e.request.url).origin === self.location.origin
  )
    e.respondWith(
      fetch(e.request).catch(() =>
        caches.match(e.request).then((r) => r || Response.error()),
      ),
    );
});
