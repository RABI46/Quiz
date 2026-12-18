/* Le cache de chaque version contient une coque cohérente hors ligne.
 * Incrémenter VERSION à chaque modification publiée. Les vidéos restent
 * hors cache applicatif : lecture à la demande et requêtes Range natives. */
const VERSION = "28";
const CACHE = `quiz-pse-v${VERSION}`;

const CORE = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./questions.js",
  "./manifest.webmanifest",
  "./icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./assets/noel-sapin.svg",
  "./assets/noel-boules.svg",
  "./assets/noel-flocon.svg",
];

const scope = self.registration.scope;
const indexUrl = new URL("./index.html", scope).href;
const shell = new Set(CORE.map((path) => new URL(path, scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) =>
    cache.addAll(CORE.map((path) => new Request(new URL(path, scope), { cache: "reload" })))
  ));
});

/* Le client autorise l'activation à l'accueil. Les autres onglets rechargent
 * à leur tour seulement à l'accueil ; sans client il s'active naturellement. */
self.addEventListener("message", (event) => {
  if (event.data?.type === "QUIZ_PSE_ACTIVATE" && event.source?.url?.startsWith(scope)) {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith("quiz-pse-v") && key !== CACHE)
      .map((key) => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    url.search = "";
    if (url.href !== scope && url.href !== indexUrl) return;
    event.respondWith(caches.open(CACHE).then(async (cache) =>
      (await cache.match(indexUrl)) || fetch(request)
    ));
    return;
  }

  if (!shell.has(url.href) || request.headers.has("Range")) return;
  event.respondWith(caches.open(CACHE).then(async (cache) =>
    (await cache.match(request)) || fetch(request)
  ));
});
