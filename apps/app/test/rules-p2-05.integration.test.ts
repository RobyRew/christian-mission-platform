/**
 * Rules of P2-05 (docs/hardening.md, "P2-05 — resources by level, songs, offline reading") that live in
 * apps/app, written from their sentences. Three parts, each in a block of its own: the upload of a song's
 * audio (`pages/admin/resources/[resource]/audio.ts`, over a migrated and seeded database), `readingContexts`
 * with `rangeOf` and `sliceOf`, and the portal's service worker (`src/portal/worker.ts`) run in a context of
 * its own with stand-ins of a worker's world. Every value is invented.
 */
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import type * as SongModule from '@platform/resources/song';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { MAX_AUDIO_BYTES } from '../../../packages/media/src/kinds.ts';
import { plainPdf } from '../../../packages/media/test/support/images.ts';
import { POST as uploadAudio } from '../src/pages/admin/resources/[resource]/audio.ts';
import { FORM_OVERHEAD_BYTES, leaveRoom } from '../src/upload.ts';
import { actorOf, PERSONAS, PLACES } from '@platform/core/access/harness';
import { readingContexts } from '../src/components/portal-resources/load.ts';
import { rangeOf, sliceOf } from '../src/components/portal-resources/serve.ts';
import { runInNewContext } from 'node:vm';
import {
  serviceWorkerScript,
  QUEUE_DATABASE,
  READING_CACHE,
  READING_LIST,
} from '../src/portal/worker.ts';

const failing = vi.hoisted(() => ({ next: false }));

vi.mock('@platform/resources/song', async (importOriginal) => {
  const actual = await importOriginal<typeof SongModule>();
  return {
    ...actual,
    setAudio: (...args: Parameters<typeof actual.setAudio>) => {
      if (failing.next) {
        failing.next = false;
        return Promise.reject(new Error('the song could not be written'));
      }
      return actual.setAudio(...args);
    },
  };
});

describe('P2-05 the audio upload', () => {
  const LONG_TIMEOUT = 180_000;

  let database: MigratedDatabase;
  let app: pg.Pool;
  let ana: Actor;
  let root: string;
  let counter = 0;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'audio-p2-05-'));
    await mkdir(join(root, 'private'));
    await mkdir(join(root, 'public'));
    process.env['FILES_PRIVATE_DIR'] = join(root, 'private');
    process.env['FILES_PUBLIC_DIR'] = join(root, 'public');
    database = await migratedDatabase({ environment: 'ci' });
    await seed({ adminUrl: database.urls.admin });
    app = createPool(database.urls.app, 4);
    const anaId = SEED_PEOPLE.find((person) => person.accountSub === 'user-ana')?.id;
    if (anaId === undefined) throw new Error('The seed holds no Ana');
    const loaded = await loadActor(app, anaId, { secondFactor: true });
    if (loaded === undefined) throw new Error('Ana of the seed is missing');
    ana = loaded;
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await app.end();
    await database.drop();
    await rm(root, { recursive: true, force: true });
  }, LONG_TIMEOUT);

  async function addResource(kind: 'song' | 'lesson'): Promise<string> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into resource (kind, title, position)
       values ($1, '{"en":"Example resource"}'::jsonb,
               (select coalesce(max(position), 0) + 1 from resource where kind = $1))
       returning id::text as id`,
        [kind],
      );
      const [row] = result.rows;
      if (row === undefined) throw new Error('no resource');
      return row.id;
    });
  }

  /** A few bytes that start with an ID3 tag, each different from the others. */
  function generatedAudio(): Buffer {
    counter += 1;
    return Buffer.concat([
      Buffer.from([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0]),
      Buffer.from(`example ${String(counter)}`, 'latin1'),
      Buffer.alloc(64),
    ]);
  }

  interface Posted {
    type?: string;
    length?: number;
    expected?: number;
  }

  /** The route's POST for the resource `id`, with a form that holds `file`, as the browser posts it. */
  async function post(id: string, file: Buffer | null, posted: Posted = {}): Promise<Response> {
    const form = new FormData();
    form.set('expected', String(posted.expected ?? 1));
    if (file !== null) form.set('file', new Blob([Uint8Array.from(file)]), 'recording.bin');
    const encoded = new Response(form);
    const body = Buffer.from(await encoded.arrayBuffer());
    const headers = new Headers({
      'content-type': posted.type ?? encoded.headers.get('content-type') ?? '',
      'content-length': String(posted.length ?? body.length),
    });
    const url = `https://example.org/admin/resources/${id}/audio`;
    const locals = {
      access: { actor: ana },
      services: () => ({ pool: app }),
      requestId: 'example-request',
    };
    const request = new Request(url, { method: 'POST', headers, body });
    try {
      return await uploadAudio({
        params: { resource: id },
        url: new URL(url),
        request,
        cookies: { get: () => undefined },
        locals,
      } as unknown as Parameters<typeof uploadAudio>[0]);
    } finally {
      // As the middleware does once the route has answered (src/middleware.ts).
      leaveRoom(request);
    }
  }

  function where(answer: Response): string {
    const location = answer.headers.get('location');
    return location === null ? '' : new URL(location, 'https://example.org').search;
  }

  async function filesIn(directory: string): Promise<string[]> {
    try {
      return (await readdir(join(root, directory), { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name);
    } catch {
      return [];
    }
  }

  async function audioAssets(): Promise<number> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ n: string }>(
        `select count(*)::text as n from media_asset where kind = 'audio'`,
      );
      return Number(result.rows[0]?.n);
    });
  }

  async function audioOf(id: string): Promise<string | null> {
    return withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ audio_asset_id: string | null }>(
        `select audio_asset_id::text from song where resource_id = $1`,
        [id],
      );
      return result.rows[0]?.audio_asset_id ?? null;
    });
  }

  describe('P2-05: the audio upload takes an audio file for a song', () => {
    test('an MP3 for a song is stored as audio and set as the song’s recording', async () => {
      const id = await addResource('song');
      const before = await audioAssets();
      const answer = await post(id, generatedAudio());
      expect(answer.status).toBe(303);
      expect(where(answer)).toContain('done=audio');
      expect(await audioAssets()).toBe(before + 1);
      expect(await audioOf(id)).not.toBeNull();
    });

    test('a recording of the largest size is taken, though it is larger than the room for large bodies', async () => {
      // docs/hardening.md, review H7, files.
      const id = await addResource('song');
      const start = generatedAudio();
      const largest = Buffer.concat([start, Buffer.alloc(MAX_AUDIO_BYTES - start.length)]);
      const answer = await post(id, largest);
      expect(answer.status).toBe(303);
      expect(where(answer)).toContain('done=audio');
      expect(await audioOf(id)).not.toBeNull();
    });

    test('a PDF, under the name of a recording, is refused as audio_type and nothing is stored', async () => {
      const id = await addResource('song');
      const assets = await withClient(database.urls.admin, async (client) =>
        Number(
          (await client.query<{ n: string }>(`select count(*)::text as n from media_asset`)).rows[0]
            ?.n,
        ),
      );
      const files = (await filesIn('private')).length;
      const answer = await post(id, plainPdf());
      expect(answer.status).toBe(303);
      expect(where(answer)).toContain('error=audio.audio_type');
      expect(
        await withClient(database.urls.admin, async (client) =>
          Number(
            (await client.query<{ n: string }>(`select count(*)::text as n from media_asset`))
              .rows[0]?.n,
          ),
        ),
      ).toBe(assets);
      expect((await filesIn('private')).length).toBe(files);
      expect(await audioOf(id)).toBeNull();
    });

    test('a resource that is no song is refused as audio_type and the file is not stored', async () => {
      const id = await addResource('lesson');
      const files = (await filesIn('private')).length;
      const before = await audioAssets();
      const answer = await post(id, generatedAudio());
      expect(where(answer)).toContain('error=audio.audio_type');
      expect(await audioAssets()).toBe(before);
      expect((await filesIn('private')).length).toBe(files);
    });
  });

  describe('P2-05: the audio upload deletes the stored asset when setAudio fails', () => {
    test('the file and its row are gone, and the failure is answered as audio_failed', async () => {
      const id = await addResource('song');
      const files = (await filesIn('private')).length;
      const before = await audioAssets();
      failing.next = true;
      const answer = await post(id, generatedAudio());
      expect(where(answer)).toContain('error=audio.audio_failed');
      expect(await audioAssets()).toBe(before);
      expect((await filesIn('private')).length).toBe(files);
      expect(await audioOf(id)).toBeNull();
    });
  });

  describe('P2-05: the audio upload is capped, typed and limited before the file is read', () => {
    test('a Content-Length above the cap of an audio file and its form is 413', async () => {
      const id = await addResource('song');
      const answer = await post(id, generatedAudio(), {
        length: MAX_AUDIO_BYTES + FORM_OVERHEAD_BYTES + 1,
      });
      expect(answer.status).toBe(413);
    });

    test('a body of another media type is 415', async () => {
      const id = await addResource('song');
      const answer = await post(id, generatedAudio(), { type: 'application/json' });
      expect(answer.status).toBe(415);
    });

    test('after the limit of uploads of a person, the next is 429 with Retry-After and stores nothing; the cap and the type still answer first', async () => {
      const id = await addResource('song');
      const statuses: number[] = [];
      let limited: Response | undefined;
      for (let sent = 0; sent < 40 && limited === undefined; sent += 1) {
        const answer = await post(id, null, { expected: 1 });
        statuses.push(answer.status);
        if (answer.status === 429) limited = answer;
      }
      // The control: every upload before the limit was answered by the route (a redirect), not refused.
      expect(statuses.slice(0, -1).every((status) => status === 303)).toBe(true);
      expect(statuses.length).toBeGreaterThan(1);
      expect(limited?.status).toBe(429);
      expect(limited?.headers.get('retry-after')).not.toBeNull();
      const before = await audioAssets();
      const stillLimited = await post(id, generatedAudio());
      expect(stillLimited.status).toBe(429);
      expect(await audioAssets()).toBe(before);
      const tooBig = await post(id, generatedAudio(), {
        length: MAX_AUDIO_BYTES + FORM_OVERHEAD_BYTES + 1,
      });
      expect(tooBig.status).toBe(413);
      const wrongType = await post(id, generatedAudio(), { type: 'application/json' });
      expect(wrongType.status).toBe(415);
    });
  });
});

describe('P2-05 reading contexts and ranges', () => {
  function actorNamed(name: string): Actor {
    const persona = PERSONAS.find((each) => each.name === name);
    const actor = persona === undefined ? undefined : actorOf(persona);
    if (actor === undefined) throw new Error(`No persona ${name}`);
    return actor;
  }

  function purposes(actor: Actor): (string | undefined)[] {
    return readingContexts(actor).map((context) =>
      'actor' in context ? context.actor.purpose : undefined,
    );
  }

  describe('P2-05: readingContexts', () => {
    test('an account with no role holds neither permission and gets no context', () => {
      expect(readingContexts(actorNamed('account without a role'))).toEqual([]);
    });

    test('a missionary gets the one context of portal.read, over the season held', () => {
      const contexts = readingContexts(actorNamed('missionary of season A'));
      expect(contexts).toHaveLength(1);
      const [only] = contexts;
      expect(only && 'actor' in only ? only.actor.purpose : undefined).toBe('portal.read');
      expect(only && 'actor' in only ? only.actor.seasons : []).toEqual([PLACES.seasonA]);
    });

    test('a team leader gets a context for teams.read, over the team held, beside the one of portal.read', () => {
      const leader = actorNamed('team leader of team A');
      expect(purposes(leader)).toContain('teams.read');
      expect(purposes(leader)).toContain('portal.read');
      const leaders = readingContexts(leader).find(
        (context) => 'actor' in context && context.actor.purpose === 'teams.read',
      );
      expect(leaders && 'actor' in leaders ? leaders.actor.teams : []).toEqual([PLACES.teamA]);
    });

    test('a context that opens nothing is never given', () => {
      for (const persona of PERSONAS) {
        const actor = actorOf(persona);
        if (actor === undefined) continue;
        for (const context of readingContexts(actor)) {
          if (!('actor' in context)) throw new Error('a system context');
          const held =
            context.actor.permissions.length +
            context.actor.seasons.length +
            context.actor.teams.length;
          expect(held, persona.name).toBeGreaterThan(0);
        }
      }
    });
  });

  describe('P2-05: rangeOf', () => {
    test('gives no range for no header, an unread unit or several ranges', () => {
      expect(rangeOf(null, 100)).toBeUndefined();
      expect(rangeOf('items=0-9', 100)).toBeUndefined();
      expect(rangeOf('bytes=0-9,20-29', 100)).toBeUndefined();
      expect(rangeOf('bytes=-', 100)).toBeUndefined();
    });

    test('reads a range with both ends and clamps its end to the file', () => {
      expect(rangeOf('bytes=10-19', 100)).toEqual({ start: 10, end: 19 });
      expect(rangeOf('bytes=90-500', 100)).toEqual({ start: 90, end: 99 });
    });

    test('reads an open-ended range to the last byte', () => {
      expect(rangeOf('bytes=40-', 100)).toEqual({ start: 40, end: 99 });
    });

    test('reads a suffix range as the last n bytes, the whole file when n is larger', () => {
      expect(rangeOf('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
      expect(rangeOf('bytes=-500', 100)).toEqual({ start: 0, end: 99 });
    });

    test('is unsatisfiable for a start at or past the end and for an empty suffix', () => {
      expect(rangeOf('bytes=100-', 100)).toBe('unsatisfiable');
      expect(rangeOf('bytes=150-160', 100)).toBe('unsatisfiable');
      expect(rangeOf('bytes=-0', 100)).toBe('unsatisfiable');
      expect(rangeOf('bytes=99-', 100)).toEqual({ start: 99, end: 99 });
    });
  });

  function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
    let next = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks[next];
        next += 1;
        if (chunk === undefined) controller.close();
        else controller.enqueue(chunk);
      },
    });
  }

  async function textOf(stream: ReadableStream<Uint8Array>): Promise<string> {
    const reader = stream.getReader();
    const parts: number[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(...value);
    }
    return String.fromCharCode(...parts);
  }

  /** The bytes 0 to 25 as the letters a to z, cut in chunks of the given sizes. */
  function letters(sizes: number[]): ReadableStream<Uint8Array> {
    const all = Uint8Array.from('abcdefghijklmnopqrstuvwxyz', (character) =>
      character.charCodeAt(0),
    );
    const chunks: Uint8Array[] = [];
    let at = 0;
    for (const size of sizes) {
      chunks.push(all.subarray(at, at + size));
      at += size;
    }
    return streamOf(chunks);
  }

  describe('P2-05: sliceOf', () => {
    test.each([
      [[26], { start: 3, end: 7 }, 'defgh'],
      [[5, 5, 5, 5, 5, 1], { start: 3, end: 12 }, 'defghijklm'],
      [[1, 1, 1, 23], { start: 0, end: 0 }, 'a'],
      [[10, 16], { start: 25, end: 25 }, 'z'],
      [[13, 13], { start: 12, end: 13 }, 'mn'],
      [[26], { start: 20, end: 99 }, 'uvwxyz'],
    ] as const)(
      'chunks %j, range %j gives exactly the asked bytes',
      async (sizes, range, expected) => {
        expect(await textOf(sliceOf(letters([...sizes]), range))).toBe(expected);
      },
    );
  });
});

describe('P2-05 the service worker', () => {
  const ORIGIN = 'https://portal.example.org';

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
      const cache =
        options?.cacheName === undefined ? undefined : this.named.get(options.cacheName);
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

  const HOUR = 60 * 60 * 1000;
  const RESOURCE = '44444444-4444-4444-8444-444444444444';
  const OTHER = '55555555-5555-4555-8555-555555555555';

  /** The list of what a device keeps, naming `paths`. */
  function listNaming(paths: string[]): Response {
    const items = paths.map((path) => `<li data-keep="${path}"></li>`).join('');
    return new Response(`<html><ul>${items}</ul></html>`, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  }

  /** The reading cache with a list and a recording kept, the list read `ageMs` ago. */
  async function readingKept(running: Running, ageMs: number): Promise<FakeCache> {
    const cache = await running.caches.open(READING_CACHE);
    await cache.put(READING_LIST, new Response('<p>The list</p>'));
    await cache.put(`${READING_LIST}/read-at`, new Response(String(Date.now() - ageMs)));
    await cache.put(`/portal/resources/${RESOURCE}/audio?v=1`, new Response('0123456789'));
    return cache;
  }

  describe('P2-05: the worker fetches only what the pattern of kept files matches', () => {
    test('the files, the copy and the recording a list names are kept, and every other address it names is not', async () => {
      const wanted = [
        `/portal/resources/${RESOURCE}/offline?v=3`,
        `/portal/resources/${RESOURCE}/audio?v=3`,
        `/portal/resources/${RESOURCE}/files/ro?v=3`,
      ];
      const refused = [
        '/admin/people?v=1',
        `/portal/resources/${RESOURCE}/files/fr?v=1`,
        `/portal/resources/${RESOURCE}/offline`,
        `/portal/resources/${RESOURCE}/offline?v=1&next=/admin`,
        `/portal/resources/${RESOURCE}/other?v=1`,
        `/portal/resources/not-an-id/offline?v=1`,
        `https://elsewhere.example.org/portal/resources/${OTHER}/offline?v=1`,
      ];
      const running = startWorker((path) => {
        if (path === READING_LIST) return listNaming([...refused, ...wanted]);
        if (path === '/portal/sync') return new Response(null, { status: 404 });
        return new Response('kept bytes', { status: 200 });
      });
      await running.dispatch('fetch', navigation('/home'));
      const cache = running.caches.named.get(READING_CACHE);
      const keys = [...(cache?.entries.keys() ?? [])].map((key) => {
        const url = new URL(key);
        return url.pathname + url.search;
      });
      for (const path of wanted) expect(keys).toContain(path);
      for (const path of refused) expect(keys).not.toContain(path);
      const asked = running.fetched.map((call) => call.path);
      expect(asked).not.toContain('/admin/people');
      expect(asked).not.toContain(`/portal/resources/${OTHER}/offline`);
      expect(asked).not.toContain(`/portal/resources/${RESOURCE}/other`);
    });
  });

  describe('P2-05: the worker clears what it keeps for reading when the list is refused', () => {
    test.each([401, 403, 404])('a %i from the list clears the reading cache', async (status) => {
      const running = startWorker((path) => {
        if (path === READING_LIST) return new Response(null, { status });
        return new Response(null, { status: 404 });
      });
      await readingKept(running, HOUR);
      await running.dispatch('fetch', navigation('/home'));
      expect(running.caches.named.has(READING_CACHE)).toBe(false);
    });

    test('a list that answers 500 leaves what is kept as it is (the control)', async () => {
      const running = startWorker((path) => {
        if (path === READING_LIST) return new Response(null, { status: 500 });
        return new Response(null, { status: 404 });
      });
      const cache = await readingKept(running, HOUR);
      await running.dispatch('fetch', navigation('/home'));
      expect(running.caches.named.get(READING_CACHE)).toBe(cache);
      expect(cache.entries.size).toBe(3);
    });
  });

  describe('P2-05: the worker serves a kept recording by range', () => {
    async function ask(range: string | null): Promise<Response> {
      const running = startWorker(() => new Response(null, { status: 500 }));
      await readingKept(running, 0);
      const request = new Request(new URL(`/portal/resources/${RESOURCE}/audio?v=1`, ORIGIN), {
        headers: range === null ? {} : { range },
      });
      const answer = await running.dispatch('fetch', { request });
      if (!(answer instanceof Response)) throw new Error('no answer');
      return answer;
    }

    test('a range gives 206 with exactly the asked bytes and their place in the file', async () => {
      const answer = await ask('bytes=2-5');
      expect(answer.status).toBe(206);
      expect(await answer.text()).toBe('2345');
      expect(answer.headers.get('Content-Range')).toBe('bytes 2-5/10');
    });

    test('an open-ended range and a suffix range give the rest and the last bytes', async () => {
      expect(await (await ask('bytes=7-')).text()).toBe('789');
      expect(await (await ask('bytes=-3')).text()).toBe('789');
    });

    test('a range that starts past the end is 416', async () => {
      const answer = await ask('bytes=40-50');
      expect(answer.status).toBe(416);
    });

    test('without a range the kept file is given whole (the control)', async () => {
      const answer = await ask(null);
      expect(answer.status).toBe(200);
      expect(await answer.text()).toBe('0123456789');
    });
  });
});
