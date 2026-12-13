/**
 * The portal's service worker (docs/slices/P2-02.md, decision 10; OFF-01; docs/plan/02-architecture.md §9),
 * served as `/sw.js`. It does what OFF-01 asks of it and no more:
 *
 * - at its install it keeps `/offline` and the style sheets that page names, in a cache of its own;
 * - a navigation to a page of the portal that the network cannot answer is answered with that page, so that
 *   the installed portal starts without a connection and says so;
 * - it answers a request for one of those style sheets from its cache.
 *
 * It keeps nothing of a person: no page behind the session is stored, and every other request goes to the
 * network as if there were no worker. Its activation removes the caches of its earlier versions. Reading
 * resources offline, writing offline and push are later slices' (OFF-02 to OFF-04).
 */
import { PORTAL_PAGES } from './nav.ts';

/** The page a navigation without a connection is answered with. */
export const OFFLINE_PATH = '/offline';

/** The name of the worker's cache; a new version of the worker names a new one. */
export const OFFLINE_CACHE = 'portal-offline-1';

/**
 * The paths whose navigations the worker answers when the network cannot: the pages of the portal's
 * manifest, and what lies under them.
 */
export const OFFLINE_PATHS: readonly string[] = Object.keys(PORTAL_PAGES);

/** The worker's script. Every value it holds is written here as JSON. */
export function serviceWorkerScript(): string {
  return `'use strict';
const CACHE = ${JSON.stringify(OFFLINE_CACHE)};
const OFFLINE = ${JSON.stringify(OFFLINE_PATH)};
const PATHS = ${JSON.stringify(OFFLINE_PATHS)};

function isPortal(url) {
  return url.origin === self.location.origin &&
    PATHS.some((path) => url.pathname === path || url.pathname.startsWith(path + '/'));
}

function isSheet(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/_astro/') &&
    url.pathname.endsWith('.css');
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch(OFFLINE, { cache: 'no-store', credentials: 'omit' });
    if (!page.ok) throw new Error('The offline page did not load');
    const text = await page.clone().text();
    const sheets = [...text.matchAll(/href="(\\/_astro\\/[^"]+\\.css)"/g)].map((found) => found[1]);
    await cache.put(OFFLINE, page);
    await cache.addAll(sheets);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate' && isPortal(url)) {
    event.respondWith(fetch(request).catch(async () => {
      const kept = await caches.match(OFFLINE, { cacheName: CACHE });
      return kept ?? Response.error();
    }));
    return;
  }
  if (isSheet(url)) {
    event.respondWith((async () => {
      const kept = await caches.match(request, { cacheName: CACHE });
      return kept ?? fetch(request);
    })());
  }
});
`;
}
