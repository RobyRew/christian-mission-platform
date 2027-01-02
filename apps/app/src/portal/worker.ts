/**
 * The portal's service worker (docs/slices/P2-02.md, decision 10; OFF-01; docs/plan/02-architecture.md §9),
 * served as `/sw.js`. It does what OFF-01 and OFF-02 ask of it and no more:
 *
 * - at its install it keeps `/offline` in each language and the style sheets that page names, in a cache of its own;
 * - a navigation to a page of the portal that the network cannot answer is answered with that page, in the language
 *   of the person's own kept pages and in the light or dark they chose (docs/slices/P1-23.md, section 6), so that the
 *   installed portal starts without a connection and says so; the pages
 *   the device holds are written into it as rows, from the kept copy of `/portal/sync` (nothing of the person is in
 *   the page as it is kept);
 * - it answers a request for one of those style sheets from its cache;
 * - push (docs/slices/P2-12.md, OFF-04): a push is shown with the sentence and the heading its payload gives
 *   and the mark of the portal; a click on it opens the address the payload names, one under
 *   `/notifications/`, in a window of the portal that is open or in a new one;
 * - reading offline (docs/slices/P2-05.md, choice 8; docs/slices/P1-22.md, repair 16): as soon as it is active, on the
 *   first visit, and then while a page of the portal is opened online, at most every 15 minutes, it reads the list
 *   of what the person's device may keep (`/portal/resources/offline`) and keeps in a second cache the list, the copy
 *   of each resource it names, their PDFs and recordings, and their style sheets; what the list no longer names is let
 *   go. The pages that are open are told of each thing kept and of the end (`KEEP_MESSAGE`), and may ask for a reading
 *   at once. A navigation to the materials without a connection is answered with the kept list, without what the device
 *   does not hold, or with the kept copy of the one asked for, and a kept file or recording is answered from the cache,
 *   by a range when the player asks for one.
 *
 * - writing offline (docs/slices/P3-06.md; OFF-03, FIN-14): it carries the posts of the pages that write
 *   without a connection (a checklist's tick, an assignee's task, on Today too, a team's new expense with its receipt),
 *   giving each a key made on the device. A post the network does not answer is kept, its fields and its
 *   photograph, in the device's IndexedDB with the person the form was drawn for, and answered with
 *   `/portal/sync`, or, for a change of a task, with the page it was made on ("My tasks" for one made on Today, which
 *   no device keeps), where the task says that it waits and offers to take the change back. A tick of what to bring is
 *   answered with the kept copy of My trip at that item, which stands there as it will be, says that it waits, and takes
 *   a second press for the opposite (docs/slices/P1-22.md, 3.12). What waits is sent again
 *   with the same key at the next page of the portal opened online, at a Background Sync where the browser has one,
 *   and with "Send now", for the person whose list it read last only. A write the server remembered (done, or refused by the rules) is let go; one refused before
 *   the rules are asked is held with its reason until the person removes it. A third cache keeps, from the
 *   list `/portal/sync` names (at most every 15 minutes, as the reading list), the pages written in without a
 *   connection; a navigation the network cannot answer to one of them, to "My tasks", to a task, to My trip and
 *   the addresses its parts had, or to a team's new expense is answered with its kept page. `/portal/sync` itself is answered with the device's
 *   writes drawn into its list, from the rows of its `<template>`s, the held ones first.
 * - one mark under the title of a page of the portal, only when there is something to say (docs/slices/P1-22.md,
 *   3.11): on a page answered from a cache, that the device is offline and how many writes wait ("Offline, 2 to
 *   send"); on a page of the network, that a write of the person signed in was held. A press on it opens
 *   `/portal/sync`, at what waits, which can be taken back there, or at the pages the device holds. The mark is
 *   written into the answer and kept nowhere, so a kept copy still says nothing of anybody.
 *
 * The page of a person's team is kept on no device, neither while the team is a secret nor once it is open; at the post
 * that opens it the two lists are due again, so that the pages a device keeps are read anew (docs/slices/P1-24.md,
 * section 3).
 *
 * The reading copies are drawn without the account's name or handle; the pages kept for writing hold what is
 * the person's own and nothing of another person (docs/slices/P3-06.md, choice 7). No other page behind the
 * session is stored. The second and third caches and what waits are forgotten at a sign-out, the post of
 * the sessions page that signs out on every device included (review H5, P2-02.1), and with them the photograph of a
 * receipt on its way from Today to its expense (../components/finance/photo-shelf.ts); the second and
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
import { LANGUAGE_PARAMETER, LOCALES, type MessageKey, translate } from '@platform/i18n';
import { siteDateLocale } from '@platform/i18n/dates';

import { DOOR_PATH, OFFICE_TODAY, OWN_TODAY } from '../components/door/paths.ts';
import { SHELF } from '../components/finance/photo-shelf.ts';
import { SESSIONS_PATH } from '../components/portal/words.ts';
import { RETURN_PARAMETER } from '../components/second-factor/words.ts';
import { OPENING_POST, TEAM_PATH } from '../components/reveal/words.ts';
import { DEFAULT_TIME_ZONE } from '../components/season-editor/values.ts';
import {
  SYNC_COPY,
  SYNC_PATH,
  SYNC_RECORDED_HEADER,
  SYNC_REPLAY_HEADER,
} from '../components/sync/paths.ts';

/**
 * The value of the field `action` of the sessions page's post that signs out on every device
 * (src/pages/account/sessions.astro); the worker forgets its caches and its queue at that post, and ends the
 * browser's subscription to push.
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

/**
 * The messages between the worker and the pages (docs/slices/P1-22.md, 3.13; components/portal-resources/saved.ts): a
 * page asks for a reading, at once with `now`; the worker tells every open page of each thing it kept, and at the end
 * that it is `done`, `full` when the device had no room for the rest.
 */
export const KEEP_MESSAGE = 'portal-keep';

/** The cache of the pages a device keeps for writing without a connection (docs/slices/P3-06.md). */
export const WRITING_CACHE = 'portal-writing-1';

/** The device's queue of writes: its IndexedDB database and store. */
export const QUEUE_DATABASE = 'portal-sync';
export const QUEUE_STORE = 'writes';

/** The tag of the Background Sync that sends what waits. */
export const SYNC_TAG = 'portal-writes';

/** How often, at most, the worker reads the list again while the portal is used online. */
export const READING_EVERY_MS = 15 * 60 * 1000;

/** The same, when something the list names could not be kept: the connection went, or the server did not answer. */
export const READING_SOON_MS = 60 * 1000;

/**
 * The paths whose navigations the worker answers when the network cannot, each with what lies under it: the pages
 * of the portal. The list is the worker's own: it was read from the menu, so that a page taken out of the menu was
 * no longer the worker's (docs/slices/P1-22.md, parcel 1B). A page of the portal's manifest is under one of these
 * (test/worker.test.ts); `/more` leads on and stays, for the links that name it. None of the person's own settings is
 * kept: without a connection `/me` is answered with the page of what works now.
 */
export const OFFLINE_PATHS: readonly string[] = [
  '/home',
  '/more',
  '/trip',
  '/calendar',
  '/checklists',
  '/travel',
  '/applications',
  '/surveys',
  '/messages',
  '/notifications',
  '/chat',
  '/me',
  '/account',
  '/settings/notifications',
  TEAM_PATH,
  '/portal/team',
  '/portal/tasks',
  '/money',
  '/portal/money',
  '/materials',
  '/portal/resources',
  '/portal/testimonials',
  '/portal/seasons',
  SYNC_PATH,
];

/**
 * The addresses the app starts at, each by itself (docs/slices/P1-23.md, section 2): the door, and the two that lead to
 * it, which an installed copy or an old link still opens. No device keeps Today, whoever's it is, so without a
 * connection all three are answered with the same page of what works now, in the language and with the rows of the
 * person whose pages the device holds. The rest of what is under `/admin` is not the worker's.
 */
export const START_PATHS: readonly string[] = [DOOR_PATH, OWN_TODAY, OFFICE_TODAY];

/** The picture a push is shown with: the mark, as the installed portal's icon. */
export const PUSH_ICON = '/icons/icon-192.png';

/** Where a push leads when its payload names no address of a notification. */
export const PUSH_FALLBACK = '/notifications';

/** The words of the mark the worker draws under a page's title, in each language. */
const LINE_WORDS = {
  offline: 'sync.line.offline',
  open: 'sync.line.open',
  waiting: {
    one: 'sync.line.waiting.one',
    few: 'sync.line.waiting.few',
    other: 'sync.line.waiting.other',
  },
  held: { one: 'sync.line.held.one', few: 'sync.line.held.few', other: 'sync.line.held.other' },
} as const satisfies Record<string, MessageKey | Record<string, MessageKey>>;

/** The mark's words by language, as the script holds them; a count stands where `{count}` does. */
export function lineWords(): Record<string, unknown> {
  return Object.fromEntries(
    LOCALES.map((locale) => {
      const word = (key: MessageKey): string => translate(locale, key);
      const forms = (keys: Readonly<Record<string, MessageKey>>) =>
        Object.fromEntries(Object.entries(keys).map(([form, key]) => [form, word(key)]));
      return [
        locale,
        {
          offline: word(LINE_WORDS.offline),
          open: word(LINE_WORDS.open),
          waiting: forms(LINE_WORDS.waiting),
          held: forms(LINE_WORDS.held),
        },
      ];
    }),
  );
}

/** The worker's script. Every value it holds is written here as JSON. */
export function serviceWorkerScript(): string {
  return `'use strict';
const CACHE = ${JSON.stringify(OFFLINE_CACHE)};
const OFFLINE = ${JSON.stringify(OFFLINE_PATH)};
// The offline page in each language, and in the one its own reader would be given.
const LANGUAGES = ${JSON.stringify(LOCALES)};
const offlineIn = (lang) => OFFLINE + '?${LANGUAGE_PARAMETER}=' + lang;
const PATHS = ${JSON.stringify(OFFLINE_PATHS)};
const STARTS = ${JSON.stringify(START_PATHS)};
const DOOR = ${JSON.stringify(DOOR_PATH)};
const RETURN = ${JSON.stringify(RETURN_PARAMETER)};
const READING = ${JSON.stringify(READING_CACHE)};
const LIST = ${JSON.stringify(READING_LIST)};
const EVERY = ${JSON.stringify(READING_EVERY_MS)};
const SOON = ${JSON.stringify(READING_SOON_MS)};
const KEEP = ${JSON.stringify(KEEP_MESSAGE)};
const SIGN_OUT = ${JSON.stringify(IDENTITY_PATHS.signOut)};
const SIGN_IN = ${JSON.stringify(IDENTITY_PATHS.signIn)};
const CALLBACK = ${JSON.stringify(IDENTITY_PATHS.callback)};
const SESSIONS = ${JSON.stringify(SESSIONS_PATH)};
const EVERYWHERE = ${JSON.stringify(SIGN_OUT_EVERYWHERE)};
const PUSH_ICON = ${JSON.stringify(PUSH_ICON)};
const PUSH_FALLBACK = ${JSON.stringify(PUSH_FALLBACK)};
const WRITING = ${JSON.stringify(WRITING_CACHE)};
const SHELF = ${JSON.stringify(SHELF)};
const SYNC = ${JSON.stringify(SYNC_PATH)};
// The copy of that page a device keeps: in the frame of a page read offline, without the person's name.
const SYNC_KEPT = SYNC + '?${SYNC_COPY}';
const QUEUE_DB = ${JSON.stringify(QUEUE_DATABASE)};
const QUEUE = ${JSON.stringify(QUEUE_STORE)};
const TAG = ${JSON.stringify(SYNC_TAG)};
const REPLAY = ${JSON.stringify(SYNC_REPLAY_HEADER)};
const RECORDED = ${JSON.stringify(SYNC_RECORDED_HEADER)};
const WORDS = ${JSON.stringify(lineWords())};
const ZONE = ${JSON.stringify(DEFAULT_TIME_ZONE)};
const DATES = ${JSON.stringify(Object.fromEntries(LOCALES.map((locale) => [locale, siteDateLocale(locale)])))};
// Where a page of the portal's frame begins (src/layouts/Portal.astro): the mark stands before all it holds.
const PAGE_START = '<div class="pn-page">';
// The drawing of the mark: a cloud, as the icons of the page are drawn.
const CLOUD = '<svg class="rw-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
  '<path d="M7 18.5a4.5 4.5 0 0 1-.6-9 6 6 0 0 1 11.5 1.6 3.8 3.8 0 0 1-.4 7.4z"/></svg>';
// The moment the list was last read, kept as an entry of the reading cache under an address no page has.
const STAMP = LIST + '/read-at';
// The header a kept copy carries: how the list it was read for was drawn (drawnAs).
const DRAWN = 'x-drawn-as';
const RESOURCES = '/portal/resources';
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// What the list may name: a copy, a PDF, a recording. Nothing else is ever fetched from it.
const KEPT = new RegExp('^' + RESOURCES + '/' + ID + '/(offline|audio|files/(en|ro|es))\\\\?v=[0-9a-f-]+$');
const FILE = new RegExp('^' + RESOURCES + '/' + ID + '/(audio|files/(en|ro|es))$');
// The place's own address for both (docs/slices/P1-23.md, section 4), and the one it had.
const PLACE = '/materials';
const isFile = (path) => FILE.test(path.split('?')[0]);
const PAGE = new RegExp('^(?:' + PLACE + '|' + RESOURCES + ')/(' + ID + ')(?:/offline)?$');
// What the list of writing may name, and the posts the worker carries (docs/slices/P3-06.md).
const KEEP_WRITING = new RegExp(
  '^(/checklists/' + ID + '|/portal/money/' + ID + '/offline|/portal/tasks/offline|' + SYNC + ')$');
const WRITES = new RegExp(
  '^(/home|/checklists/' + ID + '|/portal/money/' + ID + '/(new|offline)|/portal/tasks(/offline)?|' +
  '/portal/team/tasks/' + ID + ')$');
const NEW_EXPENSE = new RegExp('^/portal/money/(' + ID + ')/new$');
// The tasks of the person's team and one of them, and the addresses they had (docs/slices/P1-23.md, section 4).
const TASK_PAGES = new RegExp('^(?:/team/tasks(?:/' + ID + ')?|/portal/(?:tasks|team/tasks/' + ID + '))$');
// Today at camp draws the person's tasks with their boxes and posts them here; no device keeps it, so a tick made there
// leads to "My tasks".
const TODAY = '/home';
const TASKS_KEPT = '/portal/tasks/offline';
// Where a tick is posted, whose page is at the short address.
const OLD_TASKS = new RegExp('^/portal/(?:tasks|team/tasks(/' + ID + '))$');
const MY_TASKS = '/team/tasks';
// My trip is kept as one page a season, under the address of what to bring; the addresses its parts had are answered with
// that of the season kept first, and /trip/<slug> with that of its own season, which the copy names (data-kept-trip).
const TRIP = '/trip';
const TRIP_PARTS = [TRIP, '/calendar', '/travel', '/checklists', '/checklists/rules'];
const ONE_TRIP = new RegExp('^' + TRIP + '/([^/]+)$');
const CHECKLIST = new RegExp('^/checklists/' + ID + '$');
const ONE_TASK = new RegExp('^task-' + ID + '$');
// The rows of the kept pages, and the place they are written out at (src/components/sync/KeptList.astro).
const KEPT_ROW = '<template data-kept-row="([^"]+)">([^]*?)</template>';
const KEPT_LIST = new RegExp('<template data-kept-list>([^]*?)</template>');
// The forms of the kept tasks, by what they write (data-write).
const TICK = new RegExp('^(task|item):' + ID + '$');
// An item of what to bring, by the key the rules gave it (packages/season/src/checklists).
const TO_BRING = new RegExp('^i[a-z0-9]{10}$');
// The person whose list was read last, and when, kept as entries of the writing cache.
const OWNER = SYNC + '/owner';
const WRITING_STAMP = SYNC + '/read-at';
// Where the press that opens a team is posted (docs/slices/P1-24.md, section 3).
const TEAM = ${JSON.stringify(OPENING_POST)};
const OWNER_MARK = new RegExp('data-owner="(' + ID + ')"');
const DEVICE_LIST = new RegExp('(<ul[^>]*data-sync-device[^>]*>)[^]*?(</ul>)');
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function isPortal(url) {
  return url.origin === self.location.origin && (STARTS.includes(url.pathname) ||
    PATHS.some((path) => url.pathname === path || url.pathname.startsWith(path + '/')));
}

function isSheet(url) {
  return url.origin === self.location.origin && url.pathname.startsWith('/_astro/') &&
    url.pathname.endsWith('.css');
}

function sheetsOf(text) {
  return [...text.matchAll(/href="(\\/_astro\\/[^"]+\\.css)"/g)].map((found) => found[1]);
}

// How often what is kept to read was forgotten: a reading begun before puts nothing more on the device.
let forgotten = 0;
let reading;

async function forget() {
  forgotten += 1;
  reading = undefined;
  await caches.delete(READING);
}

// The reading under way, or a new one; one asked for at once begins when that one has ended.
function keepReading(now) {
  if (reading && !now) return reading;
  const run = Promise.resolve(reading).catch(() => undefined).then(() => refresh(now)).finally(() => {
    if (reading === run) reading = undefined;
  });
  reading = run;
  return run;
}

// Tells the pages that are open, for the count they draw.
async function tell(message) {
  for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
    client.postMessage({ type: KEEP, ...message });
  }
}

// Keeps the style sheets of a page; the answer is whether the device holds all of them.
async function keepSheets(cache, text) {
  let whole = true;
  for (const sheet of sheetsOf(text)) {
    if (await cache.match(sheet)) continue;
    try { await cache.add(sheet); } catch { whole = false; /* kept at the next reading */ }
  }
  return whole;
}

// Whether the person emptied this device (src/components/you/device.ts): the moment of a list is one that has not come.
// It is asked before each thing is put in, since the press may come while a reading is under way.
async function emptied(cache, moment) {
  const held = await cache.match(moment);
  return Boolean(held) && Number(await held.text()) > Date.now();
}

// How a page is drawn: its language, the light or dark chosen, its style sheets. A copy is kept with the word of the list
// it was read for (DRAWN), so that one of before is known by itself: a reading that stopped half way had put the new list
// in, and what it had not come to stayed in the other language.
function drawnAs(text) {
  // theme-lint-allow: a pattern that reads the choice, not a root element of a page
  const chosen = (/<html[^>]* data-theme="(light|dark)"/.exec(text) || [])[1] || '';
  return [langOf(text), chosen, ...sheetsOf(text)].join(' ');
}

const pathOf = (request) => {
  const url = new URL(request.url);
  return url.pathname + url.search;
};

// Reads the list and keeps what it names, the pages before the files; a list that cannot be reached leaves what is
// kept as it is. The answer is whether the device had no room for all of it. One asked for at once takes back "Empty
// this phone".
async function refresh(now) {
  const begun = forgotten;
  const cache = await caches.open(READING);
  const stamp = await cache.match(STAMP);
  if (!now && stamp && Date.now() - Number(await stamp.text()) < EVERY) return false;
  if (now && (await emptied(cache, STAMP))) await cache.delete(STAMP);
  let list;
  let text = '';
  try {
    list = await fetch(LIST, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
    if (list.status === 200) text = await list.clone().text();
  } catch {
    return false;
  }
  if (begun !== forgotten) return false;
  if (gone(list)) {
    await forgetSession();
    return false;
  }
  if ([403, 404].includes(list.status)) {
    await forget();
    return false;
  }
  if (list.status !== 200) return false;
  if (await emptied(cache, STAMP)) return false;
  const drawn = drawnAs(text);
  const named = [...text.matchAll(/data-keep="([^"]+)"/g)].map((found) => found[1]).filter((path) => KEPT.test(path));
  const wanted = new Set([...named.filter((path) => !isFile(path)), ...named.filter(isFile)]);
  const sheets = new Set(sheetsOf(text));
  const missing = new Set();
  let full = false;
  let ended = false;
  try {
    await cache.put(LIST, list);
    if (!(await keepSheets(cache, text))) missing.add(LIST);
    for (const path of wanted) {
      const held = await cache.match(path);
      if (held && isFile(path)) continue;
      if (held && held.headers.get(DRAWN) === drawn) {
        for (const sheet of sheetsOf(await held.text())) sheets.add(sheet);
        continue;
      }
      missing.add(path);
      const answer = await fetch(path, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
      if (begun !== forgotten || (await emptied(cache, STAMP))) return false;
      if (gone(answer)) {
        await forgetSession();
        return false;
      }
      if (answer.status !== 200) continue;
      let keeps = answer;
      if (!isFile(path)) {
        const copy = await answer.text();
        for (const sheet of sheetsOf(copy)) sheets.add(sheet);
        if (!(await keepSheets(cache, copy))) continue;
        const headers = new Headers(answer.headers);
        headers.delete('content-length');
        headers.set(DRAWN, drawn);
        keeps = new Response(copy, { status: 200, headers });
      }
      await cache.put(path, keeps);
      missing.delete(path);
      await tell({});
    }
    ended = true;
  } catch (error) {
    // No room, or the connection went: what is left is asked for at a later reading.
    full = Boolean(error) && error.name === 'QuotaExceededError';
    for (const path of wanted) if (!(await cache.match(path))) missing.add(path);
  }
  if (begun !== forgotten || (await emptied(cache, STAMP))) return false;
  // What the list no longer names is let go. An older version of what it names stays until the new one is in, but not
  // where there is no room for both.
  const late = new Set(full ? [] : [...missing].map((path) => path.split('?')[0]));
  for (const request of await cache.keys()) {
    const path = pathOf(request);
    if (path === LIST || path === STAMP) continue;
    if (path.startsWith('/_astro/')) {
      if (ended && missing.size === 0 && !sheets.has(path)) await cache.delete(request);
    } else if (!wanted.has(path) && !late.has(path.split('?')[0])) await cache.delete(request);
  }
  const again = (missing.size > 0 || !ended) && !full ? SOON - EVERY : 0;
  try { await cache.put(STAMP, new Response(String(Date.now() + again))); } catch { /* read again at the next page */ }
  return full;
}

// "Save the rest", after the phone was emptied (src/components/you/device.ts): the moment set far ahead for the pages
// that write is taken away as well, as "Keep them again" does.
async function keptAgain() {
  const cache = await caches.open(WRITING);
  const stamp = await cache.match(WRITING_STAMP);
  if (stamp && Number(await stamp.text()) > Date.now()) await cache.delete(WRITING_STAMP);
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

// At a sign-out post: the kept pages, a receipt's photograph on its way and every write that waits or is held.
async function forgetWriting() {
  await Promise.all([caches.delete(WRITING), caches.delete(SHELF)]);
  try { await dropWrites(); } catch { /* no queue was made */ }
}

// At a sign-out post: the browser's subscription to push. Who signs out is told nothing more on this device, where
// somebody else may sit next (docs/hardening.md, review H7). The push service then says the device is gone, and the job
// that sends removes it. A browser without push has none to end; one that fails to keeps it, as before.
async function forgetPush() {
  try {
    const held = await self.registration.pushManager?.getSubscription();
    await held?.unsubscribe();
  } catch { /* the person removes the device in their settings */ }
}

// At the opening of a person's team: what the device keeps was read while the team was a secret to them, so both lists
// are read again at the next page of the portal opened online, and not within the quarter of an hour. The moment of a
// device its person emptied (src/components/you/device.ts) lies ahead and stays: nothing comes back to it.
async function readAgain() {
  for (const [name, stamp] of [[READING, STAMP], [WRITING, WRITING_STAMP]]) {
    const cache = await caches.open(name);
    const read = await cache.match(stamp);
    if (read && Number(await read.text()) <= Date.now()) await cache.delete(stamp);
  }
}

// At an answer that the session is gone: the kept copies for reading and the kept pages for writing. What
// waits stays, each write marked with its person, and is sent when that person is signed in again.
async function forgetSession() {
  await Promise.all([forget(), caches.delete(WRITING)]);
}

// The door with the card of the sign-in on it: the session ended where the worker did not see it, on another device or
// from a page it does not answer for, and what is kept goes as at a sign-out it sees. What waits stays.
async function forgetAtTheDoor(answer) {
  if (answer.ok && (await answer.clone().text()).includes('href="' + SIGN_IN)) await forgetSession();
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
    (answer.redirected && asksToSignIn(new URL(answer.url)));
}

// Where a guard sends somebody without a session: the card of the door, with the address to come back to.
function asksToSignIn(url) {
  return url.pathname === SIGN_IN || (url.pathname === DOOR && url.searchParams.has(RETURN));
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
    list = await fetch(SYNC_KEPT, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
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
  if (await emptied(cache, WRITING_STAMP)) return;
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
      if (await emptied(cache, WRITING_STAMP)) return;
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
  if (await emptied(cache, WRITING_STAMP)) return;
  await cache.put(WRITING_STAMP, new Response(String(Date.now())));
}

// Whether the device holds the page of an address, in the cache for writing or in the one for reading.
async function holds(path) {
  for (const name of [WRITING, READING]) {
    const cache = await caches.open(name);
    if (await cache.match(path, { ignoreSearch: true })) return true;
  }
  return false;
}

// The kept copy of /portal/sync, which names the kept pages in the person's language; '' without one.
async function syncKept() {
  const cache = await caches.open(WRITING);
  const page = await cache.match(SYNC);
  return page ? page.text() : '';
}

// The rows of the kept pages a page names, those the device holds alone.
async function keptRows(text) {
  const rows = new Map();
  for (const [, path, row] of text.matchAll(new RegExp(KEPT_ROW, 'g'))) {
    if (!rows.has(path) && (await holds(path))) rows.set(path, row);
  }
  return [...rows.values()];
}

// A page with the list of the kept pages written out: the person's own, then those the page itself names.
async function withKept(page) {
  const text = await page.text();
  const rows = await keptRows((await syncKept()) + text);
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  const body = rows.length === 0
    ? text
    : text.replace(KEPT_LIST, (whole, list) => list.split('@@rows@@').join(rows.join('')));
  return new Response(body, { status: page.status, statusText: page.statusText, headers });
}

// The offline page is kept at the install, asked for without a cookie, so it is drawn as the device asks. The light or
// dark somebody chose stands on the root of the page kept of them, as it was read last: it is written on this one,
// and of the two colours of the browser's bars the one of the choice stays.
async function asChosen(page, own) {
  // theme-lint-allow: a pattern that reads the choice, not a root element of a page
  const chosen = (/<html[^>]* data-theme="(light|dark)"/.exec(own) || [])[1];
  if (!chosen) return page;
  const text = (await page.text())
    // theme-lint-allow: the root element of the kept page is given the choice, no page is written here
    .replace(/<html(?![^>]* data-theme=)/, '<html data-theme="' + chosen + '"')
    .replace(/<meta name="theme-color" content="([^"]+)" media="[^"]*: (light|dark)[^"]*">/g, (whole, colour, set) =>
      set === chosen ? '<meta name="theme-color" content="' + colour + '">' : '');
  return new Response(text, { status: page.status, statusText: page.statusText, headers: page.headers });
}

// The offline page in the language of what the device keeps of the person, else in the device's.
async function offlinePage() {
  const reading = await caches.open(READING);
  const list = await reading.match(LIST);
  const own = (await syncKept()) || (list ? await list.text() : '');
  const lang = own ? langOf(own) : String((self.navigator && self.navigator.language) || '').slice(0, 2);
  const page = (await caches.match(offlineIn(lang), { cacheName: CACHE })) ??
    (await caches.match(OFFLINE, { cacheName: CACHE }));
  return page ? asChosen(await withKept(page), own) : Response.error();
}

// The page kept for writing that answers a navigation the network cannot: the page itself, the team's kept
// expense for its new expense, the kept tasks for "My tasks" and a task's page, and for My trip the season it names, or
// the first the person has.
async function keptForWriting(url) {
  const cache = await caches.open(WRITING);
  const trip = ONE_TRIP.exec(url.pathname);
  if (trip || TRIP_PARTS.includes(url.pathname)) {
    for (const [, path] of (await syncKept()).matchAll(/data-keep="([^"]+)"/g)) {
      const copy = CHECKLIST.test(path) ? await cache.match(path, { ignoreSearch: true }) : undefined;
      if (copy && (!trip || (await copy.clone().text()).includes('data-kept-trip="' + escapeHtml(slugOf(trip[1])) + '"'))) {
        return copy;
      }
    }
    return undefined;
  }
  const expense = NEW_EXPENSE.exec(url.pathname);
  const path = expense
    ? '/portal/money/' + expense[1] + '/offline'
    : TASK_PAGES.test(url.pathname) ? TASKS_KEPT : url.pathname;
  return cache.match(path, { ignoreSearch: true });
}

function slugOf(text) {
  try { return decodeURIComponent(text); } catch { return text; }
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

// A post the person has just made asks for a page, as the browser's own did: without it a session that had ended was
// answered with one word of JSON in place of the card of the door.
function send(path, type, fields, replay) {
  const headers = replay ? { [REPLAY]: '1' } : { accept: 'text/html' };
  return fetch(path, {
    method: 'POST',
    body: bodyOf(type, fields),
    credentials: 'same-origin',
    redirect: replay ? 'follow' : 'manual',
    headers,
  });
}

// The page of tasks whose posts go to 'path'.
function tasksAt(path) {
  const found = OLD_TASKS.exec(path);
  return found ? MY_TASKS + (found[1] || '') : undefined;
}

// Where a write kept on the device leads: the page of the task it changed, at that task, which says that it waits; the
// kept copy of My trip, at the item that was ticked; for any other, /portal/sync.
function afterKept(url, form) {
  const item = String(form.get('item') || '');
  if (CHECKLIST.test(url.pathname) && TO_BRING.test(item)) return url.pathname + url.search + '#item-' + item;
  const task = 'task-' + String(form.get('task') || '');
  const own = [TODAY, TASKS_KEPT].includes(url.pathname) || TASK_PAGES.test(url.pathname);
  if (!own || !ONE_TASK.test(task)) return SYNC + '#sync-device';
  return (tasksAt(url.pathname) || MY_TASKS) + url.search + '#' + task;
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
    return Response.redirect(new URL(afterKept(url, form), self.location.origin).href, 303);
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
      // What the device keeps is older than this write: the next page opened online reads it again.
      await (await caches.open(WRITING)).delete(WRITING_STAMP);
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

// After a tick the network took: the copy of that season is read again, so that the device does not show the item as it
// was. Only a copy the device holds already, whose list names it.
async function keepAgain(path) {
  const cache = await caches.open(WRITING);
  if (!(await cache.match(path))) return;
  try {
    const answer = await fetch(path, { cache: 'no-store', credentials: 'same-origin', redirect: 'manual' });
    if (answer.status === 200) await cache.put(path, answer);
  } catch { /* read again with the list */ }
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

function langOf(text) {
  // theme-lint-allow: a pattern that reads the page's language, not a root element of a page
  return (/<html[^>]* lang="([a-z]{2})"/.exec(text) || [])[1] || 'en';
}

// What waits is sent before a page that shows it is read, for a few seconds at most.
function sendFirst() {
  return Promise.race([flush(), new Promise((done) => setTimeout(done, 8000))]);
}

// A page with one mark written under its title; a page of another frame as it is. A mark is a word or two, and the
// way to /portal/sync, which a page that is already there does without; "more" is read and not drawn.
async function withMark(page, markOf) {
  const text = await page.clone().text();
  const at = text.indexOf(PAGE_START);
  if (at < 0) return page;
  const lang = langOf(text);
  const mark = markOf(WORDS[lang] || WORDS.en, (forms, count) =>
    (forms[new Intl.PluralRules(lang).select(count)] || forms.other).split('{count}').join(String(count)));
  const start = at + PAGE_START.length;
  const pill = 'class="pt-pill' + (mark.held ? ' pt-pill--held' : '') + '"';
  const more = mark.more ? '<span class="pn-hidden">. ' + escapeHtml(mark.more) + '</span>' : '';
  const said = CLOUD + '<span>' + escapeHtml(mark.text) + more + '</span>';
  const body = text.slice(0, start) + '<p class="pt-mark" role="status">' +
    (mark.to ? '<a ' + pill + ' href="' + SYNC + mark.to + '">' + said + '</a>' : '<span ' + pill + '>' + said + '</span>') +
    '</p>' + text.slice(start);
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  return new Response(body, { status: page.status, statusText: page.statusText, headers });
}

// The writes on this device of the person whose list was read last, those of the state given, oldest first.
async function ownWrites(state) {
  try {
    const cache = await caches.open(WRITING);
    const mark = await cache.match(OWNER);
    const owner = mark ? await mark.text() : '';
    if (!owner) return [];
    return (await waitingWrites())
      .filter((entry) => entry.owner === owner && entry.state === state)
      .sort((a, b) => a.at - b.at);
  } catch {
    return [];
  }
}

// The kept tasks with what waits written into their forms, so that a task marked done without a connection does
// not look untouched: the form of a tick says what it will be, and that of a moved task takes no second move, which
// the server would refuse as made on an older version. The form that takes the write back (data-back) is shown in its
// place and is given the write's key. An item of what to bring says that it waits and is pressed or not as the last tick
// left it; its form then sends the opposite, so that a second press undoes the first.
async function withTicks(page, waiting) {
  const marks = new Map();
  const ticks = new Map();
  for (const entry of waiting) {
    const field = (name) => String((entry.fields.find(([key]) => key === name) || [])[1] || '');
    const action = field('action');
    if (action === 'task.state') marks.set('task:' + field('task'), [field('state'), entry.id]);
    if (action === 'task.item') marks.set('item:' + field('item'), [field('done'), entry.id]);
    const list = entry.path.split('?')[0];
    if (action === 'item' && CHECKLIST.test(list) && TO_BRING.test(field('item')) && /^[01]$/.test(field('done'))) {
      ticks.set(list.slice(list.lastIndexOf('/') + 1) + ':' + field('item'), field('done'));
    }
  }
  if (marks.size === 0 && ticks.size === 0) return page;
  let body = await page.text();
  for (const [key, done] of ticks) {
    const mark = 'data-tick="' + key + '"';
    body = body.split(mark).join(mark + ' data-waits="' + done + '"')
      .replace(new RegExp('value="[01]" data-tick-next="' + key + '"', 'g'),
        'value="' + (done === '1' ? '0' : '1') + '" data-tick-next="' + key + '"')
      .replace(new RegExp('aria-pressed="[a-z]+" data-tick-press="' + key + '"', 'g'),
        'aria-pressed="' + (done === '1') + '" data-tick-press="' + key + '"');
  }
  for (const [key, [value, id]] of marks) {
    if (!TICK.test(key) || !/^(todo|doing|done|yes|no)$/.test(value)) continue;
    const mark = 'data-write="' + key + '"';
    const inert = key.startsWith('task:') ? ' inert' : '';
    const back = 'data-back="' + key + '"';
    body = body.split(mark).join(mark + ' data-waits="' + value + '"' + inert)
      .split(back).join(back + ' data-waits="' + value + '"')
      .split('"entry:' + key + '"').join('"' + escapeHtml(id) + '"');
  }
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  return new Response(body, { status: page.status, statusText: page.statusText, headers });
}

// A page answered from a cache says that the device is offline, and how much waits; its mark opens that, or the pages
// that work now.
async function offlineMark(page) {
  const waiting = await ownWrites('waiting');
  const count = waiting.length;
  const more = count === 0 && (await keptRows(await syncKept())).length > 0;
  return withMark(await withTicks(page, waiting), (words, plural) => count > 0
    ? { text: plural(words.waiting, count), to: '#sync-device' }
    : { text: words.offline, ...(more ? { more: words.open, to: '#sync-kept' } : {}) });
}

// A page of the network says only that a write was held: one that waits is on its way as the page opens.
async function heldMark(page) {
  if (!page.ok || !(page.headers.get('content-type') || '').startsWith('text/html')) return page;
  const count = (await ownWrites('held')).length;
  return count > 0
    ? withMark(page, (words, plural) => ({ held: true, text: plural(words.held, count), to: '#sync-device' }))
    : page;
}

// The page a held write was made on, where it is written again: the usual address of a kept page.
function pageOf(path) {
  const page = path.split('?')[0];
  const tasks = page === TASKS_KEPT ? MY_TASKS : tasksAt(page);
  if (tasks) return tasks;
  return page.replace(new RegExp('^(/portal/money/' + ID + ')/offline$'), '$1/new');
}

// /portal/sync with the device's writes of its person drawn into its list, from the rows its page carries: the
// held first, since they wait for the person; then what waits for a connection, and the button that sends it.
async function withDevice(page) {
  const text = await page.text();
  const owner = (OWNER_MARK.exec(text) || [])[1] || '';
  try { await dropOthers(owner); } catch { /* drawn as the queue holds it */ }
  const lang = langOf(text);
  let entries = [];
  try { entries = await waitingWrites(); } catch { entries = []; }
  const mine = entries.filter((entry) => entry.owner === owner)
    .sort((a, b) => Number(b.state === 'held') - Number(a.state === 'held') || a.at - b.at);
  const others = entries.length - mine.length;
  let body = text;
  if (mine.length > 0 || others > 0) {
    // In the organisation's zone, as the rest of the page writes its hours.
    const when = new Intl.DateTimeFormat(DATES[lang], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: ZONE,
    });
    const rows = mine.map((entry) =>
      templateOf(text, 'row', entry.state === 'held' ? 'held' : 'waiting')
        .split('@@label@@').join(escapeHtml(entry.label || entry.path))
        .split('@@when@@').join(escapeHtml(when.format(new Date(entry.at))))
        .split('@@reason@@').join(templateOf(text, 'reason', entry.reason || 'form'))
        .split('@@page@@').join(escapeHtml(pageOf(entry.path)))
        .split('@@entry@@').join(escapeHtml(entry.id)));
    if (mine.some((entry) => entry.state === 'waiting')) rows.push(templateOf(text, 'row', 'send'));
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
  await sendFirst();
  let page;
  try {
    page = await fetch(request);
  } catch {
    const cache = await caches.open(WRITING);
    page = await cache.match(SYNC);
    if (!page) return offlinePage();
    return withMark(await withKept(await withDevice(page)), (words) => ({ text: words.offline }));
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
  const back = form ? String(form.get('back') || '') : '';
  if (action === 'sync.forget') {
    try { await dropWrite(String(form.get('entry') || '')); } catch { /* nothing kept */ }
  } else if (action === 'sync.send') {
    await flush();
  }
  const to = ONE_TASK.test(back) ? MY_TASKS + '#' + back : SYNC;
  return Response.redirect(new URL(to, self.location.origin).href, 303);
}

// The kept copy for a navigation the network cannot answer: a file at its own address, the list for the materials, the
// copy of a material for its page.
async function kept(url) {
  const cache = await caches.open(READING);
  if (FILE.test(url.pathname)) return cache.match(url.pathname + url.search);
  const requests = await cache.keys();
  const asked = PAGE.exec(url.pathname);
  const copy = asked && requests.find((request) =>
    new URL(request.url).pathname === RESOURCES + '/' + asked[1] + '/offline');
  const found = [PLACE, RESOURCES, LIST].includes(url.pathname)
    ? await cache.match(LIST)
    : copy && (await cache.match(copy));
  return found && onlySaved(found, new Set(requests.map(pathOf)), url.searchParams.get('q') || '');
}

const folded = (text) => text.normalize('NFD').replace(/\\p{Diacritic}/gu, '').toLowerCase();
// A row of the kept list (src/components/portal-resources/ResourceRow.astro), and its name as the page writes it.
const ROW = /<li class="rd-row"(?: [a-z-]+(?:="[^"]*")?)*>/g;
const nameOf = (row) => ((/ data-name="([^"]*)"/.exec(row) || [])[1] || '')
  .replace(/&(quot|#34);/g, '"').replace(/&(amp|#38);/g, '&');

// A page read offline with what the device does not hold marked, so that the page draws no row that leads nowhere and
// says of a file that it is not saved; the list also with what its address searches for.
async function onlySaved(page, held, search) {
  const pages = new Set([...held].filter((path) => !isFile(path)).map((path) => path.split('?')[0]));
  const words = folded(search).split(/\\s+/).filter((word) => word !== '');
  let saved = 0;
  let left = 0;
  const text = (await page.text())
    .replace(/ data-keeps="([^"]+)"/g, (whole, path) =>
      (isFile(path) ? held.has(path) : pages.has(path.split('?')[0])) ? whole : whole + ' data-unsaved')
    .replace(ROW, (row) => {
      if (row.includes(' data-unsaved')) return row;
      saved += 1;
      const name = nameOf(row);
      if (!words.every((word) => name.includes(word))) return row.slice(0, -1) + ' hidden>';
      left += 1;
      return row;
    })
    .replace(' data-none hidden', saved > 0 && left === 0 ? ' data-none' : ' data-none hidden')
    .replace(' data-nothing hidden', saved === 0 ? ' data-nothing' : ' data-nothing hidden')
    // What was typed comes last, so that no mark of the page is looked for in it. The first of two values is the one a
    // browser reads.
    .replace(' data-asked', () => ' value="' + escapeHtml(search) + '" data-asked');
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  return new Response(text, { status: page.status, statusText: page.statusText, headers });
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
    for (const lang of LANGUAGES) {
      const spoken = await fetch(offlineIn(lang), { cache: 'no-store', credentials: 'omit' });
      if (spoken.ok) await cache.put(offlineIn(lang), spoken);
    }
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
    // The first reading is asked for by a message to itself: made here, it would hold back every page until all is kept.
    if (self.registration.active) self.registration.active.postMessage({ type: KEEP });
  })());
});

// A page, or the worker itself once it is active, asks for a reading: at once when somebody pressed "Save the rest".
self.addEventListener('message', (event) => {
  const asked = event.data;
  if (!asked || asked.type !== KEEP) return;
  event.waitUntil((async () => {
    if (asked.now === true) await keptAgain();
    // The end is told however the reading went: the button of a page waits for it.
    await tell({ done: true, full: await keepReading(asked.now === true).catch(() => false) });
    await refreshWriting();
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
    event.waitUntil(Promise.all([forget(), forgetWriting(), forgetPush()]));
    return;
  }
  // docs/hardening.md, review H5, P2-02.1: the sign-out on every device posts action=everywhere to the
  // sessions page, which ends this session too, and the worker forgot nothing there, so the caches and the
  // queue, receipt photographs included, stayed on the device. A copy of the body is read; the post itself
  // goes on below as before. A post there that names another action forgets nothing.
  if (request.method === 'POST' && url.pathname === SESSIONS) {
    event.waitUntil(request.clone().formData().then(
      (form) => form.get('action') === EVERYWHERE
        ? Promise.all([forget(), forgetWriting(), forgetPush()])
        : undefined,
      () => undefined,
    ));
  }
  // The press that opens a team, sent by the page's script or by the browser itself: the post goes on below as before.
  if (request.method === 'POST' && url.pathname === TEAM) event.waitUntil(readAgain());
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
      event.waitUntil(carried.then(flush, () => undefined)
        .then(() => CHECKLIST.test(url.pathname) ? keepAgain(url.pathname) : undefined));
      return;
    }
    if (isPortal(url)) {
      event.respondWith(fetch(request).catch(() => offlinePage()));
    }
    return;
  }
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && isPortal(url)) {
    event.waitUntil(keepReading(false));
    event.waitUntil(refreshWriting().then(flush, () => undefined));
    if (url.pathname === SYNC) {
      event.respondWith(syncPage(request));
      return;
    }
    // A task moved without a connection is sent before the tasks are read, not after: the page would show it unmoved. So
    // is a tick of what to bring before My trip.
    const before = STARTS.includes(url.pathname) || TASK_PAGES.test(url.pathname) ||
      TRIP_PARTS.includes(url.pathname) || ONE_TRIP.test(url.pathname)
      ? ownWrites('waiting').then((waiting) => (waiting.length > 0 ? sendFirst() : undefined))
      : Promise.resolve();
    const answer = before.then(() => fetch(request));
    if (STARTS.includes(url.pathname)) event.waitUntil(answer.then(forgetAtTheDoor).catch(() => undefined));
    event.respondWith(answer.then(heldMark, async () => {
      const writing = await keptForWriting(url);
      if (writing) return offlineMark(writing);
      const copy = await kept(url);
      if (copy) return offlineMark(copy);
      return offlinePage();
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
