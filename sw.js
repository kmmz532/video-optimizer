const PREFIX = 'video-optimizer:' + self.registration.scope + ':';
const SHELL = PREFIX + 'shell-v36';
const MEDIA = PREFIX + 'media-1.66.7';
const COMPAT = PREFIX + 'compat-0.12.10';
const files = ['./index.html','./app.js','./assets/style.css','./assets/settings.js','./assets/timeline.js','./assets/detail-analysis.js','./assets/media-worker.js','./assets/gpu-enhance.js','./assets/worker-client.js','./assets/compatibility.js','./assets/pwa.js','./assets/theme.js','./assets/progress.js','./assets/help.js','./assets/icon.svg','./assets/icon-192.png','./assets/icon-512.png','./assets/icon-maskable.png','./manifest.webmanifest'];
const urls = new Set(files.map(path => new URL(path,self.registration.scope).href));
const indexURL = new URL('./index.html',self.registration.scope).href;
const compatPaths = ['/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.js','/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.wasm'];
self.addEventListener('install', event => event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(files.map(path => new Request(new URL(path,self.registration.scope), {cache:'reload'}))))));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(PREFIX) && ![SHELL,MEDIA,COMPAT].includes(key)) await caches.delete(key);
  // Migration: remove large legacy WASM from the formerly mixed media cache.
  if (await caches.has(MEDIA)) {
    const media = await caches.open(MEDIA);
    for (const req of await media.keys()) if (compatPaths.includes(new URL(req.url).pathname)) await media.delete(req);
  }
  await self.clients.claim();
})()));
self.addEventListener('message', event => { if (event.data === 'SKIP_WAITING') self.skipWaiting(); });

async function cachedMedia(req, name, optional = false) {
  // The optional cache exists only after explicit user opt-in. Do not populate HTTP cache
  // for large compatibility assets by default. Keep the loaded core in the worker session.
  if (optional && !await caches.has(name)) return fetch(req,{cache:'no-store'});
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const response = await fetch(req);
  if (response.ok) {
    // Disk quota or a disabled optional cache must not prevent processing.
    try { if (!optional || await caches.has(name)) await cache.put(req,response.clone()); } catch {}
  }
  return response;
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.mode === 'navigate' && url.href.startsWith(self.registration.scope)) {
    event.respondWith(caches.open(SHELL).then(cache => cache.match(indexURL)).then(hit => hit || fetch(req)));
  } else if (urls.has(url.href)) {
    event.respondWith(caches.open(SHELL).then(cache => cache.match(req)).then(hit => hit || fetch(req)));
  } else if (url.origin === 'https://cdn.jsdelivr.net' && url.pathname === '/npm/mediabunny@1.66.7/+esm') {
    event.respondWith(cachedMedia(req,MEDIA));
  } else if (url.origin === 'https://cdn.jsdelivr.net' && compatPaths.includes(url.pathname)) {
    // Explicit offline download streams directly to CacheStorage in the page.
    // Bypass this handler to avoid storing the same response twice.
    if (req.cache !== 'no-store') event.respondWith(cachedMedia(req,COMPAT,true));
  }
});
