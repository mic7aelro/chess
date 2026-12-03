/*
 * Offline support for the app (hand-written: Serwist, the Next.js-recommended plugin, needs webpack
 * and this app builds with Turbopack).
 *
 *   page (navigations)            network first, cached copy when offline
 *   /_next/static/*, /stockfish/*  cache first — content-hashed or versioned, so never stale
 *   icons, manifest                cached, refreshed in the background
 *   everything else (APIs, other origins) is left to the network
 *
 * On install the page and every asset it references are cached, plus the Lite engine, so the app
 * opens and reviews games with no connection after one visit. Bump VERSION to drop old caches.
 */
const VERSION = 'v1';
const PAGES = `pages-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const MAX_ASSETS = 400;
const NAV_TIMEOUT_MS = 3500;

const ENGINE = ['/stockfish/stockfish-19-lite-single.js', '/stockfish/stockfish-19-lite-single.wasm', '/stockfish/stockfish-19-single.js'];
const STATIC_FILES = ['/manifest.webmanifest', '/icon.svg', '/apple-icon.png', '/icons/icon-192.png', '/icons/icon-512.png'];

const isAsset = (url) => url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/stockfish/');
const isStaticFile = (url) => STATIC_FILES.includes(url.pathname);

/**
 * Every /_next/static URL a page's HTML references (scripts, styles, fonts). The RSC payload inlined
 * in the HTML names some chunks relative to /_next/ ("static/chunks/…"), so match both forms.
 */
function assetsIn(html) {
  const found = new Set();
  for (const m of html.matchAll(/(?:\/_next\/)?static\/(?:chunks|media|css)\/[^"'\s)\\]+/g)) {
    found.add('/_next/' + m[0].replace(/^\/_next\//, ''));
  }
  return [...found];
}

async function cacheAll(cacheName, urls) {
  const cache = await caches.open(cacheName);
  await Promise.all(urls.map(async (url) => {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (res.ok) await cache.put(url, res);
    } catch { /* best effort: a missing asset is fetched again at runtime */ }
  }));
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const res = await fetch('/', { cache: 'no-cache' });
    if (res.ok) {
      const html = await res.clone().text();
      await (await caches.open(PAGES)).put('/', res);
      await cacheAll(ASSETS, [...assetsIn(html), ...ENGINE]);
    }
    await cacheAll(PAGES, STATIC_FILES);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([PAGES, ASSETS]);
    for (const name of await caches.keys()) {
      // Leave other caches alone (the full engine lives in "stockfish-*").
      if ((name.startsWith('pages-') || name.startsWith('assets-')) && !keep.has(name)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function page(request) {
  const cache = await caches.open(PAGES);
  try {
    const res = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NAV_TIMEOUT_MS)),
    ]);
    if (res.ok) {
      // One page app: every navigation is "/". Keep the newest copy and the assets it needs.
      const html = await res.clone().text();
      await cache.put('/', res.clone());
      cacheAll(ASSETS, assetsIn(html)).then(() => trim(ASSETS, MAX_ASSETS));
    }
    return res;
  } catch {
    return (await cache.match('/')) || new Response('Offline, and this page has not been cached yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
  }
}

async function asset(request) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(request, { ignoreSearch: request.url.includes('/stockfish/') });
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok && res.type === 'basic') {
    await cache.put(request, res.clone());
    trim(ASSETS, MAX_ASSETS);
  }
  return res;
}

async function staticFile(request) {
  const cache = await caches.open(PAGES);
  const hit = await cache.match(request, { ignoreSearch: true }); // Next adds a version query to icon URLs
  const refresh = fetch(request).then((res) => { if (res.ok) cache.put(request, res.clone()); return res; }).catch(() => null);
  return hit || (await refresh) || new Response('', { status: 504 });
}

// The page sends the assets it loaded before this worker took control (first visit) so they're kept too.
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'cache-assets' || !Array.isArray(event.data.urls)) return;
  const urls = event.data.urls
    .map((u) => { try { return new URL(u, self.location.origin); } catch { return null; } })
    .filter((u) => u && u.origin === self.location.origin && isAsset(u))
    .map((u) => u.pathname);
  event.waitUntil(cacheAll(ASSETS, urls));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') event.respondWith(page(request));
  else if (isAsset(url)) event.respondWith(asset(request));
  else if (isStaticFile(url)) event.respondWith(staticFile(request));
});
