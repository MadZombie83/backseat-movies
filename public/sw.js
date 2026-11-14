const CACHE = "backseat-shell-v10";
const SHELL = [
  "/",
  "/index.html",
  "/help.html",
  "/help.css",
  "/app.mjs",
  "/display.mjs",
  "/vendor/NoSleep.min.js",
  "/sync.mjs",
  "/style.css",
  "/manifest.webmanifest",
  "/icon.svg",
  "/brand.png",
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
  const url = new URL(e.request.url);
  if (
    e.request.method === "GET" &&
    url.origin === self.location.origin &&
    SHELL.includes(url.pathname)
  )
    e.respondWith(
      fetch(e.request).catch(() =>
        caches.match(e.request).then((r) => r || Response.error()),
      ),
    );
});
