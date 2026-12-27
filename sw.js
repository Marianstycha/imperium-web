// IMPERIUM — service worker: statické soubory z cache, hra se otevře i při výpadku.
// Online multiplayer vyžaduje připojení (stav drží server) — SW nikdy necachuje RPC volání.
const CACHE = "imperium-v4";
const ASSETS = ["./", "index.html", "style.css?v=4", "config.js?v=4", "js/questions.js?v=4", "js/mapdata.js?v=4", "js/engine.js?v=4", "js/server.js?v=4", "js/backend.js?v=4", "js/app.js?v=4", "assets/icon.svg", "manifest.webmanifest"];
self.addEventListener("install", e=>{ e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())); });
self.addEventListener("activate", e=>{ e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())); });
self.addEventListener("fetch", e=>{
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.pathname.includes("/rest/v1/")) return; // RPC nikdy z cache
  e.respondWith(caches.match(e.request).then(hit=> hit || fetch(e.request).then(r=>{ const copy = r.clone(); caches.open(CACHE).then(c=>c.put(e.request, copy)); return r; }).catch(()=>caches.match("index.html"))));
});
