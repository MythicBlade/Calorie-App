const CACHE_NAME = "macropulse-shell-v2";
const SHELL_ASSETS = [
  "/",
  "/strategy",
  "/manifest.webmanifest",
  "/icon-192.svg",
  "/icon-512.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(SHELL_ASSETS.map((asset) => cache.add(asset)))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      ),
      self.clients.claim(),
    ])
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Bypass SW completely for API calls, Next.js RSC/prefetch payloads, and dev HMR
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_next/webpack-hmr") ||
    url.searchParams.has("_rsc") ||
    request.headers.get("RSC") ||
    request.headers.get("Next-Router-Prefetch") ||
    request.headers.get("Next-Router-Segment-Prefetch")
  ) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        const cacheControl = response.headers.get("cache-control") || "";
        if (
          response.status === 200 &&
          response.type === "basic" &&
          !cacheControl.includes("no-store")
        ) {
          const clone = response.clone();
          event.waitUntil(
            caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(request, clone))
              .catch(() => undefined)
          );
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;

        if (request.mode === "navigate") {
          const fallbackBody =
            "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Offline — MacroPulse</title></head><body style='font-family:sans-serif;padding:2rem;text-align:center'><h1>You are offline</h1><p>Reconnect to load this page or view cached logs.</p></body></html>";
          return new Response(fallbackBody, {
            status: 503,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }

        return new Response("Offline", { status: 503 });
      })
  );
});
