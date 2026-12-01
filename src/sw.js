const CACHE_NAME = __CACHE_NAME__;
const APP_SHELL = new URL('./index.html', self.location).href;
const ASSETS = __ASSETS__;
const ASSET_URLS = new Set(ASSETS.map((p) => new URL(p, self.location).href));

async function precache() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all([
    cache.add(new Request(APP_SHELL, { cache: 'reload' })),
    cache.addAll(ASSETS),
  ]);
  await self.skipWaiting();
}

async function cleanupCaches() {
  const keys = await caches.keys();
  await Promise.all(
    keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
  );
  await self.clients.claim();
}

async function matchShell() {
  const cache = await caches.open(CACHE_NAME);
  return cache.match(APP_SHELL);
}

async function handleNavigate(request) {
  try {
    const response = await fetch(request);
    if (response.ok) return response;
    return (await matchShell()) || response;
  } catch {
    return matchShell();
  }
}

async function handleAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  return (await cache.match(request)) || fetch(request);
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(cleanupCaches());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(request));
  } else if (ASSET_URLS.has(url.href)) {
    event.respondWith(handleAsset(request));
  }
});
