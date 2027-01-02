/**
 * The rules of P3-06 (docs/hardening.md, "The rules their builders named", "P3-06 — offline writing") that
 * live in the code of `app`: the reading of a write's fields and the answer to its outcome
 * (components/sync/post.ts), the words of a remembered reason (words.ts), the writes that run once per key
 * (actions.ts) and the teams a device keeps (load.ts) over a seeded database, and the service worker's script
 * (portal/worker.ts) run in a context of its own with stand-ins of what a browser gives a worker. The seed
 * gives Nadia, leader of the north team, who has tasks and enters its expenses. Every other row is invented.
 */
import { runInNewContext } from 'node:vm';

import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { FinanceError } from '@platform/season/finance/errors';
import { TaskError } from '@platform/season/tasks/errors';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { REFUSAL_WORDS } from '../src/components/checklists/words.ts';
import { loadPortalTeams } from '../src/components/finance/load.ts';
import { withSessionFactor } from '../src/components/portal/load.ts';
import { loadSyncPage, loadToFix } from '../src/components/sync/load.ts';
import { SYNC_PATH } from '../src/components/sync/paths.ts';
import { settle, syncFieldsOf } from '../src/components/sync/post.ts';
import { reasonKey } from '../src/components/sync/words.ts';
import { ownTaskWrite, teamExpenseWrite } from '../src/components/sync/actions.ts';
import { QUEUE_DATABASE, serviceWorkerScript, WRITING_CACHE } from '../src/portal/worker.ts';
import { FormRefusal } from '../src/staff.ts';

const LONG_TIMEOUT = 180_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const TEAM_NORTH = '5eed0203-0021-4000-8000-000000000001';
const PRINT = '5eed0305-0001-4000-8000-000000000001';
const GAMES = '5eed0305-0001-4000-8000-000000000003';
const KEY = (last: string): string => `dddddddd-dddd-4ddd-8ddd-${last.padStart(12, '0')}`;

let database: MigratedDatabase;
let app: pg.Pool;

async function adminRows<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  // Nadia's Team Leader role of the seed waits for her second factor; it is made active for these tests.
  await withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    await client.query('alter table role_assignment disable trigger user');
    await client.query(
      "update role_assignment set active = true where person_id = $1 and role = 'team_leader'",
      [NADIA],
    );
    await client.query('alter table role_assignment enable trigger user');
    await client.query('commit');
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// post.ts and words.ts
// ---------------------------------------------------------------------------------------------------------

function requestOf(replay: boolean): Request {
  return new Request('https://app.example.org/portal/tasks', {
    method: 'POST',
    headers: replay ? { 'sync-replay': '1' } : {},
  });
}

describe('syncFieldsOf turns a SyncError into FormRefusal(400); the replay header sets queued', () => {
  test('a key that is not a UUID, or a form drawn for another person, is a form refused with 400', () => {
    const bad = new URLSearchParams({ sync_key: 'not-a-key' });
    expect(() => syncFieldsOf(bad, requestOf(false), NADIA)).toThrow(FormRefusal);
    try {
      syncFieldsOf(bad, requestOf(false), NADIA);
    } catch (error) {
      expect(error).toMatchObject({ status: 400 });
    }
    const other = new URLSearchParams({ sync_key: KEY('1'), sync_owner: KEY('2') });
    expect(() => syncFieldsOf(other, requestOf(false), NADIA)).toThrow(FormRefusal);
    const own = new URLSearchParams({ sync_key: KEY('1'), sync_owner: NADIA });
    expect(syncFieldsOf(own, requestOf(false), NADIA)?.key).toBe(KEY('1'));
  });

  test('the replay header marks the write as queued, and a post without it is not', () => {
    const form = new URLSearchParams({ sync_key: KEY('3') });
    expect(syncFieldsOf(form, requestOf(true), NADIA)?.queued).toBe(true);
    expect(syncFieldsOf(form, requestOf(false), NADIA)?.queued).toBe(false);
    expect(syncFieldsOf(new URLSearchParams(), requestOf(true), NADIA)).toBeNull();
  });
});

describe('settle sets sync-recorded: refused and throws the domain error; seen returns undefined', () => {
  test('a done write gives its value and marks nothing', () => {
    const response = { headers: new Headers() };
    expect(settle({ state: 'done', value: 7 }, response)).toBe(7);
    expect(response.headers.has('sync-recorded')).toBe(false);
  });

  test('a remembered key marks seen and gives nothing', () => {
    const response = { headers: new Headers() };
    const answer = settle({ state: 'seen', outcome: { outcome: 'done', link: null } }, response);
    expect(answer).toBeUndefined();
    expect(response.headers.get('sync-recorded')).toBe('seen');
  });

  test('a refusal marks refused and throws the error the rules gave', () => {
    const response = { headers: new Headers() };
    const error = new TaskError('stale');
    expect(() => settle({ state: 'refused', error, reason: 'tasks.stale' }, response)).toThrow(
      error,
    );
    expect(response.headers.get('sync-recorded')).toBe('refused');
  });
});

describe('reasonKey maps a remembered reason to the sentence of its page', () => {
  test('finance and tasks reasons are the pages’ own refusal sentences', () => {
    expect(reasonKey('finance.archived')).toBe('finance.refused.archived');
    expect(reasonKey('tasks.archived')).toBe('tasks.refused.archived');
  });

  test('a checklist reason is its page’s sentence, except not_on_list, which has its own', () => {
    expect(reasonKey('checklists.archived')).toBe(REFUSAL_WORDS.archived);
    expect(reasonKey('checklists.not_on_list')).toBe('sync.refused.notOnList');
    expect(REFUSAL_WORDS.not_on_list).not.toBe('sync.refused.notOnList');
  });

  test('what somebody changed meanwhile has one sentence, whatever it is of', () => {
    for (const reason of ['finance.stale', 'tasks.stale', 'checklists.stale']) {
      expect(reasonKey(reason)).toBe('sync.refused.stale');
    }
  });

  test('an unknown subject, code, or a reason without a code is the plain sentence', () => {
    expect(reasonKey('people.stale')).toBe('sync.refused.other');
    expect(reasonKey('tasks.no_such_code')).toBe('sync.refused.other');
    expect(reasonKey('finance.no_such_code')).toBe('sync.refused.other');
    expect(reasonKey('checklists.no_such_code')).toBe('sync.refused.other');
    expect(reasonKey('stale')).toBe('sync.refused.other');
  });
});

// ---------------------------------------------------------------------------------------------------------
// actions.ts and load.ts over the database
// ---------------------------------------------------------------------------------------------------------

function postOf(): { request: Request; response: { headers: Headers } } {
  return { request: requestOf(true), response: { headers: new Headers() } };
}

describe('ownTaskWrite with only=<id> refuses a post about another task as tasks.not_found', () => {
  const move = (task: string, key: string): URLSearchParams =>
    new URLSearchParams({
      action: 'task.state',
      task,
      expected: '1',
      state: 'done',
      sync_key: key,
    });

  test('a post about another task is refused, remembered, and changes nothing', async () => {
    const post = postOf();
    await expect(
      ownTaskWrite(app, NADIA, move(PRINT, KEY('10')), post, GAMES),
    ).rejects.toMatchObject({
      code: 'not_found',
    });
    expect(post.response.headers.get('sync-recorded')).toBe('refused');
    expect(
      await adminValue<string>('select reason as value from sync_write where key = $1', [
        KEY('10'),
      ]),
    ).toBe('tasks.not_found');
    expect(await adminValue<string>('select state as value from task where id = $1', [PRINT])).toBe(
      'doing',
    );
  });

  test('the post about the task named goes through', async () => {
    const post = postOf();
    const done = await ownTaskWrite(app, NADIA, move(PRINT, KEY('11')), post, PRINT);
    expect(done).toEqual({ done: 'task.state', task: PRINT });
    expect(await adminValue<string>('select state as value from task where id = $1', [PRINT])).toBe(
      'done',
    );
  });
});

describe('teamExpenseWrite joins the photo in the same transaction as the expense', () => {
  const expense = (key: string, merchant: string): URLSearchParams =>
    new URLSearchParams({
      action: 'expense.draft',
      amount: '20',
      currency: 'MDL',
      spentOn: '2026-07-01',
      category: 'ca7e0000-0000-4000-8000-000000000001',
      merchant,
      document: 'invoice',
      paidFrom: 'own',
      note: '',
      sync_key: key,
    });

  test('a photograph that cannot be joined leaves no expense behind, and the refusal is remembered', async () => {
    const actor = await loadActor(app, NADIA, { secondFactor: true });
    if (actor === undefined) throw new Error('The seed holds no Nadia');
    const post = postOf();
    await expect(
      teamExpenseWrite(
        app,
        actor,
        TEAM_NORTH,
        expense(KEY('20'), 'Example Shop Refused'),
        post,
        '5eed0000-0000-4000-8000-0000000000ff',
      ),
    ).rejects.toSatisfy(
      (error: unknown) => error instanceof FinanceError && error.code !== 'locked',
    );
    expect(
      await adminValue<number>(
        "select count(*)::integer as value from expense_revision where merchant = 'Example Shop Refused'",
      ),
    ).toBe(0);
    expect(
      await adminValue<string>('select outcome as value from sync_write where key = $1', [
        KEY('20'),
      ]),
    ).toBe('refused');
  });

  test('a photograph of the person is joined to the expense it is written with', async () => {
    const actor = await loadActor(app, NADIA, { secondFactor: true });
    if (actor === undefined) throw new Error('The seed holds no Nadia');
    const asset = await adminValue<string>(
      `insert into media_asset (kind, content_type, hash, byte_size, state, uploaded_by)
       values ('pdf', 'application/pdf', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 10, 'ready', $1)
       returning id::text as value`,
      [NADIA],
    );
    const post = postOf();
    const made = await teamExpenseWrite(
      app,
      actor,
      TEAM_NORTH,
      expense(KEY('21'), 'Example Shop Joined'),
      post,
      asset,
    );
    expect(made?.done).toBe('expense.draft');
    expect(
      await adminValue<string>(
        'select expense_id::text as value from receipt_file where asset_id = $1',
        [asset],
      ),
    ).toBe(made?.id);
  });
});

describe('loadPortalTeams gives a leader their teams, with what the money asks of them and not of the team', () => {
  /** Rewrites rows as the superuser, past the triggers that hold the rules of a post. */
  async function rewrite(table: 'cash_advance' | 'expense', text: string, values: unknown[]) {
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      await client.query(`alter table ${table} disable trigger user`);
      await client.query(text, values);
      await client.query(`alter table ${table} enable trigger user`);
      await client.query('commit');
    });
  }
  async function asked(): Promise<object[]> {
    const actor = await loadActor(app, NADIA, { secondFactor: true });
    if (actor === undefined) throw new Error('The seed holds no Nadia');
    return (await loadPortalTeams(app, actor)).map(({ team, asks }) => ({ team: team.id, asks }));
  }

  test('an advance and a queried expense count for their own leader and author alone', async () => {
    const other = await adminValue<string>(
      `insert into person (given_name, family_name, source) values ('Ines', 'Example', 'staff')
       returning id::text as value`,
    );
    await rewrite('cash_advance', 'delete from cash_advance where team_id = $1', [TEAM_NORTH]);
    await rewrite(
      'cash_advance',
      `insert into cash_advance (season_id, team_id, leader_id, amount_minor, currency, handed_on, handed_by)
       values ($1, $2, $3, 1000, 'MDL', '2026-07-01', $4)`,
      [SUMMER_CAMPS, TEAM_NORTH, NADIA, other],
    );
    // The seed's queried expense of the team is Nadia's.
    expect(await asked()).toEqual([{ team: TEAM_NORTH, asks: { confirm: 1, answer: 1 } }]);

    await rewrite('cash_advance', 'update cash_advance set leader_id = $1 where team_id = $2', [
      other,
      TEAM_NORTH,
    ]);
    expect(await asked()).toEqual([{ team: TEAM_NORTH, asks: { confirm: 0, answer: 1 } }]);

    await rewrite(
      'expense',
      "update expense set author_id = $1 where team_id = $2 and state = 'queried'",
      [other, TEAM_NORTH],
    );
    // Nothing is asked of her any more, and the team is still hers: /portal/money draws it.
    expect(await asked()).toEqual([{ team: TEAM_NORTH, asks: { confirm: 0, answer: 0 } }]);
  });
});

describe('the home page is given the refused writes /portal/sync lists to put right, and no other', () => {
  const refuse = (key: string, kind: string, label: string, reason: string, age: string) =>
    adminRows(
      `insert into sync_write (person_id, key, kind, label, made_at, sent_at, queued, outcome, reason)
       values ($1, $2, $3, $4, now() - $6::interval, now() - $6::interval, true, 'refused', $5)`,
      [NADIA, KEY(key), kind, label, reason, age],
    );

  /** The writes of this test among those listed: the tests above leave a refused expense of hers. */
  const ofThese = (writes: readonly { key: string }[]): string[] =>
    writes
      .map(({ key }) => key)
      .filter((key) => [KEY('901'), KEY('902'), KEY('903')].includes(key));

  test('not a refusal nobody can put right, nor one a week old', async () => {
    await refuse('901', 'checklist', 'Checklist · Gone', 'checklists.not_on_list', '1 day');
    await refuse('902', 'task', 'Task · Example', 'tasks.stale', '8 days');
    // Both are refusals the history tells; neither asks anything of the person.
    expect(ofThese((await loadSyncPage(app, NADIA)).history)).toEqual([KEY('901'), KEY('902')]);
    expect(ofThese((await loadToFix(app, NADIA)).map(({ write }) => write))).toEqual([]);
  });

  test('a write to put right with the page to do it on, the same as on /portal/sync', async () => {
    const title = await adminValue<string>('select title as value from task where id = $1', [
      GAMES,
    ]);
    await refuse('903', 'task', `Task · ${title}`, 'tasks.stale', '1 hour');
    const toFix = await loadToFix(app, NADIA);
    expect(ofThese(toFix.map(({ write }) => write))).toEqual([KEY('903')]);
    expect(toFix.find(({ write }) => write.key === KEY('903'))?.path).toContain(GAMES);
    expect((await loadSyncPage(app, NADIA)).toFix).toEqual(toFix);
  });
});

describe('keptTeams lists only teams of the actor’s own team-scope roles, in seasons that are not archived', () => {
  test('the leader’s own team is listed, and no other', async () => {
    const page = await withSessionFactor(
      () => Promise.resolve(true),
      () => loadSyncPage(app, NADIA),
    );
    expect(page.teams.map((team) => team.id)).toEqual([TEAM_NORTH]);
  });

  test('once the season is archived the team is no longer listed', async () => {
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      await client.query('alter table season disable trigger user');
      await client.query("update season set state = 'archived', featured = false where id = $1", [
        SUMMER_CAMPS,
      ]);
      await client.query('alter table season enable trigger user');
      await client.query('commit');
    });
    const page = await withSessionFactor(
      () => Promise.resolve(true),
      () => loadSyncPage(app, NADIA),
    );
    expect(page.teams).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The service worker's script
// ---------------------------------------------------------------------------------------------------------

const ORIGIN = 'https://portal.example.org';
const ME = '11111111-1111-4111-8111-111111111111';
const LIST = '33333333-3333-4333-8333-333333333333';
const TEAM = '44444444-4444-4444-8444-444444444444';
const TASK = '55555555-5555-4555-8555-555555555555';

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
}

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

/** What the network does with a request: an answer, or `down` for a connection that fails. */
type Network = (path: string, init: RequestInit | undefined) => Response | 'down';

interface Running {
  caches: FakeCaches;
  queue: Map<string, Entry>;
  fetched: { path: string; method: string }[];
  dispatch(type: string, event: Record<string, unknown>): Promise<unknown>;
}

function startWorker(network: Network): Running {
  const handlers = new Map<string, (event: unknown) => void>();
  const caches = new FakeCaches();
  const queue = new Map<string, Entry>();
  const fetched: { path: string; method: string }[] = [];
  const self = {
    location: { origin: ORIGIN, host: new URL(ORIGIN).host },
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      handlers.set(type, handler),
    registration: {},
    clients: { matchAll: () => Promise.resolve([]), openWindow: () => Promise.resolve() },
    crypto: globalThis.crypto,
  };
  const fetch = (input: string | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
    const method = init?.method ?? (typeof input === 'string' ? 'GET' : input.method);
    fetched.push({ path: url.pathname, method });
    const answer = network(url.pathname, init);
    return answer === 'down'
      ? Promise.reject(new TypeError('Failed to fetch'))
      : Promise.resolve(answer);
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
      await new Promise((done) => setTimeout(done, 20));
      return answer;
    },
  };
}

function navigation(path: string, method = 'GET', body?: URLSearchParams): { request: Request } {
  const request = new Request(
    new URL(path, ORIGIN),
    body === undefined ? { method } : { method, body },
  );
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  return { request };
}

function syncPage(person: string): Response {
  return new Response(
    `<html lang="en"><main data-owner="${person}"><ul data-sync-device></ul>` +
      '<template data-sync-row="waiting"><li>@@label@@</li></template>' +
      '<template data-sync-row="held"><li>held @@label@@</li></template>' +
      '<template data-sync-reason="form">form</template></main></html>',
    { status: 200, headers: { 'content-type': 'text/html' } },
  );
}

function waitingOf(id: string, extra: Partial<Entry> = {}): Entry {
  return {
    id,
    owner: ME,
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
    ...extra,
  };
}

/** The writing cache as the list of ME left it a minute ago. */
async function keptWriting(running: Running): Promise<FakeCache> {
  const cache = await running.caches.open(WRITING_CACHE);
  await cache.put(SYNC_PATH, syncPage(ME));
  await cache.put(`${SYNC_PATH}/owner`, new Response(ME));
  await cache.put(`${SYNC_PATH}/read-at`, new Response(String(Date.now() - 60_000)));
  return cache;
}

function replayAnswer(path: string, answer: Response): Network {
  return (requested, init) => {
    if (requested === SYNC_PATH) return syncPage(ME);
    if (init?.method === 'POST' && requested === path) return answer;
    return new Response('<p>page</p>', { status: 200 });
  };
}

describe('the worker carries only the posts of WRITES paths', () => {
  const post = new URLSearchParams({ action: 'task.state' });

  test('a post to the tasks of the portal, the network being down, is kept and led to /portal/sync', async () => {
    const running = startWorker(() => 'down');
    const answer = (await running.dispatch(
      'fetch',
      navigation('/portal/tasks', 'POST', post),
    )) as Response;
    expect(answer.status).toBe(303);
    expect(new URL(answer.headers.get('location') ?? '').pathname).toBe(SYNC_PATH);
    expect(running.queue.size).toBe(1);
    const [entry] = [...running.queue.values()];
    expect(entry?.path).toBe('/portal/tasks');
    expect(entry?.fields.map(([name]) => name)).toContain('sync_key');
  });

  test('a change of a task leads back to the page it was made on, at that task', async () => {
    const change = new URLSearchParams({ action: 'task.state', task: TASK });
    for (const [path, page] of [
      ['/portal/tasks/offline', '/team/tasks'],
      ['/portal/tasks', '/team/tasks'],
      [`/portal/team/tasks/${TASK}`, `/team/tasks/${TASK}`],
    ] as const) {
      const running = startWorker(() => 'down');
      const answer = (await running.dispatch(
        'fetch',
        navigation(path, 'POST', change),
      )) as Response;
      const led = new URL(answer.headers.get('location') ?? '');
      expect(led.pathname + led.hash).toBe(`${page}#task-${TASK}`);
      expect(running.queue.size).toBe(1);
      // Taken back: the write is gone, and the person is at the task again.
      const [id = ''] = [...running.queue.keys()];
      const back = new URLSearchParams({
        action: 'sync.forget',
        entry: id,
        back: `task-${TASK}`,
      });
      const after = (await running.dispatch(
        'fetch',
        navigation(SYNC_PATH, 'POST', back),
      )) as Response;
      const home = new URL(after.headers.get('location') ?? '');
      expect(home.pathname + home.hash).toBe(`/team/tasks#task-${TASK}`);
      expect(running.queue.size).toBe(0);
    }
  });

  test('a post to another page of the portal is not kept', async () => {
    const running = startWorker(() => 'down');
    await running.dispatch('fetch', navigation('/portal/team', 'POST', post));
    expect(running.queue.size).toBe(0);
  });
});

describe('the worker lets go of an answer that led on or is marked recorded, and holds or keeps the rest', () => {
  const run = async (answer: Response): Promise<Running> => {
    const path = `/checklists/${LIST}`;
    const running = startWorker(replayAnswer(path, answer));
    await keptWriting(running);
    running.queue.set('w1', waitingOf('w1'));
    await running.dispatch('fetch', navigation('/home'));
    return running;
  };

  test('an answer marked refused or seen is let go', async () => {
    for (const mark of ['refused', 'seen']) {
      const running = await run(
        new Response('<p>refused</p>', { status: 422, headers: { 'sync-recorded': mark } }),
      );
      expect(running.queue.has('w1'), mark).toBe(false);
    }
  });

  test('an answer that led on to a page of the portal is let go', async () => {
    const answer = new Response('<p>done</p>', { status: 200 });
    Object.defineProperty(answer, 'redirected', { value: true });
    Object.defineProperty(answer, 'url', { value: `${ORIGIN}/checklists/${LIST}` });
    expect((await run(answer)).queue.has('w1')).toBe(false);
  });

  test.each([
    [400, 'form'],
    [403, 'forbidden'],
    [404, 'missing'],
    [409, 'form'],
    [413, 'form'],
    [415, 'form'],
    [422, 'form'],
  ])('a %i without the mark is held with the reason %s', async (status, reason) => {
    const running = await run(new Response('refused', { status }));
    expect(running.queue.get('w1')).toMatchObject({ state: 'held', reason });
  });

  test.each([500, 502, 503])('a %i keeps the write waiting', async (status) => {
    const running = await run(new Response('down', { status }));
    expect(running.queue.get('w1')).toMatchObject({ state: 'waiting', reason: '' });
  });
});

describe('offline, the worker maps the new expense, the tasks and a task to their kept pages', () => {
  async function offline(path: string, keep: string): Promise<string> {
    const running = startWorker(() => 'down');
    const cache = await keptWriting(running);
    await cache.put(keep, new Response(`<p>kept ${keep}</p>`));
    const answer = (await running.dispatch('fetch', navigation(path))) as Response;
    return answer.text();
  }

  test('/portal/money/<team>/new is answered with the kept /portal/money/<team>/offline', async () => {
    expect(await offline(`/portal/money/${TEAM}/new`, `/portal/money/${TEAM}/offline`)).toBe(
      `<p>kept /portal/money/${TEAM}/offline</p>`,
    );
  });

  test('the tasks of a team and one of them are answered with the kept /portal/tasks/offline, as the addresses before', async () => {
    const kept = '<p>kept /portal/tasks/offline</p>';
    expect(await offline('/team/tasks', '/portal/tasks/offline')).toBe(kept);
    expect(await offline(`/team/tasks/${TASK}`, '/portal/tasks/offline')).toBe(kept);
    expect(await offline('/portal/tasks', '/portal/tasks/offline')).toBe(kept);
    expect(await offline(`/portal/team/tasks/${TASK}`, '/portal/tasks/offline')).toBe(kept);
  });
});

describe('offline, /portal/sync is answered with the device’s writes, their labels HTML-escaped', () => {
  test('a label with markup is drawn as text, beside a plain one', async () => {
    const running = startWorker(() => 'down');
    await keptWriting(running);
    running.queue.set('w1', waitingOf('w1', { label: '<img src=x onerror=alert(1)> & "more"' }));
    running.queue.set('w2', waitingOf('w2', { label: 'Plain line', at: Date.now() + 1 }));
    const answer = (await running.dispatch('fetch', navigation(SYNC_PATH))) as Response;
    const text = await answer.text();
    expect(text).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;more&quot;');
    expect(text).not.toContain('<img');
    expect(text).toContain('<li>Plain line</li>');
  });
});
