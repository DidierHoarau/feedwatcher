const CACHE_VERSION = "fw-v4";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const DYNAMIC_CACHE = `${CACHE_VERSION}-dynamic`;

// Static assets to pre-cache
const STATIC_ASSETS = [
  "/",
  "/manifest.json",
  "/icon.png",
  "/images/icon-512.png",
];

// Install: pre-cache static assets
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    }),
  );
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter(
            (name) =>
              name.startsWith("fw-") &&
              name !== STATIC_CACHE &&
              name !== DYNAMIC_CACHE,
          )
          .map((name) => caches.delete(name)),
      );
    }),
  );
  self.clients.claim();
});

// Page signals (logout / login change): drop every cached API response so
// the next user on a shared browser never sees the previous user's data.
self.addEventListener("message", (event) => {
  if (event.data?.type === "FW_CLEAR_API_CACHE") {
    event.waitUntil(caches.delete(DYNAMIC_CACHE));
  }
});

// Fetch: strategy depends on request type
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Skip non-GET requests
  if (request.method !== "GET") return;

  // Authenticated requests are never cached (network only)
  if (request.headers.get("authorization")) return;

  // Skip API mutations
  if (
    url.pathname.includes("/users/session") ||
    request.method === "PUT" ||
    request.method === "POST" ||
    request.method === "DELETE"
  ) {
    return;
  }

  // The Nuxt build manifest is the update signal: fetch it from the network
  // and never store it, so a probe can never read a stale build id.
  if (url.pathname.startsWith("/_nuxt/builds/")) {
    event.respondWith(fetch(request));
    return;
  }

  // Page navigations are network-first with offline fallback. Classified before
  // any API/cache matching: SPA routes like /sources/<id> share path segments
  // with API route names and must never be served stale from the dynamic cache.
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, STATIC_CACHE));
    return;
  }

  // Static assets (JS, CSS, fonts, images): Cache-first
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // Server status must always be live: network-only, never cached.
  if (isNetworkOnlyApiRequest(url)) {
    event.respondWith(networkOnly(request));
    return;
  }

  // Live API GETs (nav counters, processor status): Network-first, so a single
  // request returns fresh data; the cache is only used as offline fallback
  if (isLiveApiRequest(url)) {
    event.respondWith(networkFirst(request, DYNAMIC_CACHE));
    return;
  }

  // API GET requests: Stale-while-revalidate
  if (isApiRequest(url)) {
    event.respondWith(staleWhileRevalidate(request, DYNAMIC_CACHE));
    return;
  }
});

function isStaticAsset(url) {
  // The build manifest must never be treated as a static asset
  if (url.pathname.startsWith("/_nuxt/builds/")) return false;
  return (
    /\.(js|css|png|jpg|jpeg|svg|ico|woff2?|ttf|eot)(\?.*)?$/.test(
      url.pathname,
    ) || url.pathname.startsWith("/_nuxt/")
  );
}

function isNetworkOnlyApiRequest(url) {
  return url.pathname === "/api/status" || url.pathname.endsWith("/api/status");
}

// Endpoints polled to detect changes: must not be served one generation late
function isLiveApiRequest(url) {
  return (
    url.pathname.includes("/sources/labels/counts/") ||
    url.pathname.includes("/processors/status")
  );
}

function isApiRequest(url) {
  return url.pathname.startsWith("/api/");
}

// Cache-first: try cache, fall back to network (and cache response)
async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(cacheName);
    cache.put(request, response.clone());
  }
  return response;
}

function offlineResponse() {
  return new Response("Offline", { status: 503 });
}

async function networkOnly(request) {
  try {
    return await fetch(request);
  } catch {
    return offlineResponse();
  }
}

// Network-first: try network, fall back to cache
async function networkFirst(request, cacheName) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    return cached || offlineResponse();
  }
}

// Stale-while-revalidate: return cache immediately, update in background
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const fetchPromise = fetch(request)
    .then((response) => {
      if (response.ok) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => cached || offlineResponse());

  return cached || fetchPromise;
}

// Web Push: show incoming push notifications (title/body/tag from the server
// payload); a byte-change to this file is enough for browsers to pick it up.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (err) {
    data = { title: "FeedWatcher", body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "FeedWatcher", {
      body: data.body || "",
      icon: "/icon.png",
      badge: "/icon.png",
      tag: data.tag,
      data: { url: data.url || "/" },
    })
  );
});

// Focus an existing window (navigating it to the payload URL), otherwise open it.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          if ("navigate" in client) {
            await client.navigate(url);
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
