/**
 * Rules of P2-15 (docs/hardening.md, "P2-15 — the links between the parts") that the database holds
 * (0056): the policy `travel_details_team`, which opens the travel of the members of a team to the context of
 * its leader, and the guard of `expense_category_hidden`, which lets a context made for seasons.manage hide
 * categories in a draft season recorded as a clone. Rows are written as the superuser; each question is asked
 * as `app_rw` in a context made by hand, and every transaction is rolled back. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const ROW_SECURITY = '42501';

let database: MigratedDatabase;
let app: pg.Pool;
let actor: string;

async function adminRows<T>(text: string, values: unknown[] = []): Promise<T[]> {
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

/** A context of `actor` made for `purpose`, with the places and conditions the code would give it. */
function made(
  purpose: string,
  permissions: readonly string[],
  scope: { teams?: string[]; conditions?: string[] } = {},
): Context {
  return {
    actor: {
      person: actor,
      purpose,
      permissions,
      regions: [],
      seasons: [],
      teams: scope.teams ?? [],
      conditions: scope.conditions,
    },
  };
}

const LEADER_CONDITIONS = ['assignments_published'];

/**
 * `work` as `app_rw` in `context`, after `prepare` ran as the superuser in the same transaction, which is
 * rolled back. The guard that moves a season one state at a time is switched off for the transaction.
 */
async function afterPreparing<T>(
  context: Context,
  prepare: (client: pg.ClientBase) => Promise<void>,
  work: (client: pg.ClientBase) => Promise<T>,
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

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  actor = await adminValue<string>(
    `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
     returning id::text as value`,
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('travel_details_team opens the travel of the members of the teams the context names, once the assignments are published (0056)', () => {
  const READ = `select person_id::text as person from travel_details where season_id = $1 order by 1`;
  let season: string;
  let team: string;
  let inTeam: string[];
  let elsewhere: string[];

  beforeAll(async () => {
    // A team of the seed whose members have given travel, in a season where other members have too.
    const [chosen] = await adminRows<{ season: string; team: string }>(
      `select m.season_id::text as season, m.team_id::text as team
         from team_member m
         join application a on a.person_id = m.person_id and a.season_id = m.season_id
         join travel_details t on t.application_id = a.id
        group by m.season_id, m.team_id
        order by count(*) desc, m.team_id limit 1`,
    );
    if (chosen === undefined) throw new Error('The seed gives no team whose members gave travel');
    season = chosen.season;
    team = chosen.team;
    inTeam = (
      await adminRows<{ person: string }>(
        `select t.person_id::text as person from travel_details t
          where t.season_id = $1
            and exists (select from team_member m where m.person_id = t.person_id
                         and m.season_id = t.season_id and m.team_id = $2)
          order by 1`,
        [season, team],
      )
    ).map((row) => row.person);
    elsewhere = (
      await adminRows<{ person: string }>(
        `select t.person_id::text as person from travel_details t
          where t.season_id = $1
            and not exists (select from team_member m where m.person_id = t.person_id
                             and m.season_id = t.season_id and m.team_id = $2)
          order by 1`,
        [season, team],
      )
    ).map((row) => row.person);
  }, LONG_TIMEOUT);

  const leader = (): Context =>
    made('applications.read', [], { teams: [team], conditions: LEADER_CONDITIONS });

  async function readIn(
    context: Context,
    prepare: (client: pg.ClientBase) => Promise<void>,
  ): Promise<string[]> {
    const rows = await afterPreparing(context, prepare, async (client) =>
      (await client.query<{ person: string }>(READ, [season])).rows.map((row) => row.person),
    );
    return rows;
  }

  const published = async (client: pg.ClientBase): Promise<void> => {
    await client.query(
      `insert into team_publication (season_id, published_by, announced_by) values ($1, $2, $2)
       on conflict do nothing`,
      [season, actor],
    );
  };

  test('the seed gives members of the team and of other teams who gave travel', () => {
    expect(inTeam.length).toBeGreaterThan(0);
    expect(elsewhere.length).toBeGreaterThan(0);
  });

  test("a leader's context reads the travel of the members of the team it names and of nobody else", async () => {
    const read = await readIn(leader(), published);
    expect(read).toEqual(inTeam);
    for (const other of elsewhere) expect(read).not.toContain(other);
  });

  test('the same context reads nothing while the season has no published assignments', async () => {
    const unpublished = async (client: pg.ClientBase): Promise<void> => {
      await client.query(`delete from team_publication where season_id = $1`, [season]);
    };
    expect(await readIn(leader(), unpublished)).toEqual([]);
  });

  test('a context made for another permission, or naming no team, reads none of it', async () => {
    expect(
      await readIn(
        made('applications.read_contribution', [], {
          teams: [team],
          conditions: LEADER_CONDITIONS,
        }),
        published,
      ),
    ).toEqual([]);
    expect(
      await readIn(made('applications.read', [], { conditions: LEADER_CONDITIONS }), published),
    ).toEqual([]);
  });
});

describe('expense_category_hidden takes an insert of a seasons.manage context into a draft season recorded as a clone (0056)', () => {
  const HIDE = `insert into expense_category_hidden (season_id, category_id) values ($1, $2)`;
  let clone: string;
  let notClone: string;
  let category: string;

  beforeAll(async () => {
    clone = await adminValue<string>(
      `select c.season_id::text as value from season_clone c order by c.season_id limit 1`,
    );
    notClone = await adminValue<string>(
      `select s.id::text as value from season s
        where not exists (select from season_clone c where c.season_id = s.id) order by s.id limit 1`,
    );
    category = await adminValue<string>(
      `select id::text as value from expense_category order by id limit 1`,
    );
  }, LONG_TIMEOUT);

  const manager = (): Context => made('seasons.manage', ['seasons.manage']);

  /**
   * The code of the refusal of `text` as `app_rw` in `context`, null when it passed; the transaction is
   * rolled back. The guard lets a superuser session through, so the season is put in `state` and the rows
   * of `prepare` are written beforehand as the superuser and committed, and put back after.
   */
  async function code(
    context: Context,
    state: { season: string; state: string },
    text: string,
    values: unknown[],
    hidden = false,
  ): Promise<string | null> {
    const before = await adminValue<string>(`select state as value from season where id = $1`, [
      state.season,
    ]);
    const setState = (to: string): Promise<void> =>
      withClient(database.urls.admin, (client) =>
        withContext(client, made('seasons.manage', ['seasons.manage']), async (inner) => {
          await inner.query('alter table season disable trigger season_guard');
          await inner.query(`update season set state = $2, featured = false where id = $1`, [
            state.season,
            to,
          ]);
          await inner.query('alter table season enable trigger season_guard');
        }),
      );
    await setState(state.state);
    if (hidden) await adminRows(HIDE, [state.season, category]);
    try {
      const marker = new Error('roll back');
      let answer: string | null = null;
      await withContext(app, context, async (client) => {
        try {
          await client.query(text, values);
        } catch (error) {
          answer = (error as { code?: string }).code ?? 'unknown';
        }
        throw marker;
      }).catch((error: unknown) => {
        if (error !== marker) throw error;
      });
      return answer;
    } finally {
      await adminRows(`delete from expense_category_hidden where season_id = $1`, [state.season]);
      await setState(before);
    }
  }

  test('a draft season recorded as a clone takes the insert', async () => {
    expect(
      await code(manager(), { season: clone, state: 'draft' }, HIDE, [clone, category]),
    ).toBeNull();
  });

  test('a draft season not recorded as a clone, and a clone that is no longer a draft, refuse it', async () => {
    expect(
      await code(manager(), { season: notClone, state: 'draft' }, HIDE, [notClone, category]),
    ).toBe(ROW_SECURITY);
    expect(
      await code(manager(), { season: clone, state: 'registration_open' }, HIDE, [clone, category]),
    ).toBe(ROW_SECURITY);
  });

  test('a context made for another permission refuses the insert into the clone', async () => {
    expect(
      await code(
        made('applications.read', ['applications.read']),
        { season: clone, state: 'draft' },
        HIDE,
        [clone, category],
      ),
    ).toBe(ROW_SECURITY);
  });

  test('a delete still needs budgets.set: seasons.manage is refused, budgets.set deletes', async () => {
    const remove = `delete from expense_category_hidden where season_id = $1 and category_id = $2`;
    expect(
      await code(manager(), { season: clone, state: 'draft' }, remove, [clone, category], true),
    ).toBe(ROW_SECURITY);
    expect(
      await code(
        made('budgets.set', ['budgets.set']),
        { season: clone, state: 'draft' },
        remove,
        [clone, category],
        true,
      ),
    ).toBeNull();
  });
});
