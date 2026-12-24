/**
 * The portal's service worker (src/portal/worker.ts), its script run in a context of its own with stand-ins of
 * what a browser gives a worker: `self` and its events, the Cache Storage, an IndexedDB of one store and the
 * network. docs/hardening.md, review H4:
 *
 * - P2-12.1: a push leads only to an address whose path, once resolved on the worker's origin, is under
 *   `/notifications/`. It was tested by its first characters before it was resolved, so
 *   `/notifications/../admin/people` led to `/admin/people`.
 * - P3-06.1: the queue of writes and the writing cache were forgotten only at a sign-out post. What waits is
 *   now sent only for the person signed in now, as the list read at that moment says.
 * - P3-06.1, second round (the lead's ruling): the first round deleted every queued write when the server
 *   answered that the session was gone, so a person whose session lapsed offline lost what they wrote. At
 *   such an answer the reading and writing caches are now forgotten and what waits stays, marked with its
 *   person; it is sent when that person is signed in again, and dropped at a sign-out post or when a list
 *   names another person signed in on the device. The sign-in's callback lets go of both caches.
 * - Review H5, P2-02.1: the sign-out on every device (a post of action=everywhere to the sessions page) left
 *   both caches and what waits on the device. The worker now forgets them at that post as at the sign-out's.
 *
 * Every id and name is invented.
 */
import { runInNewContext } from 'node:vm';

import { describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '@platform/core/identity';

import { SESSIONS_PATH } from '../src/components/portal/words.ts';
import { SYNC_PATH } from '../src/components/sync/paths.ts';
import { PORTAL_PAGES } from '../src/portal/nav.ts';
import {
  OFFLINE_CACHE,
  OFFLINE_PATHS,
  QUEUE_DATABASE,
  READING_CACHE,
  READING_LIST,
  serviceWorkerScript,
  SIGN_OUT_EVERYWHERE,
  WRITING_CACHE,
} from '../src/portal/worker.ts';
import { routeOf } from '../src/routes.ts';

const ORIGIN = 'https://portal.example.org';
const FIRST = '11111111-1111-4111-8111-111111111111';
const SECOND = '22222222-2222-4222-8222-222222222222';
const LIST = '33333333-3333-4333-8333-333333333333';

/** A stand-in of a cache: answers kept by their absolute address. */
class FakeCache {
  readonly entries = new Map<string, Response>();

  private key(request: string | Request): string {
    return new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;
  }

  match(
    request: string | Request,
    options?: { ignoreSearch?: boolean },
  ): Promise<Response | undefined> {
    const key = this.key(request);
    for (const [address, answer] of this.entries) {
      const same =
        options?.ignoreSearch === true
          ? address.split('?')[0] === key.split('?')[0]
          : address === key;
      if (same) return Promise.resolve(answer.clone());
    }
    return Promise.resolve(undefined);
  }

  put(request: string | Request, answer: Response): Promise<void> {
    this.entries.set(this.key(request), answer);
    return Promise.resolve();
  }

  delete(request: string | Request): Promise<boolean> {
    return Promise.resolve(this.entries.delete(this.key(request)));
  }

  keys(): Promise<Request[]> {
    return Promise.resolve([...this.entries.keys()].map((address) => new Request(address)));
  }

  add(): Promise<void> {
    return Promise.resolve();
  }

  addAll(): Promise<void> {
    return Promise.resolve();
  }
}

/** A stand-in of the Cache Storage. */
class FakeCaches {
  readonly named = new Map<string, FakeCache>();

  open(name: string): Promise<FakeCache> {
    let cache = this.named.get(name);
    if (cache === undefined) {
      cache = new FakeCache();
      this.named.set(name, cache);
    }
    return Promise.resolve(cache);
  }

  delete(name: string): Promise<boolean> {
    return Promise.resolve(this.named.delete(name));
  }

  keys(): Promise<string[]> {
    return Promise.resolve([...this.named.keys()]);
  }

  async match(request: string, options?: { cacheName?: string }): Promise<Response | undefined> {
    const cache = options?.cacheName === undefined ? undefined : this.named.get(options.cacheName);
    return cache?.match(request);
  }
}

/** A write as the worker keeps it in its queue. */
interface Entry {
  id: string;
  owner: string;
  label: string;
  path: string;
  type: string;
  fields: [string, string][];
  at: number;
  state: 'waiting' | 'held';
  reason: string;
}

/** A stand-in of IndexedDB holding the worker's one store, keyed by `id`. */
function fakeIndexedDb(rows: Map<string, Entry>): unknown {
  const store = {
    getAll: () => ({ result: [...rows.values()] }),
    put: (entry: Entry) => {
      rows.set(entry.id, entry);
      return { result: entry.id };
    },
    delete: (id: string) => {
      rows.delete(id);
      return { result: undefined };
    },
    clear: () => {
      rows.clear();
      return { result: undefined };
    },
  };
  const db = {
    createObjectStore: () => store,
    transaction: () => {
      const tx: { objectStore: () => typeof store; oncomplete?: () => void } = {
        objectStore: () => store,
      };
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
    close: () => undefined,
  };
  return {
    open: (name: string) => {
      expect(name).toBe(QUEUE_DATABASE);
      const opening: { result: unknown; onsuccess?: () => void } = { result: db };
      setTimeout(() => opening.onsuccess?.(), 0);
      return opening;
    },
  };
}

/** An answer a fetch made with `redirect: 'manual'` gives for a redirect. */
function opaqueRedirect(): Response {
  return { type: 'opaqueredirect', status: 0, ok: false, redirected: false, url: '' } as Response;
}

/** The page of `/portal/sync` drawn for `person`. */
function syncPage(person: string): Response {
  return new Response(
    `<html lang="en"><main data-owner="${person}"><ul data-sync-device></ul></main></html>`,
    {
      status: 200,
      headers: { 'content-type': 'text/html' },
    },
  );
}

type Network = (path: string, init: RequestInit | undefined) => Response;

/** A worker running its script, with what it was handed. */
interface Running {
  caches: FakeCaches;
  queue: Map<string, Entry>;
  fetched: { path: string; method: string }[];
  shown: { title: string; options: { data: { url: string } } }[];
  opened: string[];
  dispatch(type: string, event: Record<string, unknown>): Promise<unknown>;
}

function startWorker(network: Network): Running {
  const handlers = new Map<string, (event: unknown) => void>();
  const caches = new FakeCaches();
  const queue = new Map<string, Entry>();
  const fetched: { path: string; method: string }[] = [];
  const shown: Running['shown'] = [];
  const opened: string[] = [];
  const self = {
    location: { origin: ORIGIN, host: new URL(ORIGIN).host },
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      handlers.set(type, handler),
    registration: {
      showNotification: (title: string, options: Running['shown'][number]['options']) => {
        shown.push({ title, options });
        return Promise.resolve();
      },
    },
    clients: {
      matchAll: () => Promise.resolve([]),
      openWindow: (href: string) => {
        opened.push(href);
        return Promise.resolve();
      },
    },
    crypto: globalThis.crypto,
  };
  const fetch = (input: string | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
    const method = init?.method ?? (typeof input === 'string' ? 'GET' : input.method);
    fetched.push({ path: url.pathname, method });
    return Promise.resolve(network(url.pathname, init));
  };
  runInNewContext(serviceWorkerScript(), {
    self,
    caches,
    indexedDB: fakeIndexedDb(queue),
    fetch,
    Response,
    Request,
    Headers,
    URL,
    URLSearchParams,
    FormData,
    Intl,
    setTimeout,
  });
  return {
    caches,
    queue,
    fetched,
    shown,
    opened,
    async dispatch(type, event) {
      const waits: Promise<unknown>[] = [];
      let answered: Promise<unknown> | undefined;
      const handler = handlers.get(type);
      if (handler === undefined) throw new Error(`The worker has no ${type} handler`);
      handler({
        ...event,
        waitUntil: (promise: Promise<unknown>) => waits.push(promise),
        respondWith: (promise: Promise<unknown>) => {
          answered = promise;
        },
      });
      const answer = await answered;
      await Promise.all(waits);
      // A flush started by a navigation runs after the refresh it follows.
      await new Promise((done) => setTimeout(done, 20));
      return answer;
    },
  };
}

/** A navigation of the browser to `path`. */
function navigation(path: string): { request: Request } {
  const request = new Request(new URL(path, ORIGIN));
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  return { request };
}

/** A write of `owner` waiting in the queue. */
function waitingOf(owner: string, id: string): Entry {
  return {
    id,
    owner,
    label: 'A checklist item',
    path: `/checklists/${LIST}`,
    type: 'application/x-www-form-urlencoded',
    fields: [
      ['action', 'item.tick'],
      ['sync_key', id],
    ],
    at: Date.now(),
    state: 'waiting',
    reason: '',
  };
}

/** The writing cache as the list of `owner` left it, read `ageMs` ago, with a kept page. */
async function keptFor(running: Running, owner: string, ageMs: number): Promise<void> {
  const cache = await running.caches.open(WRITING_CACHE);
  await cache.put(SYNC_PATH, syncPage(owner));
  await cache.put(`${SYNC_PATH}/owner`, new Response(owner));
  await cache.put(`${SYNC_PATH}/read-at`, new Response(String(Date.now() - ageMs)));
  await cache.put('/portal/tasks/offline', new Response(`<p>The tasks of ${owner}</p>`));
}

describe('the paths the worker answers without a connection', () => {
  // The list is the worker's own, so that a page taken out of a menu does not leave the pages a phone finds offline.
  test('hold every page of the portal, and /more, whose links are still about', () => {
    const under = (path: string): boolean =>
      OFFLINE_PATHS.some((each) => path === each || path.startsWith(`${each}/`));
    for (const pattern of Object.keys(PORTAL_PAGES)) {
      expect([pattern, under(pattern)]).toEqual([pattern, true]);
    }
    expect(OFFLINE_PATHS).toContain('/more');
    // The control: a page of the control panel is none of them.
    expect(under('/admin/people')).toBe(false);
  });

  test('are pages the service has', () => {
    for (const path of OFFLINE_PATHS) expect([path, routeOf(path)?.page]).toEqual([path, true]);
  });
});

describe('a push leads under /notifications/ once resolved (P2-12.1)', () => {
  test.each([
    ['/notifications/../admin/people'],
    ['/notifications/%2e%2e/admin'],
    ['/notifications/./../../admin'],
    ['https://elsewhere.example.net/notifications/x'],
    ['//elsewhere.example.net/notifications/x'],
  ])('%s is not followed: the push leads to the notifications', async (asked) => {
    const running = startWorker(() => new Response(null, { status: 404 }));

    await running.dispatch('push', {
      data: { json: () => ({ title: 'A notice', body: 'Words', url: asked }) },
    });

    expect(running.shown).toHaveLength(1);
    expect(running.shown[0]?.options.data.url).toBe('/notifications');
  });

  test('an address of a notification is followed as it is', async () => {
    const running = startWorker(() => new Response(null, { status: 404 }));
    const address = `/notifications/${FIRST}`;

    await running.dispatch('push', { data: { json: () => ({ title: 'A notice', url: address }) } });

    expect(running.shown[0]?.options.data.url).toBe(address);
  });

  test('a click on a notice whose kept address leaves the notifications opens the notifications', async () => {
    const running = startWorker(() => new Response(null, { status: 404 }));

    await running.dispatch('notificationclick', {
      notification: { close: () => undefined, data: { url: '/notifications/../admin/people' } },
    });

    expect(running.opened).toEqual([`${ORIGIN}/notifications`]);
  });
});

/** The reading cache as the list left it, read `ageMs` ago, with a kept copy. */
async function readingKept(running: Running, ageMs: number): Promise<void> {
  const cache = await running.caches.open(READING_CACHE);
  await cache.put(READING_LIST, new Response('<p>The list</p>'));
  await cache.put(`${READING_LIST}/read-at`, new Response(String(Date.now() - ageMs)));
}

/** An answer of a write that led on to the page it was made on. */
function landed(): Response {
  const answer = new Response('<p>done</p>', { status: 200 });
  Object.defineProperty(answer, 'redirected', { value: true });
  Object.defineProperty(answer, 'url', { value: `${ORIGIN}/checklists/${LIST}` });
  return answer;
}

/** The posts the worker sent. */
function posts(running: Running): { path: string; method: string }[] {
  return running.fetched.filter((call) => call.method === 'POST');
}

const HOUR = 60 * 60 * 1000;

describe('the device forgets what the session leaves and keeps what its person wrote (P3-06.1)', () => {
  test('a redirect of the lists forgets the kept copies and pages, and what waits stays for its person', async () => {
    const running = startWorker((path) => {
      if (path === SYNC_PATH || path === READING_LIST) return opaqueRedirect();
      return new Response('<p>page</p>', { status: 200 });
    });
    await keptFor(running, FIRST, HOUR);
    await readingKept(running, HOUR);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));

    await running.dispatch('fetch', navigation('/home'));

    expect(running.caches.named.has(WRITING_CACHE)).toBe(false);
    expect(running.caches.named.has(READING_CACHE)).toBe(false);
    expect(running.queue.get('w1')).toMatchObject({ owner: FIRST, state: 'waiting' });
  });

  test('a 401 to a write sent from the queue forgets the kept pages, and every write stays waiting', async () => {
    const running = startWorker((path, init) => {
      if (path === SYNC_PATH) return syncPage(FIRST);
      if (init?.method === 'POST') return new Response(null, { status: 401 });
      return new Response('<p>page</p>', { status: 200 });
    });
    await keptFor(running, FIRST, 0);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));
    running.queue.set('w2', waitingOf(FIRST, 'w2'));

    await running.dispatch('fetch', navigation('/home'));

    expect(posts(running)).toHaveLength(1);
    expect(running.caches.named.has(WRITING_CACHE)).toBe(false);
    expect([...running.queue.keys()].sort()).toEqual(['w1', 'w2']);
    expect([...running.queue.values()].map((entry) => entry.state)).toEqual(['waiting', 'waiting']);
  });

  test('a write kept through a lapsed session is sent once the same person is signed in again', async () => {
    let signedIn = false;
    const running = startWorker((path, init) => {
      if (path === SYNC_PATH || path === READING_LIST) {
        return signedIn ? syncPage(FIRST) : opaqueRedirect();
      }
      if (init?.method === 'POST') return landed();
      return new Response('<p>page</p>', { status: 200 });
    });
    await keptFor(running, FIRST, HOUR);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));

    await running.dispatch('fetch', navigation('/home'));
    expect(running.queue.has('w1')).toBe(true);

    signedIn = true;
    await running.dispatch('fetch', navigation(IDENTITY_PATHS.callback));
    await running.dispatch('fetch', navigation('/home'));

    expect(posts(running)).toEqual([{ path: `/checklists/${LIST}`, method: 'POST' }]);
    expect(running.queue.size).toBe(0);
  });

  test("another person signed in on the device: the first person's writes, waiting and held, are let go", async () => {
    const running = startWorker((path, init) => {
      if (path === SYNC_PATH) return syncPage(SECOND);
      if (init?.method === 'POST') return new Response(null, { status: 400 });
      return new Response('<p>page</p>', { status: 200 });
    });
    await keptFor(running, FIRST, HOUR);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));
    running.queue.set('w2', { ...waitingOf(FIRST, 'w2'), state: 'held', reason: 'form' });
    running.queue.set('w3', { ...waitingOf(SECOND, 'w3'), state: 'held', reason: 'form' });

    await running.dispatch('fetch', navigation('/home'));

    expect(posts(running)).toEqual([]);
    expect([...running.queue.keys()]).toEqual(['w3']);
  });

  test('a write is not sent while another person is signed in, though the kept list is recent', async () => {
    const running = startWorker((path, init) => {
      if (path === SYNC_PATH) return syncPage(SECOND);
      if (init?.method === 'POST') return new Response(null, { status: 400 });
      return new Response('<p>page</p>', { status: 200 });
    });
    // The list was read for the first person a minute ago: the worker does not read it again for its pages.
    await keptFor(running, FIRST, 60 * 1000);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));

    await running.dispatch('fetch', navigation('/home'));

    expect(posts(running)).toEqual([]);
    expect(running.queue.has('w1')).toBe(false);
  });

  test("the person signed in now has their own write sent and let go (the harness's control)", async () => {
    const running = startWorker((path, init) => {
      if (path === SYNC_PATH) return syncPage(FIRST);
      if (init?.method === 'POST') return landed();
      return new Response('<p>page</p>', { status: 200 });
    });
    await keptFor(running, FIRST, 60 * 1000);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));

    await running.dispatch('fetch', navigation('/home'));

    expect(posts(running)).toHaveLength(1);
    expect(running.queue.size).toBe(0);
    expect(running.caches.named.has(WRITING_CACHE)).toBe(true);
  });

  test('a sign-out post forgets what waits and both caches (the control)', async () => {
    const running = startWorker(() => new Response(null, { status: 303 }));
    await keptFor(running, FIRST, 60 * 1000);
    await readingKept(running, 60 * 1000);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));

    await running.dispatch('fetch', {
      request: new Request(new URL(IDENTITY_PATHS.signOut, ORIGIN), { method: 'POST' }),
    });

    expect(running.queue.size).toBe(0);
    expect(running.caches.named.has(WRITING_CACHE)).toBe(false);
    expect(running.caches.named.has(READING_CACHE)).toBe(false);
  });

  test('the sign-out on every device forgets what waits and both caches (P2-02.1)', async () => {
    const running = startWorker(() => new Response(null, { status: 303 }));
    await keptFor(running, FIRST, 60 * 1000);
    await readingKept(running, 60 * 1000);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));

    // The page's form posts to its own address with the query it was opened with (withQuery).
    const request = new Request(new URL(`${SESSIONS_PATH}?lang=es`, ORIGIN), {
      method: 'POST',
      body: new URLSearchParams({ action: SIGN_OUT_EVERYWHERE }),
    });
    Object.defineProperty(request, 'mode', { value: 'navigate' });
    await running.dispatch('fetch', { request });

    expect(running.queue.size).toBe(0);
    expect(running.caches.named.has(WRITING_CACHE)).toBe(false);
    expect(running.caches.named.has(READING_CACHE)).toBe(false);
    // The post itself still goes to the server.
    expect(running.fetched).toContainEqual({ path: SESSIONS_PATH, method: 'POST' });
  });

  test('a post to the sessions page that names another action forgets nothing (P2-02.1)', async () => {
    const running = startWorker(() => new Response(null, { status: 400 }));
    await keptFor(running, FIRST, 60 * 1000);
    await readingKept(running, 60 * 1000);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));

    const request = new Request(new URL(SESSIONS_PATH, ORIGIN), {
      method: 'POST',
      body: new URLSearchParams({ action: 'session.end', session: SECOND }),
    });
    Object.defineProperty(request, 'mode', { value: 'navigate' });
    await running.dispatch('fetch', { request });

    expect(running.queue.has('w1')).toBe(true);
    expect(running.caches.named.has(WRITING_CACHE)).toBe(true);
    expect(running.caches.named.has(READING_CACHE)).toBe(true);
  });

  test("the sign-in's callback lets go of the kept copies and pages of whoever was signed in before", async () => {
    const running = startWorker(() => new Response(null, { status: 303 }));
    await keptFor(running, FIRST, 60 * 1000);
    await readingKept(running, 60 * 1000);
    await running.caches.open(OFFLINE_CACHE);
    running.queue.set('w1', waitingOf(FIRST, 'w1'));

    await running.dispatch('fetch', navigation(IDENTITY_PATHS.callback));

    expect(running.caches.named.has(WRITING_CACHE)).toBe(false);
    expect(running.caches.named.has(READING_CACHE)).toBe(false);
    expect(running.caches.named.has(OFFLINE_CACHE)).toBe(true);
    expect(running.queue.has('w1')).toBe(true);
  });
});
