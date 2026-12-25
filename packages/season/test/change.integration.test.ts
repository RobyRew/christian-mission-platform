/**
 * Acceptance tests 9, 10 and 11 of docs/slices/P1-01.md, part 1: `changeState` as `app_rw` under a person's
 * context made for `seasons.manage`, the move of `featured` on announcing and its clearing on archiving, and
 * the refusals the database holds for a change of state and for the history (0016_season.sql). Starting rows
 * and people are written through the superuser.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { SeasonState } from '@platform/core/season/states';

import { type Client, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { directoryStore, type MediaStores } from '../../media/src/store.ts';
import { changeState, setFeatured } from '../src/change.ts';
import { SeasonError } from '../src/errors.ts';
import { organisationManager, SEASON_ADVANCE, seasonManager } from './support/contexts.ts';

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const CHECK_VIOLATION = '23514';

let database: MigratedDatabase;
let root: string;
let stores: MediaStores;
let person: string;
let slugCount = 0;

beforeAll(async () => {
  database = await migratedDatabase();
  root = await mkdtemp(join(tmpdir(), 'season-change-'));
  await mkdir(join(root, 'private'));
  await mkdir(join(root, 'public'));
  stores = {
    private: directoryStore(join(root, 'private')),
    public: directoryStore(join(root, 'public')),
  };
  person = await withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into person (given_name, family_name, source) values ('Dan', 'Example', 'staff') returning id`,
    );
    return rowOf(result.rows).id;
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------

function rowOf<R>(rows: R[]): R {
  const [row] = rows;
  if (row === undefined) throw new Error('no row');
  return row;
}

function nextSlug(): string {
  slugCount += 1;
  return `example-change-${String(slugCount)}`;
}

/**
 * A season written by the superuser in `state`. Offsets count calendar days from the database's day, so that
 * the dates stand relative to the real day; null leaves a date out.
 */
async function insertSeason(options: {
  state: SeasonState;
  featured?: boolean;
  opens?: number | null;
  closes?: number | null;
  starts?: number | null;
  ends?: number | null;
}): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into season (slug, name, kind, time_zone, state, featured,
                           registration_opens_on, registration_closes_on, starts_on, ends_on)
       values ($1, '{"en":"Example Season"}'::jsonb, 'mission', 'Europe/Chisinau', $2, $3,
               current_date + $4::int, current_date + $5::int, current_date + $6::int,
               current_date + $7::int)
       returning id`,
      [
        nextSlug(),
        options.state,
        options.featured ?? false,
        options.opens === undefined ? 200 : options.opens,
        options.closes === undefined ? 260 : options.closes,
        options.starts === undefined ? 300 : options.starts,
        options.ends === undefined ? 310 : options.ends,
      ],
    );
    return rowOf(result.rows).id;
  });
}

interface SeasonRow {
  state: string;
  featured: boolean;
  version: number;
}

async function seasonRow(id: string): Promise<SeasonRow> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<SeasonRow>(
      `select state, featured, version from season where id = $1`,
      [id],
    );
    return rowOf(result.rows);
  });
}

interface TransitionRow {
  from_state: string;
  to_state: string;
  actor_person: string | null;
  actor_system: string | null;
  automatic: boolean;
}

async function transitionsOf(id: string): Promise<TransitionRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<TransitionRow>(
      `select from_state, to_state, actor_person, actor_system, automatic
         from season_transition where season_id = $1 order by id`,
      [id],
    );
    return result.rows;
  });
}

async function transitionCount(): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ count: number }>(
      `select count(*)::int as count from season_transition`,
    );
    return rowOf(result.rows).count;
  });
}

interface AuditRow {
  action: string;
  fields: string[];
  actor_person: string | null;
  actor_system: string | null;
}

async function stateChangesOf(id: string): Promise<AuditRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<AuditRow>(
      `select action, fields, actor_person, actor_system from audit_event
        where entity_id = $1 and action = 'season.change_state' order by id`,
      [id],
    );
    return result.rows;
  });
}

/** The audit entries of `season.set_featured` of a season, in order. */
async function featureChangesOf(id: string): Promise<AuditRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<AuditRow>(
      `select action, fields, actor_person, actor_system from audit_event
        where entity_id = $1 and action = 'season.set_featured' order by id`,
      [id],
    );
    return result.rows;
  });
}

/** Runs `work` on a connection of `url` inside `context`, in a transaction that commits. */
function inContext<T>(
  url: string,
  context: Context,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  return withClient(url, (client) => withContext(client, context, work));
}

/** Unfeatures every season, under seasons.manage for the organisation, so that a test starts with none. */
async function clearFeatured(): Promise<void> {
  await inContext(database.urls.admin, organisationManager(person), (client) =>
    client.query(`update season set featured = false, version = version + 1 where featured`),
  );
}

function change(options: {
  context: Context;
  season: string;
  target: SeasonState;
  expected: number;
}): ReturnType<typeof changeState> {
  return withClient(database.urls.app, (client) => changeState({ client, stores, ...options }));
}

async function rejectionOf(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
  } catch (error) {
    return error;
  }
  throw new Error('the work was not refused');
}

interface Refusal {
  code: string;
  constraint: string;
}

async function refusalOf(work: Promise<unknown>): Promise<Refusal> {
  const error = await rejectionOf(work);
  const fields = error as { code?: unknown; constraint?: unknown };
  return {
    code: typeof fields.code === 'string' ? fields.code : 'no-code',
    constraint: typeof fields.constraint === 'string' ? fields.constraint : '',
  };
}

/** Nothing of the season changed: its state and version, its history, its audit entries of a change. */
async function expectUntouched(id: string, before: SeasonRow): Promise<void> {
  expect(await seasonRow(id)).toEqual(before);
  expect(await transitionsOf(id)).toEqual([]);
  expect(await stateChangesOf(id)).toEqual([]);
}

// ---------------------------------------------------------------------------------------------------------
// 9. changeState
// ---------------------------------------------------------------------------------------------------------

describe('9. changeState', () => {
  test('9: refuses a step a person may not make (not_allowed) and writes nothing', async () => {
    const id = await insertSeason({ state: 'draft' });
    const before = await seasonRow(id);
    const error = await rejectionOf(
      change({
        context: seasonManager(person, [id]),
        season: id,
        target: 'registration_open',
        expected: before.version,
      }),
    );
    expect(error).toBeInstanceOf(SeasonError);
    expect(error).toMatchObject({ code: 'not_allowed' });
    await expectUntouched(id, before);
  });

  test('9: refuses a stale version and writes nothing', async () => {
    const id = await insertSeason({ state: 'draft' });
    const before = await seasonRow(id);
    const error = await rejectionOf(
      change({
        context: seasonManager(person, [id]),
        season: id,
        target: 'announced',
        expected: before.version + 1,
      }),
    );
    expect(error).toBeInstanceOf(SeasonError);
    expect(error).toMatchObject({ code: 'stale' });
    await expectUntouched(id, before);
  });

  test('9: refuses announced with a blocking item (not_ready), lists the items and writes nothing', async () => {
    await clearFeatured();
    const id = await insertSeason({ state: 'draft', starts: null });
    const before = await seasonRow(id);
    const error = await rejectionOf(
      change({
        context: seasonManager(person, [id]),
        season: id,
        target: 'announced',
        expected: before.version,
      }),
    );
    expect(error).toBeInstanceOf(SeasonError);
    expect(error).toMatchObject({ code: 'not_ready' });
    const items = (error as SeasonError).items ?? [];
    expect(items).toContainEqual(
      expect.objectContaining({ code: 'date_missing', field: 'starts_on', weight: 'blocking' }),
    );
    expect(items.every((item) => item.weight === 'blocking')).toBe(true);
    expect(items.some((item) => item.field === 'registration_opens_on')).toBe(false);
    expect(items.some((item) => item.field === 'ends_on')).toBe(false);
    await expectUntouched(id, before);
  });

  test('9: with warnings only, moves the season, returns the warnings, writes one transition and one audit entry', async () => {
    await clearFeatured();
    const id = await insertSeason({ state: 'draft' });
    const before = await seasonRow(id);
    const result = await change({
      context: seasonManager(person, [id]),
      season: id,
      target: 'announced',
      expected: before.version,
    });

    expect(result.season.id).toBe(id);
    expect(result.season.state).toBe('announced');
    const after = await seasonRow(id);
    expect(after.state).toBe('announced');
    expect(after.version).toBeGreaterThan(before.version);
    expect(result.season.version).toBe(after.version);

    expect(result.items.length).toBeGreaterThan(0);
    expect(result.items.every((item) => item.weight === 'warning')).toBe(true);
    const codes = result.items.map((item) => item.code);
    expect(codes).toContain('name_untranslated');
    expect(codes).toContain('words_missing');
    expect(codes).toContain('hero_missing');

    expect(await transitionsOf(id)).toEqual([
      {
        from_state: 'draft',
        to_state: 'announced',
        actor_person: person,
        actor_system: null,
        automatic: false,
      },
    ]);

    const audit = await stateChangesOf(id);
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actor_person).toBe(person);
    expect(audit[0]?.actor_system).toBeNull();
    // None was featured, so the feature moved to this season with its state (decision 10).
    expect([...(audit[0]?.fields ?? [])].sort()).toEqual(['featured', 'state']);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 10. The feature's move on announcing, and its clearing on archiving
// ---------------------------------------------------------------------------------------------------------

describe('10. featured', () => {
  async function announce(id: string): Promise<void> {
    const before = await seasonRow(id);
    await change({
      context: organisationManager(person),
      season: id,
      target: 'announced',
      expected: before.version,
    });
    expect((await seasonRow(id)).state).toBe('announced');
  }

  test('10: announcing when the featured season is in thanks moves featured to it', async () => {
    await clearFeatured();
    const thanks = await insertSeason({
      state: 'thanks',
      featured: true,
      opens: -120,
      closes: -60,
      starts: -30,
      ends: -20,
    });
    const draft = await insertSeason({ state: 'draft' });
    await announce(draft);
    expect((await seasonRow(draft)).featured).toBe(true);
    expect((await seasonRow(thanks)).featured).toBe(false);
  });

  test('10: the season in thanks that loses the feature has its own audit entry (ruling 11)', async () => {
    await clearFeatured();
    const thanks = await insertSeason({
      state: 'thanks',
      featured: true,
      opens: -120,
      closes: -60,
      starts: -30,
      ends: -20,
    });
    const draft = await insertSeason({ state: 'draft' });
    await announce(draft);
    expect((await seasonRow(thanks)).featured).toBe(false);
    expect(await featureChangesOf(thanks)).toEqual([
      {
        action: 'season.set_featured',
        fields: ['featured'],
        actor_person: person,
        actor_system: null,
      },
    ]);
  });

  test('10: featuring a season moves the feature from the one featured before (ruling 12)', async () => {
    await clearFeatured();
    const first = await insertSeason({
      state: 'registration_open',
      featured: true,
      opens: -10,
      closes: 60,
      starts: 90,
      ends: 100,
    });
    const second = await insertSeason({ state: 'announced' });
    const firstBefore = await seasonRow(first);
    const secondBefore = await seasonRow(second);

    const result = await inContext(database.urls.app, organisationManager(person), (client) =>
      setFeatured(client, { season: second, featured: true, expected: secondBefore.version }),
    );
    expect(result.featured).toBe(true);
    expect(await seasonRow(second)).toEqual({
      state: 'announced',
      featured: true,
      version: secondBefore.version + 1,
    });
    expect(await seasonRow(first)).toEqual({
      state: 'registration_open',
      featured: false,
      version: firstBefore.version + 1,
    });
    const entry = {
      action: 'season.set_featured',
      fields: ['featured'],
      actor_person: person,
      actor_system: null,
    };
    expect(await featureChangesOf(first)).toEqual([entry]);
    expect(await featureChangesOf(second)).toEqual([entry]);
  });

  test('10: the feature is taken only from the season the caller was told gives way, else stale', async () => {
    await clearFeatured();
    const shown = await insertSeason({ state: 'announced', featured: true });
    const other = await insertSeason({ state: 'announced' });
    const next = await insertSeason({ state: 'announced' });
    const before = [await seasonRow(shown), await seasonRow(next)];
    const feature = (instead: string | null) =>
      inContext(database.urls.app, organisationManager(person), (client) =>
        setFeatured(client, { season: next, featured: true, expected: 1, instead }),
      );
    // The question named another season, or none: by now the home page shows `shown`.
    for (const instead of [other, null]) {
      await expect(feature(instead)).rejects.toMatchObject({ code: 'stale' });
    }
    expect([await seasonRow(shown), await seasonRow(next)]).toEqual(before);
    expect((await feature(shown)).featured).toBe(true);
    expect((await seasonRow(shown)).featured).toBe(false);
  });

  test('10: unfeaturing a season unfeatures it only (ruling 12)', async () => {
    await clearFeatured();
    const featured = await insertSeason({ state: 'announced', featured: true });
    const other = await insertSeason({ state: 'announced' });
    const before = await seasonRow(featured);
    const otherBefore = await seasonRow(other);

    await inContext(database.urls.app, organisationManager(person), (client) =>
      setFeatured(client, { season: featured, featured: false, expected: before.version }),
    );
    expect(await seasonRow(featured)).toEqual({
      ...before,
      featured: false,
      version: before.version + 1,
    });
    expect(await seasonRow(other)).toEqual(otherBefore);
    expect(await featureChangesOf(other)).toEqual([]);
  });

  test('10: announcing when none is featured moves featured to it', async () => {
    await clearFeatured();
    const draft = await insertSeason({ state: 'draft' });
    await announce(draft);
    expect((await seasonRow(draft)).featured).toBe(true);
  });

  test('10: announcing when the featured season is in registration_open does not move it', async () => {
    await clearFeatured();
    const open = await insertSeason({
      state: 'registration_open',
      featured: true,
      opens: -10,
      closes: 60,
      starts: 90,
      ends: 100,
    });
    const draft = await insertSeason({ state: 'draft' });
    await announce(draft);
    expect((await seasonRow(draft)).featured).toBe(false);
    expect((await seasonRow(open)).featured).toBe(true);
  });

  test('10: archiving clears featured', async () => {
    await clearFeatured();
    const thanks = await insertSeason({
      state: 'thanks',
      featured: true,
      opens: -120,
      closes: -60,
      starts: -30,
      ends: -20,
    });
    const before = await seasonRow(thanks);
    expect(before.featured).toBe(true);
    const result = await change({
      context: organisationManager(person),
      season: thanks,
      target: 'archived',
      expected: before.version,
    });
    expect(result.season.state).toBe('archived');
    expect(result.season.featured).toBe(false);
    const after = await seasonRow(thanks);
    expect(after.state).toBe('archived');
    expect(after.featured).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 11. What the database refuses
// ---------------------------------------------------------------------------------------------------------

describe('11. the trigger of a change of state, and the history', () => {
  const toNext = (id: string, state: SeasonState) => (client: Client) =>
    client.query(
      `update season set state = $2, version = version + 1, updated_at = now() where id = $1`,
      [id, state],
    );

  test('11: a change of state with no context is refused by the trigger', async () => {
    const id = await insertSeason({ state: 'draft' });
    const before = await seasonRow(id);
    const refusal = await refusalOf(withClient(database.urls.app, toNext(id, 'announced')));
    expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_guard' });
    expect(await seasonRow(id)).toEqual(before);
    expect(await transitionsOf(id)).toEqual([]);
  });

  test('11: under season-advance, a step its dates give passes (the control)', async () => {
    const id = await insertSeason({
      state: 'announced',
      opens: -10,
      closes: 60,
      starts: 90,
      ends: 100,
    });
    await inContext(database.urls.worker, SEASON_ADVANCE, toNext(id, 'registration_open'));
    expect((await seasonRow(id)).state).toBe('registration_open');
    expect(await transitionsOf(id)).toEqual([
      {
        from_state: 'announced',
        to_state: 'registration_open',
        actor_person: null,
        actor_system: 'season-advance',
        automatic: true,
      },
    ]);
  });

  test('11: under a context of another system name, the same step is refused by the trigger', async () => {
    const id = await insertSeason({
      state: 'announced',
      opens: -10,
      closes: 60,
      starts: 90,
      ends: 100,
    });
    const before = await seasonRow(id);
    for (const url of [database.urls.worker, database.urls.app]) {
      const refusal = await refusalOf(
        inContext(url, { system: 'digest' }, toNext(id, 'registration_open')),
      );
      expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_guard' });
    }
    expect(await seasonRow(id)).toEqual(before);
    expect(await transitionsOf(id)).toEqual([]);
  });

  test('11: a person moving one state forward passes the trigger (the control)', async () => {
    const id = await insertSeason({ state: 'draft' });
    await inContext(database.urls.app, organisationManager(person), toNext(id, 'announced'));
    expect((await seasonRow(id)).state).toBe('announced');
  });

  test('11: skipping a state as a person is refused by the trigger', async () => {
    const id = await insertSeason({ state: 'draft' });
    const before = await seasonRow(id);
    const refusal = await refusalOf(
      inContext(database.urls.app, organisationManager(person), toNext(id, 'registration_open')),
    );
    expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_guard' });
    expect(await seasonRow(id)).toEqual(before);
    expect(await transitionsOf(id)).toEqual([]);
  });

  describe('11: season_transition', () => {
    let season: string;
    let rows: number;

    beforeAll(async () => {
      // A row of the history of its own, so that an update or a delete has a row to reach.
      season = await insertSeason({ state: 'draft' });
      await inContext(database.urls.app, organisationManager(person), toNext(season, 'announced'));
      rows = await transitionCount();
      expect(rows).toBeGreaterThan(0);
    });

    const statements = {
      insert: (client: Client): Promise<unknown> =>
        client.query(
          `insert into season_transition (season_id, from_state, to_state, actor_system)
           values ($1, 'announced', 'registration_open', 'season-advance')`,
          [season],
        ),
      update: (client: Client): Promise<unknown> =>
        client.query(
          `update season_transition set occurred_at = occurred_at where season_id = $1`,
          [season],
        ),
      delete: (client: Client): Promise<unknown> =>
        client.query(`delete from season_transition where season_id = $1`, [season]),
      truncate: (client: Client): Promise<unknown> => client.query(`truncate season_transition`),
    } as const;

    const serviceCases = (['web', 'app', 'worker', 'backup'] as const).flatMap((role) =>
      (['insert', 'update', 'delete', 'truncate'] as const).map((kind) => [role, kind] as const),
    );

    test.each(serviceCases)('11: the service role %s cannot %s', async (role, kind) => {
      const refusal = await refusalOf(withClient(database.urls[role], statements[kind]));
      expect([INSUFFICIENT_PRIVILEGE, CHECK_VIOLATION]).toContain(refusal.code);
      expect(await transitionCount()).toBe(rows);
    });

    test.each(['update', 'delete', 'truncate'] as const)(
      '11: the owner cannot %s, refused by the trigger',
      async (kind) => {
        const refusal = await refusalOf(withClient(database.urls.migrator, statements[kind]));
        expect(refusal).toEqual({ code: CHECK_VIOLATION, constraint: 'season_transition_guard' });
        expect(await transitionCount()).toBe(rows);
      },
    );
  });
});
