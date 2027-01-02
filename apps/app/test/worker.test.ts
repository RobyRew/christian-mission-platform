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
 * - Review H7: a device went on being told of the notices of whoever signed out of it. Both sign-out posts end the
 *   browser's subscription to push.
 * - docs/slices/P1-24.md, section 3: what is kept was read while the team was a secret, so the press that opens it makes
 *   both lists due again.
 *
 * Every id and name is invented.
 */
import { runInNewContext } from 'node:vm';

import { describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '@platform/core/identity';

import { SHELF } from '../src/components/finance/photo-shelf.ts';
import { SESSIONS_PATH } from '../src/components/portal/words.ts';
import { OPENING_POST, TEAM_PATH } from '../src/components/reveal/words.ts';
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
  START_PATHS,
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
  /** How often the browser's subscription to push was ended; the browser holds one until then. */
  unsubscribed: () => number;
  dispatch(type: string, event: Record<string, unknown>): Promise<unknown>;
}

/** A worker in a browser that holds a subscription to push, or in one that has no push at all. */
function startWorker(network: Network, push: 'held' | 'none' | 'failing' = 'held'): Running {
  const handlers = new Map<string, (event: unknown) => void>();
  const caches = new FakeCaches();
  const queue = new Map<string, Entry>();
  const fetched: { path: string; method: string }[] = [];
  const shown: Running['shown'] = [];
  const opened: string[] = [];
  let unsubscribed = 0;
  const pushManager = {
    getSubscription: () =>
      push === 'failing'
        ? Promise.reject(new Error('no push service'))
        : Promise.resolve(
            unsubscribed > 0
              ? null
              : {
                  unsubscribe: () => {
                    unsubscribed += 1;
                    return Promise.resolve(true);
                  },
                },
          ),
  };
  const self = {
    location: { origin: ORIGIN, host: new URL(ORIGIN).host },
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      handlers.set(type, handler),
    registration: {
      showNotification: (title: string, options: Running['shown'][number]['options']) => {
        shown.push({ title, options });
        return Promise.resolve();
      },
      ...(push === 'none' ? {} : { pushManager }),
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
    unsubscribed: () => unsubscribed,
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
    for (const path of [...OFFLINE_PATHS, ...START_PATHS]) {
      expect([path, routeOf(path)?.page]).toEqual([path, true]);
    }
  });

  // docs/slices/P1-23.md, section 2: the app starts at the door, and an installed copy or an old link at the addresses
  // that lead there.
  test('without a connection /, /home and /admin are answered alike, with the page of what works now', async () => {
    const running = startWorker(() => {
      throw new TypeError('no network');
    });
    await keptFor(running, FIRST, 60 * 1000);
    const cache = await running.caches.open(OFFLINE_CACHE);
    await cache.put(
      '/offline?lang=en',
      new Response('<html lang="en">the page without one</html>'),
    );
    const answers: string[] = [];
    for (const path of ['/', '/?lang=en', '/home', '/admin']) {
      const answer = (await running.dispatch('fetch', navigation(path))) as Response | undefined;
      answers.push((await answer?.text()) ?? `${path} was not answered`);
    }
    expect(new Set(answers)).toEqual(new Set(['<html lang="en">the page without one</html>']));
  });

  test('the rest of the office is not the worker’s', async () => {
    const running = startWorker(() => new Response('<p>people</p>'));
    expect(await running.dispatch('fetch', navigation('/admin/people'))).toBeUndefined();
  });

  test('with a connection / is the server’s answer, read anew each time and kept nowhere', async () => {
    let person = 'one';
    const running = startWorker((path) =>
      path === SYNC_PATH ? syncPage(FIRST) : new Response(`<p>Today of ${person}</p>`),
    );
    await keptFor(running, FIRST, 60 * 1000);
    const today = async (): Promise<string> =>
      ((await running.dispatch('fetch', navigation('/'))) as Response).text();
    expect(await today()).toBe('<p>Today of one</p>');
    person = 'another';
    expect(await today()).toBe('<p>Today of another</p>');
    for (const [name, cache] of running.caches.named) {
      expect([name, [...cache.entries.keys()].filter((each) => each === `${ORIGIN}/`)]).toEqual([
        name,
        [],
      ]);
    }
  });
});

// docs/slices/P1-23.md, section 5.1: who the person is, their devices and their data are on it.
describe('a person’s own settings', () => {
  test('are the server’s answer and kept nowhere, and without a connection the page of what works now', async () => {
    let connected = true;
    const running = startWorker((path) => {
      if (!connected) throw new TypeError('no network');
      return path === SYNC_PATH ? syncPage(FIRST) : new Response(`<p>${path}</p>`);
    });
    await keptFor(running, FIRST, 60 * 1000);
    const offline = await running.caches.open(OFFLINE_CACHE);
    await offline.put('/offline?lang=en', new Response('<html lang="en">what works now</html>'));
    const settings = async (): Promise<string> =>
      ((await running.dispatch('fetch', navigation('/me?lang=en'))) as Response).text();
    expect(await settings()).toBe('<p>/me</p>');
    for (const [name, cache] of running.caches.named) {
      const kept = [...cache.entries.keys()].filter((each) => new URL(each).pathname === '/me');
      expect([name, kept]).toEqual([name, []]);
    }
    connected = false;
    expect(await settings()).toBe('<html lang="en">what works now</html>');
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

  test("a sign-out takes a receipt's photograph on its way too, from either page (P1-22)", async () => {
    const everywhere = new Request(new URL(SESSIONS_PATH, ORIGIN), {
      method: 'POST',
      body: new URLSearchParams({ action: SIGN_OUT_EVERYWHERE }),
    });
    const here = new Request(new URL(IDENTITY_PATHS.signOut, ORIGIN), { method: 'POST' });
    for (const request of [here, everywhere]) {
      Object.defineProperty(request, 'mode', { value: 'navigate' });
      const running = startWorker(() => new Response(null, { status: 303 }));
      await running.caches.open(SHELF);
      await running.dispatch('fetch', { request });
      expect(running.caches.named.has(SHELF), request.url).toBe(false);
    }
  });

  test("both sign-outs end the browser's subscription to push, once, and no other post or page does (H7)", async () => {
    const posted = (path: string, action?: string): Request => {
      const request = new Request(new URL(path, ORIGIN), {
        method: 'POST',
        ...(action === undefined ? {} : { body: new URLSearchParams({ action }) }),
      });
      Object.defineProperty(request, 'mode', { value: 'navigate' });
      return request;
    };
    const ended: [string, string | undefined, number][] = [];
    for (const [path, action] of [
      [IDENTITY_PATHS.signOut, undefined],
      [SESSIONS_PATH, SIGN_OUT_EVERYWHERE],
      [SESSIONS_PATH, 'session.end'],
      ['/me', 'mute'],
    ] as const) {
      const running = startWorker(() => new Response(null, { status: 303 }));
      await running.dispatch('fetch', { request: posted(path, action) });
      await running.dispatch('fetch', navigation('/home'));
      ended.push([path, action, running.unsubscribed()]);
    }
    expect(ended).toEqual([
      [IDENTITY_PATHS.signOut, undefined, 1],
      [SESSIONS_PATH, SIGN_OUT_EVERYWHERE, 1],
      [SESSIONS_PATH, 'session.end', 0],
      ['/me', 'mute', 0],
    ]);
  });

  test.each(['none', 'failing'] as const)(
    'a sign-out forgets the rest in a browser whose push is %s (H7)',
    async (push) => {
      const running = startWorker(() => new Response(null, { status: 303 }), push);
      await keptFor(running, FIRST, 60 * 1000);
      running.queue.set('w1', waitingOf(FIRST, 'w1'));
      await running.dispatch('fetch', {
        request: new Request(new URL(IDENTITY_PATHS.signOut, ORIGIN), { method: 'POST' }),
      });
      expect(running.queue.size).toBe(0);
      expect(running.caches.named.has(WRITING_CACHE)).toBe(false);
    },
  );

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

describe('the press that opens a team (docs/slices/P1-24.md, section 3)', () => {
  /** A minute after both lists were read, `post` is sent and a page of the portal is opened. */
  async function listsReadAfter(post: Request | undefined, readAt = Date.now() - 60 * 1000) {
    const running = startWorker((path, init) => {
      if (init?.method === 'POST') return new Response(null, { status: 303 });
      return path === SYNC_PATH ? syncPage(FIRST) : new Response('<p>a page</p>');
    });
    await keptFor(running, FIRST, Date.now() - readAt);
    const reading = await running.caches.open(READING_CACHE);
    await reading.put(`${READING_LIST}/read-at`, new Response(String(readAt)));
    if (post !== undefined) await running.dispatch('fetch', { request: post });
    running.fetched.length = 0;
    await running.dispatch('fetch', navigation('/home'));
    return running.fetched.filter(({ path }) => LISTS.includes(path)).map(({ path }) => path);
  }
  const LISTS = [READING_LIST, SYNC_PATH];
  const posted = (path: string) =>
    new Request(new URL(path, ORIGIN), {
      method: 'POST',
      body: new URLSearchParams({ season: LIST }),
    });

  test('makes the device read both lists again, and another post does not', async () => {
    expect((await listsReadAfter(posted(OPENING_POST))).toSorted()).toEqual(LISTS.toSorted());
    expect(await listsReadAfter(posted('/notifications'))).toEqual([]);
    expect(await listsReadAfter(undefined)).toEqual([]);
  });

  test('brings nothing back to a device its person emptied', async () => {
    const ahead = Date.now() + 365 * 24 * HOUR;
    expect(await listsReadAfter(posted(OPENING_POST), ahead)).toEqual([]);
  });
});

// docs/slices/P1-22.md, 3.13: the health of a team is opened by a post of its page. A phone holds nothing of it.
describe('the press that opens the health of a team', () => {
  const press = (): { request: Request } => {
    const request = new Request(new URL(TEAM_PATH, ORIGIN), {
      method: 'POST',
      body: new URLSearchParams({ action: 'health.open', team: LIST, sync_owner: FIRST }),
    });
    Object.defineProperty(request, 'mode', { value: 'navigate' });
    return { request };
  };
  const answered = '<html lang="en"><p>An invented allergy</p></html>';
  /** Everything the worker's caches hold. */
  async function held(running: Running): Promise<string> {
    const all: string[] = [];
    for (const cache of running.caches.named.values()) {
      for (const response of cache.entries.values()) all.push(await response.clone().text());
    }
    return all.join('\n');
  }

  test('goes to the network as it is, and nothing of the answer is kept', async () => {
    const running = startWorker((path, init) => {
      if (path === SYNC_PATH) return syncPage(FIRST);
      return new Response(
        init?.method === 'POST' || path === TEAM_PATH ? answered : '<p>a page</p>',
      );
    });
    await keptFor(running, FIRST, 60 * 1000);
    const answer = (await running.dispatch('fetch', press())) as Response;
    expect(await answer.text()).toContain('An invented allergy');
    await running.dispatch('fetch', navigation(TEAM_PATH));
    expect(running.queue.size).toBe(0);
    expect(await held(running)).toContain('The tasks of');
    expect(await held(running)).not.toContain('allergy');
  });

  test('without a connection waits nowhere: it is answered with the page that says so', async () => {
    // Rejected as a browser rejects it: the worker answers this post by the promise alone.
    const running = startWorker(() => Promise.reject(new TypeError('no network')) as never);
    await keptFor(running, FIRST, 60 * 1000);
    const cache = await running.caches.open(OFFLINE_CACHE);
    await cache.put('/offline', new Response('<html lang="en">the page without one</html>'));
    const answer = (await running.dispatch('fetch', press())) as Response;
    expect(await answer.text()).toContain('the page without one');
    expect(running.queue.size).toBe(0);
  });
});

describe('a tick on Today (P1-22, 3.11)', () => {
  const TASK = '44444444-4444-4444-8444-444444444444';
  const tick = (path: string, fields: Record<string, string>): { request: Request } => {
    const request = new Request(new URL(path, ORIGIN), {
      method: 'POST',
      body: new URLSearchParams({ sync_owner: FIRST, sync_label: 'A task', ...fields }),
    });
    Object.defineProperty(request, 'mode', { value: 'navigate' });
    return { request };
  };
  const done = { action: 'task.state', task: TASK, expected: '3', state: 'done' };

  test('without a connection is kept with its person, and leads to "My tasks" at the task', async () => {
    const running = startWorker(() => {
      throw new TypeError('no network');
    });
    const answer = (await running.dispatch('fetch', tick('/home?lang=ro', done))) as Response;

    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe(`${ORIGIN}/team/tasks?lang=ro#task-${TASK}`);
    const [kept, ...others] = [...running.queue.values()];
    expect(others).toEqual([]);
    expect(kept).toMatchObject({ owner: FIRST, path: '/home?lang=ro', state: 'waiting' });
    expect(kept?.fields).toContainEqual(['state', 'done']);
  });

  test('after the session ended asks for a page, as the browser did, and is not kept', async () => {
    const asked: unknown[] = [];
    const running = startWorker((_, init) => {
      asked.push(init?.headers);
      return new Response('<p>The card of the door</p>', { status: 401 });
    });
    const answer = (await running.dispatch('fetch', tick('/home', done))) as Response;

    // The middleware answers such a post with the card, and any other client with one word.
    expect(asked).toEqual([{ accept: 'text/html' }]);
    expect(answer.status).toBe(401);
    expect(await answer.text()).toContain('The card of the door');
    expect(running.queue.size).toBe(0);
  });

  test('waits no longer once Today is opened with a connection: it is sent before the page is read', async () => {
    const running = startWorker((path, init) => {
      if (init?.method === 'POST') return landed();
      return path === SYNC_PATH ? syncPage(FIRST) : new Response('<p>Today</p>');
    });
    await keptFor(running, FIRST, 60 * 1000);
    running.queue.set('t1', { ...waitingOf(FIRST, 't1'), path: '/home' });

    await running.dispatch('fetch', navigation('/home'));

    expect(running.queue.size).toBe(0);
    const order = running.fetched.map(({ path, method }) => `${method} ${path}`);
    expect(order.indexOf('POST /home')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('POST /home')).toBeLessThan(order.lastIndexOf('GET /home'));
  });
});

describe('a tick of what to bring (docs/slices/P1-22.md, 3.12)', () => {
  const ITEM = 'iexamplebr1';
  const tick = (path: string, fields: Record<string, string>): { request: Request } => {
    const request = new Request(new URL(path, ORIGIN), {
      method: 'POST',
      body: new URLSearchParams({ sync_owner: FIRST, sync_label: 'A water bottle', ...fields }),
    });
    Object.defineProperty(request, 'mode', { value: 'navigate' });
    return { request };
  };
  const pressed = { action: 'item', item: ITEM, done: '1' };
  const noNetwork = () => {
    throw new TypeError('no network');
  };
  const whereTo = async (path: string, fields: Record<string, string>) => {
    const running = startWorker(noNetwork);
    const answer = (await running.dispatch('fetch', tick(path, fields))) as Response;
    return { status: answer.status, to: answer.headers.get('location'), running };
  };

  test('without a connection is kept, and answered with the page itself at that item', async () => {
    const { status, to, running } = await whereTo(`/checklists/${LIST}?lang=ro`, pressed);
    expect(status).toBe(303);
    expect(to).toBe(`${ORIGIN}/checklists/${LIST}?lang=ro#item-${ITEM}`);
    expect([...running.queue.values()]).toMatchObject([
      { owner: FIRST, path: `/checklists/${LIST}?lang=ro`, state: 'waiting' },
    ]);
  });

  test('a field that is no item leads to the list of what waits, never to an address made of it', async () => {
    for (const item of ['', '../../admin', `${ITEM}#x`]) {
      const { to } = await whereTo(`/checklists/${LIST}`, { ...pressed, item });
      expect([item, to]).toEqual([item, `${ORIGIN}${SYNC_PATH}#sync-device`]);
    }
  });

  test('taken by the network has the copy of that season read again, where the device holds one', async () => {
    const copy = `/checklists/${LIST}`;
    const running = startWorker((path, init) => {
      if (init?.method === 'POST') return landed();
      return path === SYNC_PATH ? syncPage(FIRST) : new Response('<p>ticked</p>');
    });
    await keptFor(running, FIRST, 60 * 1000);
    const read = () =>
      running.fetched.filter(({ path, method }) => path === copy && method === 'GET');
    await running.dispatch('fetch', tick(copy, pressed));
    expect(read()).toEqual([]);

    const cache = await running.caches.open(WRITING_CACHE);
    await cache.put(copy, new Response('<p>not ticked</p>'));
    await running.dispatch('fetch', tick(copy, pressed));
    expect(read()).toHaveLength(1);
    expect(await (await cache.match(copy))?.text()).toBe('<p>ticked</p>');
  });

  test('waits no longer once My trip is opened with a connection: it is sent before the page is read', async () => {
    const running = startWorker((path, init) => {
      if (init?.method === 'POST') return landed();
      return path === SYNC_PATH ? syncPage(FIRST) : new Response('<p>My trip</p>');
    });
    await keptFor(running, FIRST, 60 * 1000);
    running.queue.set('c1', waitingOf(FIRST, 'c1'));

    await running.dispatch('fetch', navigation('/trip/example-summer'));

    expect(running.queue.size).toBe(0);
    const order = running.fetched.map(({ path, method }) => `${method} ${path}`);
    expect(order.indexOf(`POST /checklists/${LIST}`)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(`POST /checklists/${LIST}`)).toBeLessThan(
      order.lastIndexOf('GET /trip/example-summer'),
    );
  });
});
