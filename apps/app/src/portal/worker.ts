/**
 * The portal's service worker (docs/slices/P2-02.md, decision 10; OFF-01; docs/plan/02-architecture.md §9),
 * served as `/sw.js`. It does what OFF-01 and OFF-02 ask of it and no more:
 *
 * - at its install it keeps `/offline` and the style sheets that page names, in a cache of its own;
 * - a navigation to a page of the portal that the network cannot answer is answered with that page, so that
 *   the installed portal starts without a connection and says so;
 * - it answers a request for one of those style sheets from its cache;
 * - push (docs/slices/P2-12.md, OFF-04): a push is shown with the sentence and the heading its payload gives
 *   and the mark of the portal; a click on it opens the address the payload names, one under
 *   `/notifications/`, in a window of the portal that is open or in a new one;
 * - reading offline (docs/slices/P2-05.md, choice 8): while a page of the portal is opened online, at most
 *   every 15 minutes, it reads the list of what the person's device may keep (`/portal/resources/offline`)
 *   and keeps in a second cache the list, the copy of each resource it names, their PDFs and recordings, and
 *   their style sheets; what the list no longer names is let go. A navigation to a resource without a
 *   connection is answered with its kept copy, and a kept file or recording is answered from the cache,
 *   by a range when the player asks for one.
 *
 * It keeps nothing of a person: the list and the copies are drawn without the account's name or handle, and
 * no other page behind the session is stored. The second cache is forgotten at a sign-out, and when the list
 * answers that the person is signed out or may read nothing. Every other request goes to the network as if
 * there were no worker. Its activation removes the caches of its earlier versions. Writing offline is a later
 * slice's (OFF-03).
 */
import { IDENTITY_PATHS } from '@platform/core/identity';

import { PORTAL_PAGES } from './nav.ts';

/** The page a navigation without a connection is answered with. */
export const OFFLINE_PATH = '/offline';

/** The name of the worker's cache; a new version of the worker names a new one. */
export const OFFLINE_CACHE = 'portal-offline-1';

/** The cache of what a device keeps for reading offline (docs/slices/P2-05.md, choice 8). */
export const READING_CACHE = 'portal-reading-1';

/** The list of what a device may keep: the page the worker reads, and shows for the resources offline. */
export const READING_LIST = '/portal/resources/offline';

/** How often, at most, the worker reads the list again while the portal is used online. */
export const READING_EVERY_MS = 15 * 60 * 1000;

/**
 * The paths whose navigations the worker answers when the network cannot: the pages of the portal's
 * manifest, and what lies under them.
 */
export const OFFLINE_PATHS: readonly string[] = Object.keys(PORTAL_PAGES);

/** The picture a push is shown with: the mark, as the installed portal's icon. */
export const PUSH_ICON = '/icons/icon-192.png';

/** Where a push leads when its payload names no address of a notification. */
export const PUSH_FALLBACK = '/notifications';

/** The worker's script. Every value it holds is written here as JSON. */
export function serviceWorkerScript(): string {
  return `'use strict';
const CACHE = ${JSON.stringify(OFFLINE_CACHE)};
const OFFLINE = ${JSON.stringify(OFFLINE_PATH)};
const PATHS = ${JSON.stringify(OFFLINE_PATHS)};
const READING = ${JSON.stringify(READING_CACHE)};
const LIST = ${JSON.stringify(READING_LIST)};
const EVERY = ${JSON.stringify(READING_EVERY_MS)};
const SIGN_OUT = ${JSON.stringify(IDENTITY_PATHS.signOut)};
const PUSH_ICON = ${JSON.stringify(PUSH_ICON)};
const PUSH_FALLBACK = ${JSON.stringify(PUSH_FALLBACK)};
// The moment the list was last read, kept as an entry of the reading cache under an address no page has.
const STAMP = LIST + '/read-at';
const RESOURCES = '/portal/resources';
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// What the list may name: a copy, a PDF, a recording. Nothing else is ever fetched from it.
const KEPT = new RegExp('^' + RESOURCES + '/' + ID + '/(offline|audio|files/(en|ro|es))\\\\?v=[0-9a-f-]+$');
const FILE = new RegExp('^' + RESOURCES + '/' + ID + '/(audio|files/(en|ro|es))$');
const PAGE = new RegExp('^' + RESOURCES + '/(' + ID + ')(/offline)?$');

function isPortal(url) {
  return url.origin === self.location.origin &&
    PATHS.some((path) => url.pathname === path || url.pathname.startsWith(path + '/'));
}

function isSheet(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/_astro/') &&
    url.pathname.endsWith('.css');
}

function sheetsOf(text) {
  return [...text.matchAll(/href="(\\/_astro\\/[^"]+\\.css)"/g)].map((found) => found[1]);
}

async function forget() {
  await caches.delete(READING);
}

async function keepSheets(cache, text) {
  for (const sheet of sheetsOf(text)) {
    if (await cache.match(sheet)) continue;
    try { await cache.add(sheet); } catch { /* kept at the next reading */ }
  }
}

// Reads the list and keeps what it names; a list that cannot be reached leaves what is kept as it is.
async function refresh() {
  const cache = await caches.open(READING);
  const stamp = await cache.match(STAMP);
  if (stamp && Date.now() - Number(await stamp.text()) < EVERY) return;
  let list;
  try {
    list = await fetch(LIST, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
  } catch {
    return;
  }
  if (list.type === 'opaqueredirect' || [401, 403, 404].includes(list.status)) {
    await forget();
    return;
  }
  if (list.status !== 200) return;
  const text = await list.clone().text();
  const wanted = new Set(
    [...text.matchAll(/data-keep="([^"]+)"/g)].map((found) => found[1]).filter((path) => KEPT.test(path)),
  );
  await cache.put(LIST, list);
  await keepSheets(cache, text);
  for (const path of wanted) {
    if (await cache.match(path)) continue;
    try {
      const answer = await fetch(path, { credentials: 'same-origin', redirect: 'manual' });
      if (answer.status !== 200) continue;
      if (path.includes('/offline?')) await keepSheets(cache, await answer.clone().text());
      await cache.put(path, answer);
    } catch { /* kept at the next reading */ }
  }
  for (const request of await cache.keys()) {
    const url = new URL(request.url);
    const path = url.pathname + url.search;
    if (path === LIST || path === STAMP || url.pathname.startsWith('/_astro/')) continue;
    if (!wanted.has(path)) await cache.delete(request);
  }
  await cache.put(STAMP, new Response(String(Date.now())));
}

// The kept copy for a navigation the network cannot answer: the address itself, the list for the resources,
// the copy of a resource for its page.
async function kept(url) {
  const cache = await caches.open(READING);
  const exact = await cache.match(url.pathname + url.search);
  if (exact) return exact;
  if (url.pathname === RESOURCES || url.pathname === LIST) return cache.match(LIST);
  const page = PAGE.exec(url.pathname);
  if (page) {
    for (const request of await cache.keys()) {
      if (new URL(request.url).pathname === RESOURCES + '/' + page[1] + '/offline') {
        return cache.match(request);
      }
    }
  }
  return undefined;
}

// A kept file answered by the range the player asks for.
async function ranged(answer, header) {
  const found = /^bytes=(\\d*)-(\\d*)$/.exec(header.trim());
  if (!found || (found[1] === '' && found[2] === '')) return answer;
  const blob = await answer.blob();
  const size = blob.size;
  const start = found[1] === '' ? Math.max(0, size - Number(found[2])) : Number(found[1]);
  const end = found[1] === '' || found[2] === '' ? size - 1 : Math.min(Number(found[2]), size - 1);
  if (start >= size || end < start) {
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + size } });
  }
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': answer.headers.get('Content-Type') || 'application/octet-stream',
      'Content-Length': String(end - start + 1),
      'Content-Range': 'bytes ' + start + '-' + end + '/' + size,
      'Accept-Ranges': 'bytes',
    },
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const page = await fetch(OFFLINE, { cache: 'no-store', credentials: 'omit' });
    if (!page.ok) throw new Error('The offline page did not load');
    const text = await page.clone().text();
    await cache.put(OFFLINE, page);
    await cache.addAll(sheetsOf(text));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(
      names.filter((name) => name !== CACHE && name !== READING).map((name) => caches.delete(name)),
    );
    await self.clients.claim();
  })());
});

// A push names its heading, its sentence, the address of its notification and its tag (docs/slices/P2-12.md);
// an address outside the notifications is not followed.
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const text = (value) => (typeof value === 'string' ? value : '');
  const url = text(data.url).startsWith(PUSH_FALLBACK + '/') ? text(data.url) : PUSH_FALLBACK;
  const options = { body: text(data.body), icon: PUSH_ICON, badge: PUSH_ICON, data: { url } };
  if (text(data.tag) !== '') options.tag = text(data.tag);
  event.waitUntil(self.registration.showNotification(text(data.title) || self.location.host, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const asked = event.notification.data && typeof event.notification.data.url === 'string'
    ? event.notification.data.url
    : PUSH_FALLBACK;
  const target = new URL(asked, self.location.origin);
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of open) {
      if (new URL(client.url).origin === self.location.origin && 'navigate' in client) {
        await client.focus();
        await client.navigate(target.href);
        return;
      }
    }
    await self.clients.openWindow(target.href);
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.method === 'POST' && url.pathname === SIGN_OUT) {
    event.waitUntil(forget());
    return;
  }
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && isPortal(url)) {
    event.waitUntil(refresh());
    event.respondWith(fetch(request).catch(async () => {
      const copy = await kept(url);
      if (copy) return copy;
      const page = await caches.match(OFFLINE, { cacheName: CACHE });
      return page ?? Response.error();
    }));
    return;
  }
  if (FILE.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(READING);
      const found = await cache.match(url.pathname + url.search);
      if (!found) return fetch(request);
      const range = request.headers.get('range');
      return range ? ranged(found, range) : found;
    })());
    return;
  }
  if (isSheet(url)) {
    event.respondWith((async () => {
      const found = await caches.match(request);
      return found ?? fetch(request);
    })());
  }
});
`;
}
