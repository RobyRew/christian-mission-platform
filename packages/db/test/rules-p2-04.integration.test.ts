/**
 * Rules of P2-04 (docs/hardening.md, "The rules their builders named", "P2-04 — travel, contributions, the
 * T-shirt order") that the database holds: the policies and guards of `travel_details` and `contribution`
 * (0035, 0067) and the functions `contribution_list` and `tshirt_order`. The seed gives the season
 * summer-camps-2027 (registration open, twelve accepted people, seven travel details, six contributions) and
 * summer-camps-2025 (archived). Rows are written as the superuser; each question is asked as `app_rw` in a
 * context made by hand, and every statement that writes is rolled back. Names are invented.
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
let other: string;
let open: string;
let archived: string;
/** An accepted application of the open season with a travel row, and one without. */
let withTravel: { application: string; person: string };
let withoutTravel: { application: string; person: string };
/** An accepted application with a contribution row, and one without. */
let withContribution: { application: string; person: string };
let withoutContribution: { application: string; person: string };
let submitted: { application: string; person: string };

type Answer =
  | { rows: number; first?: Record<string, unknown> | undefined }
  | { code: string | undefined; constraint: string | undefined };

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

async function addPerson(givenName: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [givenName],
  );
}

/** A context of `person` made for `purpose` (none: their own), holding `permissions` for the organisation. */
function made(
  person: string,
  purpose: string | undefined,
  permissions: readonly string[],
  scope: { seasons?: string[]; regions?: string[] } = {},
): Context {
  return {
    actor: {
      person,
      purpose,
      permissions,
      regions: scope.regions ?? [],
      seasons: scope.seasons ?? [],
      teams: [],
    },
  };
}

/** The context of the person themself: made for no permission. */
function own(person: string): Context {
  return made(person, undefined, []);
}

/** A staff context made for `permission`, held for the organisation. */
function staff(person: string, permission: string): Context {
  return made(person, permission, [permission]);
}

/** A staff context made for `permission` and holding it only for the seasons named. */
function inSeasons(person: string, permission: string, seasons: string[]): Context {
  return made(person, permission, [], { seasons });
}

async function answerOf(
  work: () => Promise<{ rowCount: number | null; rows: Record<string, unknown>[] }>,
): Promise<Answer> {
  try {
    const result = await work();
    return { rows: result.rowCount ?? 0, first: result.rows[0] };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** A statement of `app_rw` in `context`, rolled back whatever it answered. */
async function tryAsApp(context: Context, text: string, values: unknown[] = []): Promise<Answer> {
  const marker = new Error('roll back');
  let answer: Answer = { rows: -1 };
  await withContext(app, context, async (client) => {
    answer = await answerOf(() => client.query(text, values));
    throw marker;
  }).catch((error: unknown) => {
    if (error !== marker) throw error;
  });
  return answer;
}

/** The rows a read of `app_rw` gives in `context`. */
async function readAsApp<T>(context: Context, text: string, values: unknown[] = []): Promise<T[]> {
  return withContext(
    app,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

/**
 * `work` as `app_rw` in `context`, after `prepare` ran as the superuser in the same transaction, which is
 * rolled back. A season guard that moves a season one state at a time is switched off for the transaction.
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

async function setSeasonState(client: pg.ClientBase, state: string): Promise<void> {
  await client.query(`update season set state = $2, featured = false where id = $1`, [open, state]);
}

async function accepted(
  filter: string,
  values: unknown[] = [],
): Promise<{ application: string; person: string }> {
  const [row] = await adminRows<{ application: string; person: string }>(
    `select a.id::text as application, a.person_id::text as person from application a
      where a.season_id = $1 and ${filter} order by a.id limit 1`,
    [open, ...values],
  );
  if (row === undefined) throw new Error(`The seed gives no application where ${filter}`);
  return row;
}

const INSERT_TRAVEL = `insert into travel_details (application_id, arrival_on, departure_on, transport, meeting)
                       values ($1, '2027-07-30', '2027-08-14', 'train', 'own_way')`;
const UPDATE_TRAVEL = `update travel_details set arrival_on = '2027-07-29' where application_id = $1`;
const INSERT_CONTRIBUTION = `insert into contribution (application_id, state) values ($1, 'paid')`;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  actor = await addPerson('Ilie');
  other = await addPerson('Oana');
  open = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  archived = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2025'`,
  );
  withTravel = await accepted(
    `a.status = 'accepted' and exists (select from travel_details t where t.application_id = a.id)`,
  );
  withoutTravel = await accepted(
    `a.status = 'accepted' and not exists (select from travel_details t where t.application_id = a.id)`,
  );
  withContribution = await accepted(
    `a.status = 'accepted' and exists (select from contribution c where c.application_id = a.id)`,
  );
  withoutContribution = await accepted(
    `a.status = 'accepted' and not exists (select from contribution c where c.application_id = a.id)`,
  );
  submitted = await accepted(`a.status = 'submitted'`);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('travel_details is written by the person alone, in a context of their own (0035 travel_details_own_*)', () => {
  test('a staff context, a context of the person made for a permission and another person insert nothing', async () => {
    const target = withoutTravel;
    expect(
      await tryAsApp(staff(actor, 'applications.read'), INSERT_TRAVEL, [target.application]),
    ).toMatchObject({
      code: ROW_SECURITY,
    });
    expect(
      await tryAsApp(staff(target.person, 'applications.read'), INSERT_TRAVEL, [
        target.application,
      ]),
    ).toMatchObject({ code: ROW_SECURITY });
    expect(
      await tryAsApp(own(withTravel.person), INSERT_TRAVEL, [target.application]),
    ).toMatchObject({
      code: ROW_SECURITY,
    });
    // The same insert by the person in a context of their own is written.
    expect(await tryAsApp(own(target.person), INSERT_TRAVEL, [target.application])).toMatchObject({
      rows: 1,
    });
  });

  test('the same holds for an update: only the person in their own context changes a row', async () => {
    const target = withTravel;
    expect(
      await tryAsApp(staff(actor, 'applications.read'), UPDATE_TRAVEL, [target.application]),
    ).toEqual({ rows: 0, first: undefined });
    expect(
      await tryAsApp(staff(target.person, 'applications.read'), UPDATE_TRAVEL, [
        target.application,
      ]),
    ).toEqual({ rows: 0, first: undefined });
    expect(await tryAsApp(own(other), UPDATE_TRAVEL, [target.application])).toEqual({
      rows: 0,
      first: undefined,
    });
    expect(await tryAsApp(own(target.person), UPDATE_TRAVEL, [target.application])).toEqual({
      rows: 1,
      first: undefined,
    });
  });
});

describe('travel_details takes an accepted application and refuses changes once the season is closed (0035 travel_details_guard)', () => {
  test('an application that is not accepted has no travel details', async () => {
    expect(await tryAsApp(own(submitted.person), INSERT_TRAVEL, [submitted.application])).toEqual({
      code: '23514',
      constraint: 'travel_details_accepted',
    });
  });

  test.each(['in_mission', 'thanks', 'archived'])(
    'a season in %s refuses an insert and an update of its travel details',
    async (state) => {
      const insert = await afterPreparing(
        own(withoutTravel.person),
        (client) => setSeasonState(client, state),
        (client) => answerOf(() => client.query(INSERT_TRAVEL, [withoutTravel.application])),
      );
      expect(insert).toEqual({ code: '23514', constraint: 'travel_details_closed' });
      const update = await afterPreparing(
        own(withTravel.person),
        (client) => setSeasonState(client, state),
        (client) => answerOf(() => client.query(UPDATE_TRAVEL, [withTravel.application])),
      );
      expect(update).toEqual({ code: '23514', constraint: 'travel_details_closed' });
    },
    LONG_TIMEOUT,
  );

  test('a season that is not yet in mission takes the same insert', async () => {
    const written = await afterPreparing(
      own(withoutTravel.person),
      (client) => setSeasonState(client, 'preparation'),
      (client) => answerOf(() => client.query(INSERT_TRAVEL, [withoutTravel.application])),
    );
    expect(written).toMatchObject({ rows: 1 });
  });
});

describe("the season and the person of travel_details and contribution are the application's (0035 guards)", () => {
  test('the columns are not granted to the statement of a context', async () => {
    const own1 = own(withoutTravel.person);
    expect(
      await tryAsApp(
        own1,
        `insert into travel_details (application_id, season_id, arrival_on, departure_on, transport, meeting)
         values ($1, $2, '2027-07-30', '2027-08-14', 'train', 'own_way')`,
        [withoutTravel.application, archived],
      ),
    ).toMatchObject({ code: ROW_SECURITY });
    expect(
      await tryAsApp(
        own(withTravel.person),
        `update travel_details set season_id = $2 where application_id = $1`,
        [withTravel.application, archived],
      ),
    ).toMatchObject({ code: ROW_SECURITY });
    expect(
      await tryAsApp(
        own(withTravel.person),
        `update travel_details set person_id = $2 where application_id = $1`,
        [withTravel.application, other],
      ),
    ).toMatchObject({ code: ROW_SECURITY });
    expect(
      await tryAsApp(
        staff(actor, 'contributions.set'),
        `insert into contribution (application_id, season_id, state) values ($1, $2, 'paid')`,
        [withoutContribution.application, archived],
      ),
    ).toMatchObject({ code: ROW_SECURITY });
  });

  test('even the superuser gets the season and the person of the application written', async () => {
    const row = await afterPreparing(
      staff(actor, 'contributions.set'),
      () => Promise.resolve(),
      async (client) => {
        await client.query('reset role');
        const result = await client.query(
          `insert into travel_details (application_id, season_id, person_id, arrival_on, departure_on, transport, meeting)
           values ($1, $2, $3, '2027-07-30', '2027-08-14', 'train', 'own_way')
           returning season_id::text as season, person_id::text as person`,
          [withoutTravel.application, archived, other],
        );
        return result.rows[0] as { season: string; person: string };
      },
    );
    expect(row).toEqual({ season: open, person: withoutTravel.person });

    const contribution = await afterPreparing(
      staff(actor, 'contributions.set'),
      () => Promise.resolve(),
      async (client) => {
        await client.query('reset role');
        const result = await client.query(
          `insert into contribution (application_id, season_id, state, set_by)
           values ($1, $2, 'paid', $3) returning season_id::text as season`,
          [withoutContribution.application, archived, other],
        );
        return result.rows[0] as { season: string };
      },
    );
    expect(contribution).toEqual({ season: open });
  });

  test('a change of the person, the season or the application of a row is refused', async () => {
    const attempts = await afterPreparing(
      staff(actor, 'contributions.set'),
      () => Promise.resolve(),
      async (client) => {
        await client.query('reset role');
        const results: Answer[] = [];
        for (const [column, value] of [
          ['person_id', other],
          ['season_id', archived],
        ] as const) {
          await client.query('savepoint attempt');
          results.push(
            await answerOf(() =>
              client.query(`update travel_details set ${column} = $2 where application_id = $1`, [
                withTravel.application,
                value,
              ]),
            ),
          );
          await client.query('rollback to savepoint attempt');
        }
        results.push(
          await answerOf(() =>
            client.query(`update contribution set season_id = $2 where application_id = $1`, [
              withContribution.application,
              archived,
            ]),
          ),
        );
        return results;
      },
    );
    expect(attempts).toEqual([
      { code: '23514', constraint: 'travel_details_guard' },
      { code: '23514', constraint: 'travel_details_guard' },
      { code: '23514', constraint: 'contribution_guard' },
    ]);
  });
});

describe('staff read travel_details only where they open the application under applications.read (0035 travel_details_staff)', () => {
  const COUNT = `select count(*)::int as n from travel_details where season_id = $1`;

  test('held for the organisation or for the season: every row; held for another season or another permission: none', async () => {
    const all = await adminValue<number>(
      `select count(*)::int as value from travel_details where season_id = $1`,
      [open],
    );
    expect(all).toBeGreaterThan(0);
    const count = async (context: Context): Promise<number | undefined> =>
      (await readAsApp<{ n: number }>(context, COUNT, [open]))[0]?.n;
    expect(await count(staff(actor, 'applications.read'))).toBe(all);
    expect(await count(inSeasons(actor, 'applications.read', [open]))).toBe(all);
    expect(await count(inSeasons(actor, 'applications.read', [archived]))).toBe(0);
    expect(await count(staff(actor, 'applications.read_contribution'))).toBe(0);
    expect(await count(staff(actor, 'contributions.set'))).toBe(0);
    expect(await count(own(actor))).toBe(0);
  });
});

describe('contribution is not set by its own person, and who set it comes from the context (0035 contribution_guard)', () => {
  test("set_by and set_at are the context's person and the moment, on an insert and on an update", async () => {
    const first = await addPerson('Prima');
    const second = await addPerson('Secunda');
    const target = withoutContribution.application;
    const written = await withContext(app, staff(first, 'contributions.set'), async (client) => {
      await client.query(INSERT_CONTRIBUTION, [target]);
      return (
        await client.query(
          `select set_by::text as set_by, set_at = now() as now from contribution where application_id = $1`,
          [target],
        )
      ).rows[0] as { set_by: string; now: boolean };
    });
    expect(written).toEqual({ set_by: first, now: true });
    try {
      const changed = await withContext(app, staff(second, 'contributions.set'), async (client) => {
        await client.query(`update contribution set state = 'waived' where application_id = $1`, [
          target,
        ]);
        return (
          await client.query(
            `select set_by::text as set_by, set_at = now() as now from contribution where application_id = $1`,
            [target],
          )
        ).rows[0] as { set_by: string; now: boolean };
      });
      expect(changed).toEqual({ set_by: second, now: true });
    } finally {
      await adminRows('delete from contribution where application_id = $1', [target]);
    }
  });
});

describe('contribution is written under contributions.set within reach, read under read_contribution, contributions.set or by its person (0035, 0067)', () => {
  test('a context made for another permission, or for another season, writes nothing; contributions.set does', async () => {
    const target = withoutContribution.application;
    for (const context of [
      staff(actor, 'applications.read_contribution'),
      staff(actor, 'applications.read'),
      inSeasons(actor, 'contributions.set', [archived]),
    ]) {
      expect(await tryAsApp(context, INSERT_CONTRIBUTION, [target])).toMatchObject({
        code: ROW_SECURITY,
      });
    }
    expect(
      await tryAsApp(staff(actor, 'contributions.set'), INSERT_CONTRIBUTION, [target]),
    ).toMatchObject({
      rows: 1,
    });
    expect(
      await tryAsApp(inSeasons(actor, 'contributions.set', [open]), INSERT_CONTRIBUTION, [target]),
    ).toMatchObject({
      rows: 1,
    });
  });

  test('a change of a contribution is the same: refused outside contributions.set, applied within it', async () => {
    const target = withContribution.application;
    const UPDATE = `update contribution set state = 'waived' where application_id = $1`;
    expect(
      await tryAsApp(staff(actor, 'applications.read_contribution'), UPDATE, [target]),
    ).toMatchObject({
      rows: 0,
    });
    expect(
      await tryAsApp(inSeasons(actor, 'contributions.set', [archived]), UPDATE, [target]),
    ).toMatchObject({
      rows: 0,
    });
    expect(await tryAsApp(staff(actor, 'contributions.set'), UPDATE, [target])).toMatchObject({
      rows: 1,
    });
  });

  test('read: the contribution permissions and the person see rows; another permission, season or person sees none', async () => {
    const READ = `select application_id::text as application from contribution where season_id = $1`;
    const total = await adminValue<number>(
      `select count(*)::int as value from contribution where season_id = $1`,
      [open],
    );
    expect(total).toBeGreaterThan(1);
    const seen = async (context: Context): Promise<string[]> =>
      (await readAsApp<{ application: string }>(context, READ, [open])).map(
        (row) => row.application,
      );
    expect(await seen(staff(actor, 'applications.read_contribution'))).toHaveLength(total);
    expect(await seen(staff(actor, 'contributions.set'))).toHaveLength(total);
    expect(await seen(inSeasons(actor, 'contributions.set', [open]))).toHaveLength(total);
    expect(await seen(staff(actor, 'applications.read'))).toEqual([]);
    expect(await seen(inSeasons(actor, 'applications.read_contribution', [archived]))).toEqual([]);
    expect(await seen(own(actor))).toEqual([]);
    expect(await seen(own(withContribution.person))).toEqual([withContribution.application]);
  });
});

describe('contribution_list gives the accepted applications in reach and nothing outside it (0035, 0067)', () => {
  const LIST = `select application::text as application, given_name, family_name, region::text as region,
                       cost_minor::text as cost_minor, state from contribution_list($1) order by application`;

  test('under read_contribution or contributions.set: each accepted application, with its state; other contexts: none', async () => {
    const held = await adminRows<{
      application: string;
      given_name: string;
      family_name: string;
      region: string | null;
      cost_minor: string | null;
      state: string;
    }>(
      `select a.id::text as application,
              coalesce(nullif(a.core ->> 'givenName', ''), p.given_name) as given_name,
              coalesce(nullif(a.core ->> 'familyName', ''), p.family_name) as family_name,
              a.region_id::text as region, k.amount_minor::text as cost_minor,
              coalesce(c.state, 'pending') as state
         from application a
         join person p on p.id = a.person_id
         left join season_cost k on k.season_id = a.season_id and k.region_id = a.region_id
         left join contribution c on c.application_id = a.id
        where a.season_id = $1 and a.status = 'accepted' order by a.id`,
      [open],
    );
    expect(held.length).toBeGreaterThan(1);
    expect(held.some((row) => row.cost_minor !== null)).toBe(true);
    expect(await readAsApp(staff(actor, 'applications.read_contribution'), LIST, [open])).toEqual(
      held,
    );
    expect(await readAsApp(inSeasons(actor, 'contributions.set', [open]), LIST, [open])).toEqual(
      held,
    );
    expect(await readAsApp(staff(actor, 'applications.read'), LIST, [open])).toEqual([]);
    expect(await readAsApp(staff(actor, 'teams.read'), LIST, [open])).toEqual([]);
    expect(await readAsApp(own(withContribution.person), LIST, [open])).toEqual([]);
    expect(
      await readAsApp(inSeasons(actor, 'contributions.set', [archived]), LIST, [open]),
    ).toEqual([]);
    // The same context reaches no application of a season it was not made for, and a submitted one is not listed.
    expect(held.some((row) => row.application === submitted.application)).toBe(false);
  });

  test('a context reaching one region gets the applications of that region only', async () => {
    const [region] = await adminRows<{ region: string }>(
      `select region_id::text as region from application
        where season_id = $1 and status = 'accepted' and region_id is not null
        group by region_id order by count(*) limit 1`,
      [open],
    );
    if (region === undefined)
      throw new Error('The seed gives no accepted application with a region');
    const all = await readAsApp<{ region: string }>(
      staff(actor, 'applications.read_contribution'),
      LIST,
      [open],
    );
    const some = await readAsApp<{ region: string }>(
      made(actor, 'applications.read_contribution', [], { regions: [region.region] }),
      LIST,
      [open],
    );
    expect(some.length).toBeGreaterThan(0);
    expect(some.length).toBeLessThan(all.length);
    expect(some.every((row) => row.region === region.region)).toBe(true);
  });
});

describe("tshirt_order gives counts under teams.read for the season; sizes outside the form's lists count as not given (0035)", () => {
  const ORDER = `select kind, size, fit, count from tshirt_order($1) order by kind, size nulls last, fit nulls last`;

  test('counts agree with the accepted applications; a context without teams.read for the season gets none', async () => {
    const adults = await adminValue<number>(
      `select count(*)::int as value from application where season_id = $1 and status = 'accepted'`,
      [open],
    );
    const children = await adminValue<number>(
      `select count(*)::int as value from dependent d join application a on a.id = d.application_id
        where a.season_id = $1 and a.status = 'accepted'`,
      [open],
    );
    expect(children).toBeGreaterThan(0);
    const total = (rows: { kind: string; count: number }[], kind: string): number =>
      rows.filter((row) => row.kind === kind).reduce((sum, row) => sum + row.count, 0);
    for (const context of [staff(actor, 'teams.read'), inSeasons(actor, 'teams.read', [open])]) {
      const rows = await readAsApp<{ kind: string; count: number }>(context, ORDER, [open]);
      expect(total(rows, 'adult')).toBe(adults);
      expect(total(rows, 'child')).toBe(children);
    }
    expect(await readAsApp(inSeasons(actor, 'teams.read', [archived]), ORDER, [open])).toEqual([]);
    expect(await readAsApp(staff(actor, 'applications.read'), ORDER, [open])).toEqual([]);
    expect(await readAsApp(own(withTravel.person), ORDER, [open])).toEqual([]);
  });

  test('a size or a cut the form does not list is counted as not given', async () => {
    const rows = await afterPreparing(
      staff(actor, 'teams.read'),
      async (client) => {
        // The guard of the application's answers is switched off for the transaction.
        await client.query('alter table application disable trigger application_guard');
        await client.query(
          `update application set core = core || '{"tshirtSize": "zz", "tshirtFit": "baggy"}'::jsonb,
                version = version + 1
            where id = $1`,
          [withTravel.application],
        );
      },
      async (client) => {
        return (await client.query(`select kind, size, fit, count from tshirt_order($1)`, [open]))
          .rows as { kind: string; size: string | null; fit: string | null; count: number }[];
      },
    );
    const adults = rows.filter((row) => row.kind === 'adult');
    expect(adults.some((row) => row.size === 'zz' || row.fit === 'baggy')).toBe(false);
    expect(adults.some((row) => row.size === null && row.fit === null && row.count >= 1)).toBe(
      true,
    );
  });
});
