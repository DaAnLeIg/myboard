const STATIC_CACHE = "myboard-static-v6-family";
const RUNTIME_CACHE = "myboard-runtime-v6-family";
const STATIC_ASSETS = ["/", "/manifest.json", "/icon-192.png", "/icon-512.png", "/privacy", "/library"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then(cache => cache.addAll(STATIC_ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith("myboard-") && key !== STATIC_CACHE && key !== RUNTIME_CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin ||
      url.pathname.startsWith("/api/") || request.headers.has("RSC") ||
      url.searchParams.has("_rsc")) return;
  const navigation = request.mode === "navigate";
  const immutable = url.pathname.startsWith("/_next/static/");
  const publicAsset = STATIC_ASSETS.includes(url.pathname) || request.destination === "image";
  if (!navigation && !immutable && !publicAsset) return;
  const cacheRequest = async () => {
    const cache = await caches.open(RUNTIME_CACHE);
    const cached = await caches.match(request);
    if (immutable && cached) return cached;
    try {
      const response = await fetch(request, navigation ? { cache: "no-store" } : undefined);
      if (response.ok && response.type === "basic" && !/no-store|private/i.test(response.headers.get("cache-control") ?? "")) {
        await cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch {
      if (cached) return cached;
      // Only the home route may use the home shell. Never return an image
      // to script/style requests or another room's cached document.
      if (navigation && url.pathname === "/") return (await caches.match("/")) || Response.error();
      return Response.error();
    }
  };
  event.respondWith(cacheRequest());
});
