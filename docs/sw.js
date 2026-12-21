// Network first so updates show up when online; the cached copy is used offline.
// cache:"reload" skips the browser's own cache. GitHub Pages keeps a page for 10 minutes,
// and without this a phone stays on the previous plan after a publish.
const CACHE = "trips-v2";
const SHELL = ["./", "./app.js", "./app.css", "./manifest.webmanifest", "./icons/icon-192.png"];

self.addEventListener("install", (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  // A fresh Request: passing the navigation request through with a new cache mode is rejected.
  const fresh = new Request(e.request.url, { credentials: e.request.credentials, cache: "reload" });
  e.respondWith(
    fetch(fresh)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match("./")))
  );
});
