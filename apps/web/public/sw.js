/* Linkage Studio Service Worker — offline app shell + lazy atlas caching */

const ATLAS_CACHE = 'linkage-studio-atlas-v1';
const FONT_CACHE = 'linkage-studio-fonts-v1';
const IS_STRESS_SCOPE = self.registration.scope.includes('/stressTest/');
const SHELL_PREFIX = IS_STRESS_SCOPE ? 'linkage-studio-stresstest-shell-' : 'linkage-studio-shell-';

async function loadManifest() {
  try {
    const res = await fetch('./precache-manifest.json', { cache: 'no-store' });
    if (!res.ok) return { version: 'dev', urls: ['./', './index.html', './docs.html'] };
    return await res.json();
  } catch {
    return { version: 'fallback', urls: ['./', './index.html', './docs.html'] };
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const manifest = await loadManifest();
      const shellCacheName = `${SHELL_PREFIX}${manifest.version || 'v1'}`;
      const cache = await caches.open(shellCacheName);
      const urls = Array.isArray(manifest.urls) ? manifest.urls : ['./', './index.html'];
      // Cache each URL individually so one missing optional file never aborts install
      await Promise.all(
        urls.map(async (url) => {
          try {
            const req = new Request(url, { cache: 'reload' });
            const res = await fetch(req);
            if (res.ok) {
              await cache.put(req, res);
            }
          } catch {
            // Ignore transient fetch errors during install
          }
        }),
      );
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const manifest = await loadManifest();
      const activeShell = `${SHELL_PREFIX}${manifest.version || 'v1'}`;
      const keys = await caches.keys();
      await Promise.all(
        keys.map((key) => {
          if (key.startsWith(SHELL_PREFIX) && key !== activeShell) {
            return caches.delete(key);
          }
          return Promise.resolve(false);
        }),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, res.clone());
    }
    return res;
  } catch {
    return new Response('', { status: 504 });
  }
}

async function networkFirstNavigation(request) {
  try {
    const res = await fetch(request);
    if (res.ok) {
      const keys = await caches.keys();
      const shellKey = keys.find((k) => k.startsWith(SHELL_PREFIX));
      if (shellKey) {
        const cache = await caches.open(shellKey);
        cache.put(request, res.clone());
      }
    }
    return res;
  } catch {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    const url = new URL(request.url);
    if (url.pathname.endsWith('docs.html')) {
      const docs = await caches.match('./docs.html', { ignoreSearch: true });
      if (docs) return docs;
    }
    const fallback =
      (await caches.match('./index.html', { ignoreSearch: true })) ||
      (await caches.match('./', { ignoreSearch: true }));
    if (fallback) return fallback;
    return new Response('Offline — Linkage Studio cache unavailable.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain' },
    });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Keep root SW out of the /stressTest/ sub-app scope
  if (
    !IS_STRESS_SCOPE &&
    url.origin === self.location.origin &&
    (url.pathname.includes('/stressTest/') || url.pathname.endsWith('/stressTest'))
  ) {
    return;
  }

  // Navigation requests (app shell or docs page)
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  // Same-origin requests
  if (url.origin === self.location.origin) {
    // Synthesis worker script: network-first so updated worker code is never shadowed by old cache
    if (url.pathname.endsWith('/synth-worker.js')) {
      event.respondWith(
        (async () => {
          try {
            const res = await fetch(request);
            if (res.ok) {
              const keys = await caches.keys();
              const shellKey = keys.find((k) => k.startsWith(SHELL_PREFIX)) || `${SHELL_PREFIX}runtime`;
              const cache = await caches.open(shellKey);
              cache.put(request, res.clone());
            }
            return res;
          } catch {
            const cached = await caches.match(request, { ignoreSearch: true });
            return cached || new Response('', { status: 504 });
          }
        })(),
      );
      return;
    }

    // Atlas binaries & manifests: lazy cache-first (works for 4-bar and 6-bar atlases)
    if (url.pathname.includes('/atlas/')) {
      event.respondWith(cacheFirst(request, ATLAS_CACHE));
      return;
    }

    // Hashed Vite assets & static files: cache-first against precache
    event.respondWith(
      (async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        try {
          const res = await fetch(request);
          if (res.ok) {
            const keys = await caches.keys();
            const shellKey = keys.find((k) => k.startsWith(SHELL_PREFIX)) || `${SHELL_PREFIX}runtime`;
            const cache = await caches.open(shellKey);
            cache.put(request, res.clone());
          }
          return res;
        } catch {
          return new Response('', { status: 504 });
        }
      })(),
    );
    return;
  }

  // Optional external fonts: stale-while-revalidate with silent offline fallback
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(FONT_CACHE);
        const cached = await cache.match(request);
        const fetchPromise = fetch(request)
          .then((res) => {
            if (res.ok) cache.put(request, res.clone());
            return res;
          })
          .catch(() => cached || new Response('', { status: 204 }));
        return cached || fetchPromise;
      })(),
    );
  }
});
