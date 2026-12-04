/* FUSION//IRAN service worker. Relative scope; works on any host path (GitHub Pages, githack, localhost).
   - App shell: network-first (8 s), falling back to the last saved copy so the app opens offline.
   - data/*.json: stale-while-revalidate (instant launch, offline-safe); a request with header x-fresh:1 is network-first. Saved copies carry x-sw-fetched (ms) so the UI can show "as of".
   - CDN libraries/fonts: cache-first. Map tiles: cache-first, capped.
   - Live APIs (Polymarket, GDELT): never touched by the SW, so a cached price can't be shown as LIVE. */
const V = "fusion-v4";
const TILES = "fusion-tiles-v1";
const SHELL = ["index.html", "assets/app.js", "assets/styles.css", "manifest.webmanifest",
  ...["meta","scenarios","ensemble","indicators","signals","markets","oil","timeline","qatar","posture","changers","grading","sources","news_snapshot","geo","graph"].map(f => `data/${f}.json`)];
const CDN = ["https://unpkg.com/leaflet@1.9.4/dist/leaflet.css", "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js", "https://unpkg.com/split.js@1.6.5/dist/split.min.js",
  "https://unpkg.com/cytoscape@3.30.2/dist/cytoscape.min.js", "https://unpkg.com/layout-base@2.0.1/layout-base.js", "https://unpkg.com/cose-base@2.2.0/cose-base.js", "https://unpkg.com/cytoscape-fcose@2.2.0/cytoscape-fcose.js",
  "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Inter:wght@400;500;600&display=swap"];

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(V);
    await Promise.allSettled([
      ...SHELL.map(u => fetch(new Request(u, { cache: "reload" })).then(async r => { if (!r.ok) return; if (u.startsWith("data/")) return putData(u, r); if (u === "index.html" && !/FUSION\/\/IRAN/.test(await r.clone().text())) return; return c.put(u, r); })),
      ...CDN.map(u => fetch(new Request(u, { mode: "no-cors" })).then(r => c.put(u, r)))
    ]);
    self.skipWaiting();
  })());
});
self.addEventListener("activate", e => {
  e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== V && k !== TILES) await caches.delete(k); await self.clients.claim(); })());
});

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
async function fromCache(req, mark) {
  const c = await caches.open(V);
  let r = await c.match(req, { ignoreSearch: true });
  if (!r && req.mode === "navigate") r = await c.match("index.html");
  if (!r) return null;
  if (!mark) return r;
  const h = new Headers(r.headers); h.set("x-sw-cache", "1");
  return new Response(await r.blob(), { status: r.status, statusText: r.statusText, headers: h });
}
async function networkFirst(req) {
  try {
    const res = await withTimeout(fetch(req), 8000);
    if (res && res.ok) {
      // never save a host interstitial / error page as the app shell
      let good = true;
      if (req.mode === "navigate" || (res.headers.get("content-type") || "").includes("text/html")) good = /FUSION\/\/IRAN/.test(await res.clone().text());
      if (good) { const c = await caches.open(V); c.put(new URL(req.url).pathname.endsWith("/") ? "index.html" : req, res.clone()).catch(() => {}); }
    }
    return res;
  } catch (err) {
    const hit = await fromCache(req, true);
    if (hit) return hit;
    throw err;
  }
}
async function putData(key, res) {
  const h = new Headers(res.headers); h.set("x-sw-fetched", String(Date.now()));
  const c = await caches.open(V); await c.put(key, new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: h }));
}
function mark(r, how) { const h = new Headers(r.headers); h.set("x-sw-cache", how || "1"); return r.blob().then(b => new Response(b, { status: r.status, statusText: r.statusText, headers: h })); }
async function dataSWR(e) {
  const req = e.request, c = await caches.open(V), hit = await c.match(req, { ignoreSearch: true });
  const upd = withTimeout(fetch(req.url, { cache: "no-store" }), 8000).then(async r => { if (r.ok) await putData(req.url.split("?")[0], r.clone()); return r; });
  if (req.headers.get("x-fresh")) { try { return await upd; } catch (err) { if (hit) return mark(hit, "offline"); throw err; } }
  if (hit) { e.waitUntil(upd.catch(() => {})); return mark(hit, "swr"); }
  return upd;
}
async function cacheFirst(req, name, cap) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === "opaque")) {
    c.put(req, res.clone()).then(async () => { if (cap) { const ks = await c.keys(); if (ks.length > cap) for (const k of ks.slice(0, ks.length - cap)) await c.delete(k); } }).catch(() => {});
  }
  return res;
}
self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  const u = new URL(req.url);
  if (u.origin === self.location.origin) {
    if (u.pathname.endsWith("/sw.js")) return;
    if (/\/data\/[^/]+\.json$/.test(u.pathname)) { e.respondWith(dataSWR(e)); return; }
    e.respondWith(networkFirst(req)); return;
  }
  if (/(^|\.)arcgisonline\.com$/.test(u.hostname)) { e.respondWith(cacheFirst(req, TILES, 160)); return; }
  if (/^(unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(u.hostname)) { e.respondWith(cacheFirst(req, V)); return; }
  // everything else (live APIs) goes straight to the network
});
