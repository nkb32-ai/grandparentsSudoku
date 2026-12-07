// Offline cache for Grandmaster Sudoku.
// Strategy: serve from cache instantly, refresh the cache in the background,
// so the game always opens offline and picks up updates on the next launch.
// Bump CACHE_VERSION when the list of files below changes.
const CACHE_VERSION = 'v3';
const CACHE_NAME = `grandmaster-sudoku-${CACHE_VERSION}`;

const APP_FILES = [
    './',
    './index.html',
    './engine.js',
    './styles.css',
    './fonts.css',
    './fonts/inter.woff2',
    './fonts/jetbrains-mono.woff2',
    './fonts/newsreader.woff2',
    './fonts/newsreader-italic.woff2',
    './manifest.webmanifest',
    './icons/apple-touch-icon.png',
    './icons/icon-192.png',
    './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(APP_FILES))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(
                keys.filter((k) => k.startsWith('grandmaster-sudoku-') && k !== CACHE_NAME)
                    .map((k) => caches.delete(k))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        // Page loads (any URL in scope) are answered with the cached app page
        const cacheKey = request.mode === 'navigate' ? './index.html' : request;
        const cached = await cache.match(cacheKey, { ignoreSearch: true });

        const refresh = fetch(request)
            .then((response) => {
                if (response.ok) cache.put(cacheKey, response.clone());
                return response;
            })
            .catch(() => null);

        if (cached) {
            event.waitUntil(refresh);
            return cached;
        }
        return (await refresh) || Response.error();
    })());
});
