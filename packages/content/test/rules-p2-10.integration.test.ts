/**
 * Rules of P2-10 that live in the content package (docs/hardening.md, "P2-10 — scheduled publication, season
 * clone"): the moment a schedule may name, the two parts of scheduling, what the job publishes and drops, the
 * cascade with a discarded draft, `asset_in_public_use` and the policies of `page_schedule`
 * (0041_page_schedule_season_clone.sql). Rows of schedules are written as the superuser where a test needs a
 * schedule that is due; each call under test is made as the service makes it. Names are invented.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import type { MediaClient } from '../../media/src/assets.ts';
import type { Block, PageKey } from '../src/blocks.ts';
import {
  prepareSchedule,
  publishDueSchedules,
  SCHEDULE_LEAD_MS,
  SCHEDULE_MOST_DAYS,
  type ScheduleOutcome,
  scheduleFault,
  writeSchedule,
} from '../src/schedule.ts';
import { discardDraft, type Queryable, type Revision } from '../src/store.ts';
import { acceptUpload } from '../../media/src/upload.ts';
import { plainPng } from '../../media/test/support/images.ts';
import { hero, makeWorld, people, richText, type World } from './support/world.ts';

const LONG_TIMEOUT = 120_000;
const DAY_MS = 86_400_000;

let world: World;
let manager: Context;
let worker: ReturnType<typeof createPool>;

beforeAll(async () => {
  world = await makeWorld();
  manager = {
    actor: {
      person: world.person,
      purpose: 'content.manage',
      permissions: ['content.manage'],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
  worker = createPool(world.database.urls.worker, 4);
}, LONG_TIMEOUT);

afterAll(async () => {
  await worker.end();
  await world.drop();
}, LONG_TIMEOUT);

async function adminRows<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    world.database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<{ value: T }>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row.value;
}

async function schedulesOf(key: PageKey): Promise<number> {
  return adminValue<number>(
    `select count(*)::integer as value from page_schedule s join page p on p.id = s.page_id
      where p.key = $1`,
    [key],
  );
}

async function statusOf(revision: string): Promise<string> {
  return adminValue<string>(`select status as value from page_revision where id = $1`, [revision]);
}

/** A schedule of `draft` written as the superuser: due an hour ago, or in a day. */
async function schedule(key: PageKey, draft: Revision, due: boolean): Promise<void> {
  await adminRows(
    `insert into page_schedule (page_id, revision_id, version, publish_at, scheduled_by, created_at)
     select p.id, $2, $3, now() + case when $5 then interval '-1 hour' else interval '1 day' end, $4,
            now() - interval '2 hours'
       from page p where p.key = $1`,
    [key, draft.id, draft.version, world.person, due],
  );
}

async function refusalOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
    return null;
  } catch (error) {
    return error;
  }
}

/** `write` for `draft` as the editor's second part runs it, with the database's clock shown as `clock`. */
function writeAs(
  key: PageKey,
  draft: { id: string; version: number },
  at: Date,
  clock?: Date,
): Promise<void> {
  return withClient(world.database.urls.app, (client) =>
    withContext(client, manager, (inner) => {
      const seen: Queryable =
        clock === undefined
          ? inner
          : {
              query: (text, values) =>
                text.includes('select now() as now')
                  ? Promise.resolve({ rows: [{ now: clock }], rowCount: 1 })
                  : inner.query(text, values),
            };
      return writeSchedule(seen, {
        key,
        revisionId: draft.id,
        version: draft.version,
        at,
        personId: world.person,
      });
    }),
  );
}

describe('scheduleFault', () => {
  const now = new Date('2031-06-15T10:00:00.000Z');
  const ahead = (ms: number): Date => new Date(now.getTime() + ms);

  test('wants a moment at least 60 s and at most 366 days ahead', () => {
    expect(scheduleFault(ahead(SCHEDULE_LEAD_MS - 1), now)).toBe('past');
    expect(scheduleFault(ahead(-DAY_MS), now)).toBe('past');
    expect(scheduleFault(new Date(Number.NaN), now)).toBe('past');
    expect(scheduleFault(ahead(SCHEDULE_MOST_DAYS * DAY_MS + 1), now)).toBe('too_far');
    // The controls: the two edges themselves.
    expect(scheduleFault(ahead(SCHEDULE_LEAD_MS), now)).toBeNull();
    expect(scheduleFault(ahead(SCHEDULE_MOST_DAYS * DAY_MS), now)).toBeNull();
    expect(SCHEDULE_LEAD_MS).toBe(60_000);
    expect(SCHEDULE_MOST_DAYS).toBe(366);
  });
});

describe('writeSchedule', () => {
  test(
    'checks the moment against the database clock and writes nothing for a moment refused',
    async () => {
      const draft = await world.draftOf('home', [richText(1)]);
      // Ahead by the clock of this process, but past by a database clock two days on.
      const shown = new Date(Date.now() + 2 * DAY_MS);
      const early = await refusalOf(writeAs('home', draft, new Date(Date.now() + DAY_MS), shown));
      expect(early).toMatchObject({ name: 'ScheduleError', code: 'past' });
      const far = await refusalOf(
        writeAs('home', draft, new Date(Date.now() + (SCHEDULE_MOST_DAYS + 5) * DAY_MS)),
      );
      expect(far).toMatchObject({ name: 'ScheduleError', code: 'too_far' });
      expect(await schedulesOf('home')).toBe(0);
      // The control: a moment a day ahead by the database's own clock.
      await writeAs('home', draft, new Date(Date.now() + DAY_MS));
      expect(await schedulesOf('home')).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a draft whose id or version changed, and a page without a draft, and replaces the earlier schedule',
    async () => {
      const draft = await world.draftOf('home', [richText(1, 'Example one')]);
      const at = new Date(Date.now() + 2 * DAY_MS);
      const version = await refusalOf(
        writeAs('home', { ...draft, version: draft.version - 1 }, at),
      );
      expect(version).toMatchObject({ code: 'stale' });
      const id = await refusalOf(
        writeAs('home', { id: '5eed1000-0000-4000-8000-000000000001', version: draft.version }, at),
      );
      expect(id).toMatchObject({ code: 'stale' });
      const none = await refusalOf(writeAs('about', draft, at));
      expect(none).toMatchObject({ code: 'no_draft' });

      // The control: the same draft as read, and then a second schedule that takes the first one's place.
      await writeAs('home', draft, at);
      const later = new Date(Date.now() + 3 * DAY_MS);
      await writeAs('home', draft, later);
      expect(await schedulesOf('home')).toBe(1);
      const stored = await adminValue<Date>(
        `select s.publish_at as value from page_schedule s join page p on p.id = s.page_id where p.key = 'home'`,
      );
      expect(Math.abs(stored.getTime() - later.getTime())).toBeLessThan(1_000);
    },
    LONG_TIMEOUT,
  );
});

describe('prepareSchedule', () => {
  const prepare = (
    key: PageKey,
    expected: number,
  ): Promise<{ revisionId: string; version: number }> =>
    withClient(world.database.urls.app, (client) =>
      prepareSchedule({ client, stores: world.stores, key, expected }),
    );

  test(
    'refuses a draft that fails publish mode or has a picture that is not ready, and makes a ready draft public',
    async () => {
      const blank = await world.draftOf('rules', [
        { key: 'b0000000001', type: 'hero', headline: { en: '' } } as unknown as Block,
      ]);
      expect(await refusalOf(prepare('rules', blank.version))).toMatchObject({ code: 'invalid' });

      const ready = await world.readyImage();
      const body = await plainPng(900, 300);
      const { id: pending } = await withClient(world.database.urls.app, (client) =>
        acceptUpload({ client, store: world.stores.private, body, kinds: ['image'] }),
      );
      const waiting = await world.draftOf('contact', [hero(1, ready), people(2, pending)]);
      const notReady = await refusalOf(prepare('contact', waiting.version));
      expect(notReady).toMatchObject({ code: 'not_ready' });
      expect(await world.visibilityOf(ready)).toBe('private');

      const mixed = await world.draftOf('resources', [hero(1, ready)]);
      // A draft of ready pictures: its stale form is refused, its own form is prepared.
      expect(await refusalOf(prepare('resources', mixed.version + 1))).toMatchObject({
        code: 'stale',
      });
      expect(await world.visibilityOf(ready)).toBe('private');
      const prepared = await prepare('resources', mixed.version);
      expect(prepared).toEqual({ revisionId: mixed.id, version: mixed.version });
      expect(await world.visibilityOf(ready)).toBe('public');
    },
    LONG_TIMEOUT,
  );
});

describe('the job', () => {
  const key: PageKey = 'terms';
  const run = <T>(work: (client: MediaClient) => Promise<T>): Promise<T> =>
    withContext(worker, { system: 'page-schedule' }, work);

  async function runOnce(): Promise<ScheduleOutcome[]> {
    const seen: ScheduleOutcome[] = [];
    await publishDueSchedules({
      run,
      record: (_client, outcome) => {
        seen.push(outcome);
        return Promise.resolve();
      },
    });
    return seen;
  }

  test(
    'drops a schedule whose draft fails publish mode, and records the drop',
    async () => {
      const draft = await world.draftOf(key, [
        { key: 'b0000000001', type: 'hero', headline: { en: '' } } as unknown as Block,
      ]);
      await schedule(key, draft, true);
      const seen = await runOnce();
      expect(seen).toMatchObject([{ key, result: 'dropped', why: 'invalid' }]);
      expect(await schedulesOf(key)).toBe(0);
      expect(await statusOf(draft.id)).toBe('draft');
    },
    LONG_TIMEOUT,
  );

  test(
    'drops a schedule of an older version of the draft',
    async () => {
      const old = await world.draftOf(key, [richText(1, 'Example before')]);
      await world.draftOf(key, [richText(1, 'Example after')]);
      await schedule(key, old, true);
      const seen = await runOnce();
      expect(seen).toMatchObject([{ key, result: 'dropped', why: 'changed' }]);
      expect(await schedulesOf(key)).toBe(0);
      expect(await statusOf(old.id)).toBe('draft');
    },
    LONG_TIMEOUT,
  );

  test(
    'drops a draft with a picture that is not public, and rolls the claim back when the record fails',
    async () => {
      const picture = await world.readyImage();
      const draft = await world.draftOf(key, [hero(1, picture)]);
      await schedule(key, draft, true);
      expect(await runOnce()).toMatchObject([{ key, result: 'dropped', why: 'not_ready' }]);
      expect(await schedulesOf(key)).toBe(0);
      expect(await statusOf(draft.id)).toBe('draft');

      // The same draft with its picture public is taken; a failing record rolls the whole of it back.
      await withClient(world.database.urls.app, (client) =>
        prepareSchedule({ client, stores: world.stores, key, expected: draft.version }),
      );
      await schedule(key, draft, true);
      const failure = new Error('the audit entry was refused');
      const error = await refusalOf(
        publishDueSchedules({ run, record: () => Promise.reject(failure) }),
      );
      expect(error).toBe(failure);
      expect(await schedulesOf(key)).toBe(1);
      expect(await statusOf(draft.id)).toBe('draft');

      // The control: a run whose record passes publishes it and removes the schedule.
      expect(await runOnce()).toMatchObject([{ key, result: 'published' }]);
      expect(await schedulesOf(key)).toBe(0);
      expect(await statusOf(draft.id)).toBe('published');
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves a schedule that is not yet due alone',
    async () => {
      const draft = await world.draftOf(key, [richText(1, 'Example later')]);
      await schedule(key, draft, false);
      expect(await runOnce()).toEqual([]);
      expect(await schedulesOf(key)).toBe(1);
      expect(await statusOf(draft.id)).toBe('draft');
    },
    LONG_TIMEOUT,
  );
});

describe('the schedule and its draft', () => {
  test(
    'goes with the draft when the draft is discarded, and not with another page',
    async () => {
      const gone = await world.draftOf('calendar', [richText(1, 'Example gone')]);
      const kept = await world.draftOf('contact', [richText(1, 'Example kept')]);
      await schedule('calendar', gone, false);
      await schedule('contact', kept, false);
      await world.inApp((client) =>
        discardDraft(client, { key: 'calendar', expected: gone.version }),
      );
      expect(await schedulesOf('calendar')).toBe(0);
      expect(await schedulesOf('contact')).toBe(1);
    },
    LONG_TIMEOUT,
  );
});

describe('asset_in_public_use', () => {
  test(
    'counts the pictures of a still-valid scheduled draft, so another page publishing does not withdraw them',
    async () => {
      const held = await world.readyImage();
      const free = await world.readyImage();
      // Page `privacy` publishes both pictures.
      const first = await world.draftOf('privacy', [hero(1, held), people(2, free)]);
      await world.publish('privacy', first.version);
      expect(await world.visibilityOf(held)).toBe('public');

      // Page `mission` schedules a draft that uses `held` only.
      const planned = await world.draftOf('mission', [hero(1, held)]);
      const prepared = await withClient(world.database.urls.app, (client) =>
        prepareSchedule({
          client,
          stores: world.stores,
          key: 'mission',
          expected: planned.version,
        }),
      );
      await writeAs(
        'mission',
        { id: prepared.revisionId, version: prepared.version },
        new Date(Date.now() + DAY_MS),
      );
      const inUse = (asset: string): Promise<boolean> =>
        adminValue<boolean>(`select asset_in_public_use($1) as value`, [asset]);
      // The schedule alone holds the picture: the page that used it published it and no longer does.
      const second = await world.draftOf('privacy', [richText(1, 'Example text')]);
      await world.publish('privacy', second.version);
      expect(await world.visibilityOf(held)).toBe('public');
      expect(await world.visibilityOf(free)).toBe('private');
      expect(await inUse(held)).toBe(true);
      expect(await inUse(free)).toBe(false);

      // A schedule whose draft changed since names nothing.
      // The draft is saved again with the same picture: its version moves, the picture stays listed.
      await world.draftOf('mission', [hero(1, held), richText(2, 'Example changed')]);
      expect(await inUse(held)).toBe(false);
    },
    LONG_TIMEOUT,
  );
});

describe('the policies of page_schedule', () => {
  const key: PageKey = 'get-involved';
  const someone = '5eed1000-0000-4000-8000-0000000000aa';
  let draft: Revision;

  const insert = (client: Queryable, by: string): Promise<unknown> =>
    client.query(
      `insert into page_schedule (page_id, revision_id, version, publish_at, scheduled_by)
       select p.id, $2, $3, now() + interval '1 day', $4 from page p where p.key = $1`,
      [key, draft.id, draft.version, by],
    );

  beforeAll(async () => {
    draft = await world.draftOf(key, [richText(1, 'Example policy')]);
    await adminRows(
      `insert into person (id, given_name, family_name, source) values ($1, 'Other', 'Example', 'staff')`,
      [someone],
    );
  }, LONG_TIMEOUT);

  const asApp = <T>(context: Context, work: (client: Queryable) => Promise<T>): Promise<T> =>
    withClient(world.database.urls.app, (client) => withContext(client, context, work));
  const code = async (work: Promise<unknown>): Promise<string | null> => {
    const error = await refusalOf(work);
    return error === null ? null : ((error as { code?: string }).code ?? 'other');
  };

  test(
    'are written only under content.manage and in the name of the person in the context',
    async () => {
      const plain: Context = {
        actor: { person: world.person, permissions: [], regions: [], seasons: [], teams: [] },
      };
      expect(await code(asApp(plain, (client) => insert(client, world.person)))).toBe('42501');
      expect(await code(asApp(manager, (client) => insert(client, someone)))).toBe('42501');
      expect(await schedulesOf(key)).toBe(0);
      // The control: content.manage, in the person's own name.
      expect(await code(asApp(manager, (client) => insert(client, world.person)))).toBeNull();
      expect(await schedulesOf(key)).toBe(1);
      // A context without content.manage reads none of it.
      const seen = (context: Context): Promise<number> =>
        asApp(context, async (client) => {
          const result = await client.query(`select 1 from page_schedule`);
          return result.rows.length;
        });
      expect(await seen(plain)).toBe(0);
      expect(await seen(manager)).toBeGreaterThan(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'let the worker read and delete only under the page-schedule context, and write nothing',
    async () => {
      const asWorker = <T>(context: Context, work: (client: Queryable) => Promise<T>): Promise<T> =>
        withContext(worker, context, work);
      const OURS = `from page_schedule where page_id = (select id from page where key = $1)`;
      const reads = (context: Context): Promise<number> =>
        asWorker(
          context,
          async (client) => (await client.query(`select 1 ${OURS}`, [key])).rows.length,
        );
      expect(await reads({ system: 'season-advance' })).toBe(0);
      expect(await reads({ system: 'page-schedule' })).toBe(1);

      const remove = (context: Context): Promise<number> =>
        asWorker(
          context,
          async (client) => (await client.query(`delete ${OURS}`, [key])).rowCount ?? 0,
        );
      expect(await remove({ system: 'season-advance' })).toBe(0);
      expect(await schedulesOf(key)).toBe(1);
      expect(
        await code(asWorker({ system: 'page-schedule' }, (client) => insert(client, world.person))),
      ).toBe('42501');
      // The control: the page-schedule context deletes the row.
      expect(await remove({ system: 'page-schedule' })).toBe(1);
      expect(await schedulesOf(key)).toBe(0);
    },
    LONG_TIMEOUT,
  );
});
