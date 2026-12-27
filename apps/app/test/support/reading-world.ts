/**
 * The service worker's own script (src/portal/worker.ts) run in a context of its own, with stand-ins of the Cache Storage,
 * the network and the open pages, for the tests of what a device keeps to read: the materials (docs/slices/P1-22.md,
 * repair 16). Every id and name is invented.
 */
import { runInNewContext } from 'node:vm';

import {
  KEEP_MESSAGE,
  READING_CACHE,
  READING_LIST,
  serviceWorkerScript,
} from '../../src/portal/worker.ts';

export const ORIGIN = 'https://portal.example.org';
/** Where the worker writes down when it read the list. */
export const STAMP = `${READING_LIST}/read-at`;

type Answered = Response | Promise<Response>;

export class FakeCache {
  readonly entries = new Map<string, Response>();
  /** What a put of an address meets on a device without room for it. */
  refuses: (path: string) => boolean = () => false;
  /** What an address is not answered for: the connection went. */
  lacks: (path: string) => boolean = () => false;

  private key(request: string | Request): string {
    return new URL(typeof request === 'string' ? request : request.url, ORIGIN).href;
  }

  match(request: string | Request, options?: { ignoreSearch?: boolean }): Promise<unknown> {
    const key = this.key(request);
    const bare = (address: string): string =>
      options?.ignoreSearch === true ? (address.split('?')[0] ?? '') : address;
    const found = [...this.entries].find(([address]) => bare(address) === bare(key));
    return Promise.resolve(found?.[1].clone());
  }

  put(request: string | Request, answer: Response): Promise<void> {
    const key = this.key(request);
    if (this.refuses(key.slice(ORIGIN.length))) {
      return Promise.reject(new DOMException('no room', 'QuotaExceededError'));
    }
    this.entries.set(key, answer);
    return Promise.resolve();
  }

  delete(request: string | Request): Promise<boolean> {
    return Promise.resolve(this.entries.delete(this.key(request)));
  }

  keys(): Promise<Request[]> {
    return Promise.resolve([...this.entries.keys()].map((address) => new Request(address)));
  }

  add(request: string): Promise<void> {
    if (this.lacks(request)) return Promise.reject(new TypeError('no network'));
    return this.put(request, new Response('a sheet'));
  }

  addAll(): Promise<void> {
    return Promise.resolve();
  }
}

/** A worker running its script: its caches, what it asked the network for and what it told the pages. */
export class World {
  readonly caches = new Map<string, FakeCache>();
  readonly asked: string[] = [];
  readonly told: unknown[] = [];
  readonly toItself: unknown[] = [];
  private readonly handlers = new Map<string, (event: unknown) => void>();

  constructor(network: (path: string) => Answered) {
    const open = (name: string): Promise<FakeCache> => Promise.resolve(this.cache(name));
    runInNewContext(serviceWorkerScript(), {
      self: {
        location: { origin: ORIGIN },
        addEventListener: (type: string, handler: (event: unknown) => void) =>
          this.handlers.set(type, handler),
        registration: {
          active: { postMessage: (message: unknown) => this.toItself.push(message) },
        },
        clients: {
          claim: () => Promise.resolve(),
          matchAll: () =>
            Promise.resolve([{ postMessage: (message: unknown) => this.told.push(message) }]),
        },
      },
      caches: {
        open,
        delete: (name: string) => Promise.resolve(this.caches.delete(name)),
        keys: () => Promise.resolve([...this.caches.keys()]),
        match: (request: string | Request, options?: { cacheName?: string }) =>
          options?.cacheName === undefined
            ? Promise.resolve(undefined)
            : this.caches.get(options.cacheName)?.match(request),
      },
      indexedDB: {
        open: () => {
          throw new Error('no queue');
        },
      },
      fetch: async (input: string | Request) => {
        const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
        this.asked.push(url.pathname + url.search);
        return network(url.pathname + url.search);
      },
      Response,
      Request,
      Headers,
      URL,
      URLSearchParams,
      FormData,
      Intl,
      setTimeout,
    });
  }

  cache(name: string): FakeCache {
    const made = this.caches.get(name) ?? new FakeCache();
    this.caches.set(name, made);
    return made;
  }

  /** The addresses the reading cache holds, without the list, its moment and the sheets. */
  held(): string[] {
    const paths = [...(this.caches.get(READING_CACHE)?.entries.keys() ?? [])];
    return paths
      .map((address) => address.slice(ORIGIN.length))
      .filter((path) => ![READING_LIST, STAMP].includes(path) && !path.startsWith('/_astro/'));
  }

  /** How long ago, by its moment, the list was read; below nothing for a moment that has not come. */
  async age(): Promise<number> {
    const stamp = (await this.cache(READING_CACHE).match(STAMP)) as Response | undefined;
    return Date.now() - Number(await stamp?.text());
  }

  async dispatch(type: string, event: object): Promise<Response | undefined> {
    const waits: unknown[] = [];
    let answered: unknown;
    this.handlers.get(type)?.({
      ...event,
      waitUntil: (promise: unknown) => waits.push(promise),
      respondWith: (promise: unknown) => {
        answered = promise;
      },
    });
    const answer = (await answered) as Response | undefined;
    await Promise.all(waits);
    return answer;
  }

  /** A page, or the worker itself, asks for a reading. */
  ask(now = false): Promise<unknown> {
    return this.dispatch('message', { data: { type: KEEP_MESSAGE, now } });
  }

  async open(path: string): Promise<string> {
    const request = new Request(new URL(path, ORIGIN));
    Object.defineProperty(request, 'mode', { value: 'navigate' });
    return (await (await this.dispatch('fetch', { request }))?.text()) ?? '';
  }
}
