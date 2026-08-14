const VERSION = "naturquiz-v4";
const SHELL_CACHE = `${VERSION}-shell`;
const DATA_CACHE = `${VERSION}-data`;
const PHOTO_CACHE = `${VERSION}-photos`;
const BASE = new URL("./", self.location);
const shellFiles = [
  "./",
  "./index.html",
  "./styles.css?v=30",
  "./catalog.js?v=2",
  "./species.js?v=7",
  "./taxonomy.js?v=4",
  "./features.js?v=2",
  "./features-extra.js?v=3",
  "./indicator-values.js?v=2",
  "./app.js?v=23",
  "./bird-audio.js?v=1",
  "./audio.js?v=10",
  "./spectrogram-worker.js?v=3",
  "./extras.js?v=11",
  "./profile.js?v=4",
  "./manifest.webmanifest?v=2",
  "./icons/icon.svg",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
].map(path => new URL(path, BASE).href);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.addAll(shellFiles)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key =>
        (key.startsWith("pflichtarten-") || key.startsWith("naturquiz-")) && !key.startsWith(VERSION)
      ).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

async function put(cacheName, request, response) {
  if (response.ok || response.type === "opaque") {
    const cache = await caches.open(cacheName);
    await cache.put(request, response.clone());
  }
  return response;
}

async function trim(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  await Promise.all(keys.slice(0, Math.max(0, keys.length - maxEntries)).map(key => cache.delete(key)));
}

async function networkFirst(request, cacheName, fallback) {
  try { return await put(cacheName, request, await fetch(request)); }
  catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    if (fallback) {
      const fallbackResponse = await caches.match(fallback);
      if (fallbackResponse) return fallbackResponse;
    }
    throw new Error("Offline and not cached");
  }
}

async function cacheFirst(request, cacheName, maxEntries) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await put(cacheName, request, await fetch(request));
  await trim(cacheName, maxEntries);
  return response;
}

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, SHELL_CACHE, new URL("./index.html", BASE).href));
    return;
  }

  // let the browser handle byte ranges for audio seeking
  if (request.destination === "audio") return;

  if (request.destination === "image" || request.destination === "font") {
    event.respondWith(cacheFirst(request, PHOTO_CACHE, 140));
    return;
  }

  if (url.origin !== self.location.origin || url.pathname.includes("/v1/") || url.pathname.includes("/w/api.php")) {
    event.respondWith(networkFirst(request, DATA_CACHE));
    return;
  }

  // stale-while-revalidate: serve cache instantly, update in background
  const cachedPromise = caches.match(request);
  const networkPromise = fetch(request).then(r => { put(SHELL_CACHE, request, r); return r; }).catch(() => null);
  event.respondWith(cachedPromise.then(c => c || networkPromise));
});
