const CACHE = "backseat-shell-v5";
const SHELL = [
  "/",
  "/index.html",
  "/app.mjs",
  "/display.mjs",
  "/vendor/NoSleep.min.js",
  "/sync.mjs",
  "/style.css",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/brand-logo.png",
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
