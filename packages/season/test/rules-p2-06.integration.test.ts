/**
 * The rules of packages/season/src/checklists (docs/hardening.md, "P2-06 — checklists and the
 * acknowledgement of the rules") that need a database: `setItem`, `acknowledgeRules`, `listOwnChecklists`
 * and `readSeasonProgress`. Each runs on the seed (summer-camps-2027 open, summer-camps-2025 archived, the
 * published Rules page) as `app_rw` in a context made by hand, in a transaction that is rolled back; the
 * set-up of a test is written as the superuser in that transaction, before the role changes. Names are
 * invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { isChecklistError } from '../src/checklists/errors.ts';
import { acknowledgeRules, listOwnChecklists, setItem } from '../src/checklists/own.ts';
import { type PersonProgress, readSeasonProgress } from '../src/checklists/staff.ts';

const LONG_TIMEOUT = 120_000;

const ANA = '5eed0001-0000-4000-8000-000000000001';
const LUCIA = '5eed0001-0000-4000-8000-000000000005';
const ELENA = '5eed0001-0000-4000-8000-000000000008';
const SOFIA = '5eed0001-0000-4000-8000-00000000000a';
const CLAIRE = '5eed0001-0000-4000-8000-00000000000c';
const OPEN_SEASON = '5eed0002-0000-4000-8000-000000000001';
const ARCHIVED_SEASON = '5eed0002-0000-4000-8000-000000000002';
const RULES_REVISION = '5eed0005-0000-4000-8000-000000000004';
const HOME_REVISION = '5eed0005-0000-4000-8000-000000000001';

const BRING_ITEM = 'iseedbr0002';
const CONDUCT_ITEM = 'iseeddo0001';
/** Items of the seed's Rules page: four of packing and two of preparation. */
const CHECKLIST_ITEMS = 6;

let database: MigratedDatabase;

function ticking(person: string, seasons: string[]): Context {
  return {
    actor: {
      person,
      purpose: 'checklists.use',
      permissions: [],
      regions: [],
      seasons,
      teams: [],
    },
  };
}

function reading(seasons: string[]): Context {
  return {
    actor: {
      person: ANA,
      purpose: 'applications.read',
      permissions: [],
      regions: [],
      seasons,
      teams: [],
    },
  };
}

/**
 * `work` as `app_rw` in `context`, after `prepare` ran as the superuser in the same transaction, which is
 * rolled back. A season guard that moves a season one state at a time is switched off for the transaction.
 */
async function inRolledBack<T>(
  context: Context,
  work: (client: pg.ClientBase) => Promise<T>,
  prepare: (client: pg.ClientBase) => Promise<void> = () => Promise.resolve(),
): Promise<T> {
  const marker = new Error('roll back');
  let result: { value: T } | undefined;
  await withClient(database.urls.admin, async (client) => {
    await withContext(client, context, async (inner) => {
      await inner.query('alter table season disable trigger season_guard');
      await prepare(inner);
      await inner.query('set local role app_rw');
      result = { value: await work(inner) };
      throw marker;
    }).catch((error: unknown) => {
      if (error !== marker) throw error;
    });
  });
  if (result === undefined) throw new Error('The work of the test did not run');
  return result.value;
}

/** How many audit rows of `action` the transaction holds, read as the superuser. */
async function auditCount(client: pg.ClientBase, action: string): Promise<number> {
  await client.query('reset role');
  const result = await client.query<{ n: number }>(
    'select count(*)::integer as n from audit_event where action = $1',
    [action],
  );
  await client.query('set local role app_rw');
  return result.rows[0]?.n ?? 0;
}

async function ticksOf(client: pg.ClientBase, person: string): Promise<number> {
  await client.query('reset role');
  const result = await client.query<{ n: number }>(
    'select count(*)::integer as n from checklist_state where person_id = $1 and season_id = $2',
    [person, OPEN_SEASON],
  );
  await client.query('set local role app_rw');
  return result.rows[0]?.n ?? 0;
}

/** The code of the refusal `work` throws, or `undefined` when it throws none. */
async function refusalOf(work: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await work();
  } catch (error) {
    if (isChecklistError(error)) return error.code;
    throw error;
  }
  return undefined;
}

const NO_RULES = async (client: pg.ClientBase): Promise<void> => {
  // The published revision becomes a draft, as the page's own guard would not allow a person to do.
  await client.query('alter table page_revision disable trigger user');
  await client.query(
    `update page_revision set status = 'draft', published_at = null, published_by = null where id = $1`,
    [RULES_REVISION],
  );
};

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('setItem refuses what the rules name and changes nothing on a repeated press', () => {
  const context = ticking(ELENA, [OPEN_SEASON, ARCHIVED_SEASON]);

  test('an invalid key or done is refused, and a valid one ticks', async () => {
    const codes = await inRolledBack(context, async (client) => ({
      badKey: await refusalOf(() =>
        setItem(client, ELENA, OPEN_SEASON, { item: 'bad', done: '1' }),
      ),
      badDone: await refusalOf(() =>
        setItem(client, ELENA, OPEN_SEASON, { item: BRING_ITEM, done: 'yes' }),
      ),
      badSeason: await refusalOf(() =>
        setItem(client, ELENA, 'nope', { item: BRING_ITEM, done: '1' }),
      ),
      good: await refusalOf(() =>
        setItem(client, ELENA, OPEN_SEASON, { item: BRING_ITEM, done: '1' }),
      ),
    }));
    expect(codes).toEqual({
      badKey: 'invalid',
      badDone: 'invalid',
      badSeason: 'invalid',
      good: undefined,
    });
  });

  test('a season out of reach is not_found, an archived one is archived', async () => {
    const codes = await inRolledBack(context, async (client) => ({
      unknown: await refusalOf(() =>
        setItem(client, ELENA, '5eed0002-0000-4000-8000-0000000000ff', {
          item: BRING_ITEM,
          done: '1',
        }),
      ),
      archived: await refusalOf(() =>
        setItem(client, ELENA, ARCHIVED_SEASON, { item: BRING_ITEM, done: '1' }),
      ),
    }));
    expect(codes).toEqual({ unknown: 'not_found', archived: 'archived' });
    const unreached = await inRolledBack(ticking(ELENA, [ARCHIVED_SEASON]), (client) =>
      refusalOf(() => setItem(client, ELENA, OPEN_SEASON, { item: BRING_ITEM, done: '1' })),
    );
    expect(unreached).toBe('not_found');
  });

  test('an item off the lists is not_on_list, and no published rules is no_rules', async () => {
    const codes = await inRolledBack(context, async (client) => ({
      conduct: await refusalOf(() =>
        setItem(client, ELENA, OPEN_SEASON, { item: CONDUCT_ITEM, done: '1' }),
      ),
      unknown: await refusalOf(() =>
        setItem(client, ELENA, OPEN_SEASON, { item: 'izzzzzzzzzz', done: '1' }),
      ),
    }));
    expect(codes).toEqual({ conduct: 'not_on_list', unknown: 'not_on_list' });
    const none = await inRolledBack(
      context,
      (client) =>
        refusalOf(() => setItem(client, ELENA, OPEN_SEASON, { item: BRING_ITEM, done: '1' })),
      NO_RULES,
    );
    expect(none).toBe('no_rules');
  });

  test('a repeated press changes nothing and records nothing', async () => {
    const seen = await inRolledBack(context, async (client) => {
      const tick = { item: BRING_ITEM, done: '1' };
      const clear = { item: BRING_ITEM, done: '0' };
      const before = await ticksOf(client, ELENA);
      await setItem(client, ELENA, OPEN_SEASON, tick);
      const afterFirst = {
        rows: await ticksOf(client, ELENA),
        audit: await auditCount(client, 'checklist.tick'),
      };
      await setItem(client, ELENA, OPEN_SEASON, tick);
      const afterSecond = {
        rows: await ticksOf(client, ELENA),
        audit: await auditCount(client, 'checklist.tick'),
      };
      await setItem(client, ELENA, OPEN_SEASON, clear);
      const cleared = {
        rows: await ticksOf(client, ELENA),
        audit: await auditCount(client, 'checklist.clear'),
      };
      const answer = await setItem(client, ELENA, OPEN_SEASON, clear);
      const clearedAgain = {
        rows: await ticksOf(client, ELENA),
        audit: await auditCount(client, 'checklist.clear'),
      };
      return { before, afterFirst, afterSecond, cleared, clearedAgain, answer };
    });
    expect(seen.afterFirst).toEqual({ rows: seen.before + 1, audit: 1 });
    expect(seen.afterSecond).toEqual(seen.afterFirst);
    expect(seen.cleared).toEqual({ rows: seen.before, audit: 1 });
    expect(seen.clearedAgain).toEqual(seen.cleared);
    expect(seen.answer).toEqual({ item: BRING_ITEM, done: false });
  });
});

describe('acknowledgeRules answers stale for another revision and once for the current one', () => {
  const context = ticking(ELENA, [OPEN_SEASON]);

  test('a revision that is not the current one is stale, and the current one is recorded', async () => {
    const seen = await inRolledBack(context, async (client) => ({
      stale: await refusalOf(() => acknowledgeRules(client, ELENA, { revision: HOME_REVISION })),
      invalid: await refusalOf(() => acknowledgeRules(client, ELENA, { revision: 'nope' })),
      made: await acknowledgeRules(client, ELENA, { revision: RULES_REVISION }),
    }));
    expect(seen.stale).toBe('stale');
    expect(seen.invalid).toBe('invalid');
    expect(seen.made.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('a second press returns the first acknowledgement with no new audit row', async () => {
    const seen = await inRolledBack(context, async (client) => {
      const first = await acknowledgeRules(client, ELENA, { revision: RULES_REVISION });
      const afterFirst = await auditCount(client, 'rules.acknowledge');
      const second = await acknowledgeRules(client, ELENA, { revision: RULES_REVISION });
      const afterSecond = await auditCount(client, 'rules.acknowledge');
      return { first, second, afterFirst, afterSecond };
    });
    expect(seen.second).toEqual(seen.first);
    expect(seen.afterFirst).toBe(1);
    expect(seen.afterSecond).toBe(1);
  });

  test('without published rules the answer is no_rules', async () => {
    const code = await inRolledBack(
      context,
      (client) => refusalOf(() => acknowledgeRules(client, ELENA, { revision: RULES_REVISION })),
      NO_RULES,
    );
    expect(code).toBe('no_rules');
  });
});

describe('listOwnChecklists holds the non-draft seasons in reach, archived last, with current keys counted', () => {
  test('a draft season is left out and the archived one comes last', async () => {
    const context = ticking(ELENA, [ARCHIVED_SEASON, OPEN_SEASON]);
    const listed = await inRolledBack(context, async (client) => listOwnChecklists(client, ELENA));
    expect(listed.seasons.map((season) => season.id)).toEqual([OPEN_SEASON, ARCHIVED_SEASON]);
    const drafted = await inRolledBack(
      context,
      (client) => listOwnChecklists(client, ELENA),
      async (client) => {
        await client.query(`update season set state = 'draft' where id = $1`, [ARCHIVED_SEASON]);
      },
    );
    expect(drafted.seasons.map((season) => season.id)).toEqual([OPEN_SEASON]);
    // A season the context does not reach is not listed either.
    const narrow = await inRolledBack(ticking(ELENA, [OPEN_SEASON]), (client) =>
      listOwnChecklists(client, ELENA),
    );
    expect(narrow.seasons.map((season) => season.id)).toEqual([OPEN_SEASON]);
  });

  test('the counts are against the keys of the current rules only', async () => {
    const context = ticking(ELENA, [OPEN_SEASON]);
    const before = await inRolledBack(context, (client) => listOwnChecklists(client, ELENA));
    expect(before.seasons[0]).toMatchObject({ items: CHECKLIST_ITEMS, ticked: 2 });
    const withStale = await inRolledBack(
      context,
      (client) => listOwnChecklists(client, ELENA),
      async (client) => {
        await client.query('alter table checklist_state disable trigger checklist_state_guard');
        await client.query(
          `insert into checklist_state (person_id, season_id, item_key) values ($1, $2, 'izzzzzzzzzz')`,
          [ELENA, OPEN_SEASON],
        );
      },
    );
    expect(withStale.seasons[0]).toMatchObject({ items: CHECKLIST_ITEMS, ticked: 2 });
  });
});

describe('readSeasonProgress counts current keys and says which revision was acknowledged', () => {
  const find = (people: PersonProgress[], person: string) =>
    people.find((each) => each.person === person);

  test('stale ticks are not counted, an earlier revision is earlier and not acknowledged', async () => {
    const progress = await inRolledBack(
      reading([OPEN_SEASON]),
      (client) => readSeasonProgress(client, OPEN_SEASON),
      async (client) => {
        await client.query('alter table checklist_state disable trigger checklist_state_guard');
        await client.query('alter table rules_ack disable trigger rules_ack_guard');
        await client.query(
          `insert into checklist_state (person_id, season_id, item_key) values ($1, $2, 'izzzzzzzzzz')`,
          [SOFIA, OPEN_SEASON],
        );
        await client.query(`insert into rules_ack (person_id, revision_id) values ($1, $2)`, [
          CLAIRE,
          HOME_REVISION,
        ]);
      },
    );
    expect(progress.items).toBe(CHECKLIST_ITEMS);
    const sofia = find(progress.people, SOFIA);
    // Sofia ticked every item and one that is no longer on the lists.
    expect(sofia).toMatchObject({ ticked: CHECKLIST_ITEMS, earlier: false });
    expect(sofia?.acknowledgedAt).toBeInstanceOf(Date);
    const claire = find(progress.people, CLAIRE);
    expect(claire).toMatchObject({ earlier: true, acknowledgedAt: null });
    // A person with a draft only is not in the season's list.
    expect(find(progress.people, LUCIA)).toBeUndefined();
  });
});
