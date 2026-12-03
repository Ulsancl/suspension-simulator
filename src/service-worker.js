/* CACHE and SHELL are supplied by the production build. */
const CACHE_PREFIX = 'suspension-lab-';

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  try {
    // addAll commits together after every response has matched this build.
    await cache.addAll(SHELL.map(([url, integrity]) => new Request(url, {
      cache: 'reload', integrity, mode: 'same-origin', redirect: 'error',
    })));
  } catch (error) {
    await caches.delete(CACHE);
    throw error;
  }
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE).map(key => caches.delete(key)));
  await self.clients.claim();
})()));

async function cachedResponse(request) {
  // These are verified static files. Their bytes are independent of request headers.
  return caches.open(CACHE).then(cache => cache.match(request, { ignoreVary: true })).catch(() => undefined);
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // Online HTML can arrive before its assets. Only install may update the offline shell.
    event.respondWith(fetch(request).catch(() => cachedResponse('/')));
    return;
  }
  event.respondWith(cachedResponse(request).then(cached => cached || fetch(request)));
});
