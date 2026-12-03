/* Service worker «Читальни».
 *
 * - Precache оболочки: '/', '/shelf', '/about', манифест.
 * - Статика (/_next/static, /covers, /icons) — cache-first.
 * - GET /api/books* (в т.ч. /api/books/:id/content) — network-first
 *   с fallback в кеш.
 * - Изменяющие запросы и остальное — pass-through (сеть).
 * - Навигация без сети отдаётся из кеша (оболочка).
 */

const VERSION = 'v1';
const SHELL_CACHE = `chitalnya-shell-${VERSION}`;
const STATIC_CACHE = `chitalnya-static-${VERSION}`;
const API_CACHE = `chitalnya-api-${VERSION}`;

const SHELL_URLS = ['/', '/shelf', '/about', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // add() может упасть для отдельного URL — не срываем установку целиком
      await Promise.allSettled(
        SHELL_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })),
        ),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('chitalnya-') && !key.endsWith(VERSION))
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

/* ---------- Стратегии ---------- */

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (networkError) {
    const cached = await cache.match(request);
    if (cached) return cached;
    return new Response(
      JSON.stringify({
        error: 'offline',
        message: 'Нет соединения — данных в кеше не оказалось.',
      }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }
}

/** Навигация: сеть, при офлайне — страница из кеша оболочки. */
async function navigationFallback(request) {
  try {
    return await fetch(request);
  } catch (networkError) {
    const cache = await caches.open(SHELL_CACHE);
    const exact = await cache.match(request);
    if (exact) return exact;
    const shell = await cache.match('/');
    if (shell) return shell;
    return new Response('Офлайн', { status: 503 });
  }
}

/* ---------- Маршрутизация ---------- */

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return; // POST/PUT/DELETE — только сеть

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Статика и обложки — cache-first
  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/covers/') ||
    url.pathname.startsWith('/icons/')
  ) {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
    return;
  }

  // Данные каталога и тексты книг — network-first + fallback в кеш
  if (url.pathname === '/api/books' || url.pathname.startsWith('/api/books/')) {
    event.respondWith(networkFirst(request, API_CACHE));
    return;
  }

  // Страницы: сеть, офлайн — из кеша оболочки
  if (request.mode === 'navigate') {
    event.respondWith(navigationFallback(request));
    return;
  }

  // Остальное (semantic-search — POST, bookmarks и т.п.) — pass-through
});
