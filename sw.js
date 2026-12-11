/* Freight Baron — offline shell.
   Network first, so a deploy is never served stale while you are online;
   the cache is the fallback, so the game still opens with no signal. */
const CACHE = "freight-baron-v5";
const SHELL = [
  "./index.html",
  "./manifest.webmanifest",
  "./assets/styles.css",
  "./assets/format.js",
  "./assets/dock.js",
  "./assets/data.js",
  "./assets/world.js",
  "./assets/game.js",
  "./assets/ui.js",
  "./assets/icon.svg",
  "./assets/icon-180.png",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
];

self.addEventListener("install", (event) => {
  // One file at a time: a single refused URL must not cost us the whole shell.
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => undefined))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    // no-cache revalidates every file, so a worker can never pin a stale build.
    fetch(request, { cache: "no-cache" })
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
        }
        return response;
      })
      .catch(() =>
        caches
          .match(request)
          .then((hit) => hit || (request.mode === "navigate" ? caches.match("./index.html") : undefined))
      )
  );
});
