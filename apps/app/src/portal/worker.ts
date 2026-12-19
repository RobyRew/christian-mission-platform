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
 * - writing offline (docs/slices/P3-06.md; OFF-03, FIN-14): it carries the posts of the pages that write
 *   without a connection (a checklist's tick, an assignee's task, a team's new expense with its receipt),
 *   giving each a key made on the device. A post the network does not answer is kept, its fields and its
 *   photograph, in the device's IndexedDB with the person the form was drawn for, and answered with
 *   `/portal/sync`. What waits is sent again with the same key at the next page of the portal opened online,
 *   at a Background Sync where the browser has one, and with "Send now", for the person whose list it read
 *   last only. A write the server remembered (done, or refused by the rules) is let go; one refused before
 *   the rules are asked is held with its reason until the person removes it. A third cache keeps, from the
 *   list `/portal/sync` names (at most every 15 minutes, as the reading list), the pages written in without a
 *   connection; a navigation the network cannot answer to one of them, to "My tasks", to a task or to a
 *   team's new expense is answered with its kept page. `/portal/sync` itself is answered with the device's
 *   writes drawn into its list, from the rows of its `<template>`s.
 *
 * The reading copies are drawn without the account's name or handle; the pages kept for writing hold what is
 * the person's own and nothing of another person (docs/slices/P3-06.md, choice 7). No other page behind the
 * session is stored. The second and third caches and what waits are forgotten at a sign-out, the post of
 * the sessions page that signs out on every device included (review H5, P2-02.1); the second and
 * third caches are forgotten when the server answers that the session is gone, and the reading cache when its
 * list answers that the person may read nothing. Every other request goes to the network as if there were no
 * worker. Its activation removes the caches of its earlier versions.
 *
 * docs/hardening.md, review H4, P3-06.1: a session can end without a sign-out post (it expires, or it is ended
 * from another device), and the worker forgot what waits and the writing cache only at that post, so another
 * person signing in on the device could be shown the kept pages of the first and have the first's writes sent
 * with their own session (and held as refused). Before what waits is sent, the list is read again to learn who
 * is signed in now, and only that person's writes are sent.
 *
 * The second round of review H4 (the lead's ruling): the first round also deleted every queued write when the
 * server answered that the session was gone, so a person whose session lapsed while offline lost what they
 * wrote, photographs of receipts included, at the first page opened online before signing in again. Now, at
 * an answer that the session is gone (a redirect to the sign-in or a 401, on either list, on `/portal/sync` or
 * on a write sent from the queue), the reading and the writing caches are forgotten and what waits stays,
 * each write marked with the person who made it (`owner`). A write is sent only when that same person is
 * signed in again. The writes are dropped at a sign-out post, and those of every other person when a list
 * read from the server names the person signed in now (`dropOthers`). A navigation to the sign-in's callback,
 * where a new session is made, lets go of both caches, so the next page of the portal reads the lists of the
 * person now signed in, and with them lets go of another person's writes.
 */
import { IDENTITY_PATHS } from '@platform/core/identity';

import { SESSIONS_PATH } from '../components/portal/words.ts';
import { SYNC_PATH, SYNC_RECORDED_HEADER, SYNC_REPLAY_HEADER } from '../components/sync/paths.ts';

import { PORTAL_PAGES } from './nav.ts';

/**
 * The value of the field `action` of the sessions page's post that signs out on every device
 * (src/pages/account/sessions.astro); the worker forgets its caches and its queue at that post.
 */
export const SIGN_OUT_EVERYWHERE = 'everywhere';

/** The page a navigation without a connection is answered with. */
export const OFFLINE_PATH = '/offline';

/** The name of the worker's cache; a new version of the worker names a new one. */
export const OFFLINE_CACHE = 'portal-offline-1';

/** The cache of what a device keeps for reading offline (docs/slices/P2-05.md, choice 8). */
export const READING_CACHE = 'portal-reading-1';

/** The list of what a device may keep: the page the worker reads, and shows for the resources offline. */
export const READING_LIST = '/portal/resources/offline';

/** The cache of the pages a device keeps for writing without a connection (docs/slices/P3-06.md). */
export const WRITING_CACHE = 'portal-writing-1';

/** The device's queue of writes: its IndexedDB database and store. */
export const QUEUE_DATABASE = 'portal-sync';
export const QUEUE_STORE = 'writes';

/** The tag of the Background Sync that sends what waits. */
export const SYNC_TAG = 'portal-writes';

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
const SIGN_IN = ${JSON.stringify(IDENTITY_PATHS.signIn)};
const CALLBACK = ${JSON.stringify(IDENTITY_PATHS.callback)};
const SESSIONS = ${JSON.stringify(SESSIONS_PATH)};
const EVERYWHERE = ${JSON.stringify(SIGN_OUT_EVERYWHERE)};
const PUSH_ICON = ${JSON.stringify(PUSH_ICON)};
const PUSH_FALLBACK = ${JSON.stringify(PUSH_FALLBACK)};
const WRITING = ${JSON.stringify(WRITING_CACHE)};
const SYNC = ${JSON.stringify(SYNC_PATH)};
const QUEUE_DB = ${JSON.stringify(QUEUE_DATABASE)};
const QUEUE = ${JSON.stringify(QUEUE_STORE)};
const TAG = ${JSON.stringify(SYNC_TAG)};
const REPLAY = ${JSON.stringify(SYNC_REPLAY_HEADER)};
const RECORDED = ${JSON.stringify(SYNC_RECORDED_HEADER)};
// The moment the list was last read, kept as an entry of the reading cache under an address no page has.
const STAMP = LIST + '/read-at';
const RESOURCES = '/portal/resources';
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// What the list may name: a copy, a PDF, a recording. Nothing else is ever fetched from it.
const KEPT = new RegExp('^' + RESOURCES + '/' + ID + '/(offline|audio|files/(en|ro|es))\\\\?v=[0-9a-f-]+$');
const FILE = new RegExp('^' + RESOURCES + '/' + ID + '/(audio|files/(en|ro|es))$');
const PAGE = new RegExp('^' + RESOURCES + '/(' + ID + ')(/offline)?$');
// What the list of writing may name, and the posts the worker carries (docs/slices/P3-06.md).
const KEEP_WRITING = new RegExp(
  '^(/checklists/' + ID + '|/portal/money/' + ID + '/offline|/portal/tasks/offline|' + SYNC + ')$');
const WRITES = new RegExp(
  '^(/checklists/' + ID + '|/portal/money/' + ID + '/(new|offline)|/portal/tasks(/offline)?|' +
  '/portal/team/tasks/' + ID + ')$');
const NEW_EXPENSE = new RegExp('^/portal/money/(' + ID + ')/new$');
const TASK_PAGES = new RegExp('^/portal/(tasks|team/tasks/' + ID + ')$');
const TASKS_KEPT = '/portal/tasks/offline';
// The person whose list was read last, and when, kept as entries of the writing cache.
const OWNER = SYNC + '/owner';
const WRITING_STAMP = SYNC + '/read-at';
const OWNER_MARK = new RegExp('data-owner="(' + ID + ')"');
const DEVICE_LIST = new RegExp('(<ul[^>]*data-sync-device[^>]*>)[^]*?(</ul>)');
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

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
  if (gone(list)) {
    await forgetSession();
    return;
  }
  if ([403, 404].includes(list.status)) {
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

// The device's queue of writes, one IndexedDB store keyed by each write's key.
function openQueue() {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(QUEUE_DB, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(QUEUE, { keyPath: 'id' });
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
}

async function inQueue(mode, work) {
  const db = await openQueue();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(QUEUE, mode);
      const asked = work(tx.objectStore(QUEUE));
      tx.oncomplete = () => resolve(asked ? asked.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const waitingWrites = () => inQueue('readonly', (store) => store.getAll());
const keepWrite = (entry) => inQueue('readwrite', (store) => store.put(entry));
const dropWrite = (id) => inQueue('readwrite', (store) => store.delete(id));
const dropWrites = () => inQueue('readwrite', (store) => store.clear());

// At a sign-out post: the kept pages and every write that waits or is held.
async function forgetWriting() {
  await caches.delete(WRITING);
  try { await dropWrites(); } catch { /* no queue was made */ }
}

// At an answer that the session is gone: the kept copies for reading and the kept pages for writing. What
// waits stays, each write marked with its person, and is sent when that person is signed in again.
async function forgetSession() {
  await Promise.all([caches.delete(READING), caches.delete(WRITING)]);
}

// Lets go of the writes, waiting or held, of every person but the owner given, whom a list read from the
// server names as the person signed in now: another person signed in on the device. Nothing when no person is
// named.
async function dropOthers(owner) {
  if (!owner) return;
  let entries;
  try { entries = await waitingWrites(); } catch { return; }
  for (const entry of entries) {
    if (entry.owner !== owner) await dropWrite(entry.id);
  }
}

// Whether an answer of the server says the session is gone: a redirect (a page's read without a session is
// sent to the sign-in) or a 401 (a post without a session).
function gone(answer) {
  return answer.type === 'opaqueredirect' || answer.status === 401 ||
    (answer.redirected && new URL(answer.url).pathname === SIGN_IN);
}

// The person signed in now, read from the list of writing at this moment: '' when the session is gone, in
// which case the kept pages are forgotten and what waits stays; null when the list could not be read. The
// writes of every other person are let go.
async function signedIn() {
  let list;
  try {
    list = await fetch(SYNC, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
  } catch {
    return null;
  }
  if (gone(list)) {
    await forgetSession();
    return '';
  }
  if (list.status !== 200) return null;
  const owner = (OWNER_MARK.exec(await list.text()) || [])[1] || '';
  await dropOthers(owner);
  return owner;
}

// Reads the list of writing and keeps the pages it names, read again each time since they change; a list
// that cannot be reached leaves what is kept as it is.
async function refreshWriting() {
  const cache = await caches.open(WRITING);
  const stamp = await cache.match(WRITING_STAMP);
  if (stamp && Date.now() - Number(await stamp.text()) < EVERY) return;
  let list;
  try {
    list = await fetch(SYNC, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
  } catch {
    return;
  }
  if (gone(list)) {
    await forgetSession();
    return;
  }
  if ([403, 404].includes(list.status)) {
    await caches.delete(WRITING);
    return;
  }
  if (list.status !== 200) return;
  const text = await list.clone().text();
  const owner = (OWNER_MARK.exec(text) || [])[1] || '';
  await dropOthers(owner);
  const wanted = new Set(
    [...text.matchAll(/data-keep="([^"]+)"/g)].map((found) => found[1])
      .filter((path) => KEEP_WRITING.test(path) && path !== SYNC),
  );
  await cache.put(SYNC, list);
  await cache.put(OWNER, new Response(owner));
  await keepSheets(cache, text);
  for (const path of wanted) {
    try {
      const answer = await fetch(path, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
      if (answer.status !== 200) continue;
      await keepSheets(cache, await answer.clone().text());
      await cache.put(path, answer);
    } catch { /* kept at the next reading */ }
  }
  for (const request of await cache.keys()) {
    const path = new URL(request.url).pathname;
    if (path === SYNC || path === OWNER || path === WRITING_STAMP || path.startsWith('/_astro/')) continue;
    if (!wanted.has(path)) await cache.delete(request);
  }
  await cache.put(WRITING_STAMP, new Response(String(Date.now())));
}

// The page kept for writing that answers a navigation the network cannot: the page itself, the team's kept
// expense for its new expense, the kept tasks for "My tasks" and a task's page.
async function keptForWriting(url) {
  const cache = await caches.open(WRITING);
  const expense = NEW_EXPENSE.exec(url.pathname);
  const path = expense
    ? '/portal/money/' + expense[1] + '/offline'
    : TASK_PAGES.test(url.pathname) ? TASKS_KEPT : url.pathname;
  return cache.match(path, { ignoreSearch: true });
}

function bodyOf(type, fields) {
  if (type === 'multipart/form-data') {
    const form = new FormData();
    for (const [name, value] of fields) form.append(name, value);
    return form;
  }
  const params = new URLSearchParams();
  for (const [name, value] of fields) if (typeof value === 'string') params.append(name, value);
  return params;
}

function send(path, type, fields, replay) {
  const headers = {};
  if (replay) headers[REPLAY] = '1';
  return fetch(path, {
    method: 'POST',
    body: bodyOf(type, fields),
    credentials: 'same-origin',
    redirect: replay ? 'follow' : 'manual',
    headers,
  });
}

// A post of a page that writes: sent with a key made here; kept with that key when the network fails.
async function carry(request) {
  const url = new URL(request.url);
  let form;
  try {
    form = await request.clone().formData();
  } catch {
    return fetch(request);
  }
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const id = self.crypto.randomUUID();
  form.set('sync_key', id);
  form.set('sync_at', new Date().toISOString());
  const fields = [...form.entries()];
  const path = url.pathname + url.search;
  try {
    return await send(path, type, fields, false);
  } catch {
    await keepWrite({
      id,
      owner: String(form.get('sync_owner') || ''),
      label: String(form.get('sync_label') || ''),
      path,
      type,
      fields,
      at: Date.now(),
      state: 'waiting',
      reason: '',
    });
    if (self.registration.sync) {
      try { await self.registration.sync.register(TAG); } catch { /* sent at the next page */ }
    }
    return Response.redirect(new URL(SYNC + '#sync-device', self.location.origin).href, 303);
  }
}

// Sends what waits for the person signed in now, oldest first, stopping at the first write the network does
// not take. A write the server answered (it led on, or said it remembered the key) is let go; one refused
// before the rules are asked is held with its reason; any other is sent again later. An answer that the
// session is gone forgets the kept pages and leaves what waits for the same person's next session.
async function sendWaiting() {
  const waiting = (await waitingWrites()).filter((entry) => entry.state === 'waiting');
  if (waiting.length === 0) return;
  const owner = await signedIn();
  if (!owner) return;
  const entries = waiting.filter((entry) => entry.owner === owner).sort((a, b) => a.at - b.at);
  for (const entry of entries) {
    let answer;
    try {
      answer = await send(entry.path, entry.type, entry.fields, true);
    } catch {
      return;
    }
    if (gone(answer)) {
      await forgetSession();
      return;
    }
    const landed = answer.redirected && answer.ok && new URL(answer.url).origin === self.location.origin;
    if (landed || answer.headers.get(RECORDED)) {
      await dropWrite(entry.id);
      continue;
    }
    const status = answer.status;
    if ([400, 403, 404, 409, 413, 415, 422].includes(status)) {
      const reason = status === 403 ? 'forbidden' : status === 404 ? 'missing' : 'form';
      await keepWrite({ ...entry, state: 'held', reason });
      continue;
    }
  }
}

let sending;
function flush() {
  if (!sending) sending = sendWaiting().catch(() => undefined).finally(() => { sending = undefined; });
  return sending;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (found) => ESCAPES[found]);
}

function templateOf(text, kind, name) {
  const found = new RegExp('<template data-sync-' + kind + '="' + name + '">([^]*?)</template>').exec(text);
  return found ? found[1] : '';
}

// /portal/sync with the device's writes of its person drawn into its list, from the rows its page carries.
async function withDevice(page) {
  const text = await page.text();
  const owner = (OWNER_MARK.exec(text) || [])[1] || '';
  try { await dropOthers(owner); } catch { /* drawn as the queue holds it */ }
  // theme-lint-allow: a pattern that reads the page's language, not a root element of a page
  const lang = (/<html[^>]* lang="([a-z]{2})"/.exec(text) || [])[1] || 'en';
  let entries = [];
  try { entries = await waitingWrites(); } catch { entries = []; }
  const mine = entries.filter((entry) => entry.owner === owner).sort((a, b) => a.at - b.at);
  const others = entries.length - mine.length;
  let body = text;
  if (mine.length > 0 || others > 0) {
    // In UTC with the zone named, as the history of the page writes its moments.
    const when = new Intl.DateTimeFormat(lang, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'UTC',
      timeZoneName: 'short',
    });
    const rows = mine.map((entry) =>
      templateOf(text, 'row', entry.state === 'held' ? 'held' : 'waiting')
        .split('@@label@@').join(escapeHtml(entry.label || entry.path))
        .split('@@when@@').join(escapeHtml(when.format(new Date(entry.at))))
        .split('@@reason@@').join(templateOf(text, 'reason', entry.reason || 'form'))
        .split('@@entry@@').join(escapeHtml(entry.id)));
    if (others > 0) rows.push(templateOf(text, 'row', 'other').split('@@count@@').join(String(others)));
    body = text.replace(DEVICE_LIST, (whole, open, close) => open + rows.join('') + close);
  }
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  return new Response(body, { status: page.status, statusText: page.statusText, headers });
}

// The answer of /portal/sync: what waits is sent first (for a few seconds at most), then the page is read,
// or its kept copy without a connection, and the device's writes are drawn into it.
async function syncPage(request) {
  await Promise.race([flush(), new Promise((done) => setTimeout(done, 8000))]);
  let page;
  try {
    page = await fetch(request);
  } catch {
    const cache = await caches.open(WRITING);
    page = await cache.match(SYNC);
    if (!page) return (await caches.match(OFFLINE, { cacheName: CACHE })) ?? Response.error();
  }
  if (gone(page)) await forgetSession();
  return page.ok ? withDevice(page) : page;
}

// The posts of /portal/sync: send what waits, or let go of a write held on the device.
async function syncPost(request) {
  let form;
  try {
    form = await request.clone().formData();
  } catch {
    form = undefined;
  }
  const action = form ? form.get('action') : null;
  if (action === 'sync.forget') {
    try { await dropWrite(String(form.get('entry') || '')); } catch { /* nothing kept */ }
  } else if (action === 'sync.send') {
    await flush();
  }
  return Response.redirect(new URL(SYNC, self.location.origin).href, 303);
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
      names.filter((name) => ![CACHE, READING, WRITING].includes(name)).map((name) => caches.delete(name)),
    );
    await self.clients.claim();
  })());
});

// The address a push leads to: the payload's, resolved on this origin, when its path is under the
// notifications; the notifications otherwise. It is checked once resolved (docs/hardening.md, review H4,
// P2-12.1): a test of its first characters let '/notifications/../admin' through, which resolves elsewhere.
function pushTarget(asked) {
  let resolved;
  try {
    resolved = new URL(asked, self.location.origin);
  } catch {
    return PUSH_FALLBACK;
  }
  if (resolved.origin !== self.location.origin) return PUSH_FALLBACK;
  if (!resolved.pathname.startsWith(PUSH_FALLBACK + '/')) return PUSH_FALLBACK;
  return resolved.pathname + resolved.search + resolved.hash;
}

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
  const url = pushTarget(text(data.url));
  const options = { body: text(data.body), icon: PUSH_ICON, badge: PUSH_ICON, data: { url } };
  if (text(data.tag) !== '') options.tag = text(data.tag);
  event.waitUntil(self.registration.showNotification(text(data.title) || self.location.host, options));
});

self.addEventListener('sync', (event) => {
  if (event.tag === TAG) event.waitUntil(flush());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const asked = event.notification.data && typeof event.notification.data.url === 'string'
    ? event.notification.data.url
    : PUSH_FALLBACK;
  const target = new URL(pushTarget(asked), self.location.origin);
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
    event.waitUntil(Promise.all([forget(), forgetWriting()]));
    return;
  }
  // docs/hardening.md, review H5, P2-02.1: the sign-out on every device posts action=everywhere to the
  // sessions page, which ends this session too, and the worker forgot nothing there, so the caches and the
  // queue, receipt photographs included, stayed on the device. A copy of the body is read; the post itself
  // goes on below as before. A post there that names another action forgets nothing.
  if (request.method === 'POST' && url.pathname === SESSIONS) {
    event.waitUntil(request.clone().formData().then(
      (form) => form.get('action') === EVERYWHERE ? Promise.all([forget(), forgetWriting()]) : undefined,
      () => undefined,
    ));
  }
  // A new session is made here: the kept copies and pages are of whoever was signed in before, and are let go,
  // so the next page of the portal reads the lists of the person now signed in. What waits stays until a list
  // names that person: sent if they made it, let go if another person did.
  if (request.method === 'GET' && request.mode === 'navigate' && url.pathname === CALLBACK) {
    event.waitUntil(forgetSession());
    return;
  }
  if (request.method === 'POST' && request.mode === 'navigate') {
    if (url.pathname === SYNC) {
      event.respondWith(syncPost(request));
      return;
    }
    if (WRITES.test(url.pathname)) {
      const carried = carry(request);
      event.respondWith(carried);
      event.waitUntil(carried.then(flush, () => undefined));
      return;
    }
    if (isPortal(url)) {
      event.respondWith(fetch(request).catch(async () => {
        const page = await caches.match(OFFLINE, { cacheName: CACHE });
        return page ?? Response.error();
      }));
    }
    return;
  }
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && isPortal(url)) {
    event.waitUntil(refresh());
    event.waitUntil(refreshWriting().then(flush, () => undefined));
    if (url.pathname === SYNC) {
      event.respondWith(syncPage(request));
      return;
    }
    event.respondWith(fetch(request).catch(async () => {
      const writing = await keptForWriting(url);
      if (writing) return writing;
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
