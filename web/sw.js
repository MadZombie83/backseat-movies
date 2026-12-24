const CACHE = "backseat-shell-v17";
const SHELL = [
  "/",
  "/index.html",
  "/help.html",
  "/help.css",
  "/app.mjs",
  "/bug-report.mjs",
  "/bug-report-ui.mjs",
  "/display.mjs",
  "/vendor/NoSleep.min.js",
  "/vendor/qrcode.mjs",
  "/vendor/hls.light.min.js",
  "/sync.mjs",
  "/style.css",
  "/manifest.webmanifest",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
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
