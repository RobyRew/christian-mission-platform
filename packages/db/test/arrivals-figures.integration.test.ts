/**
 * Who fetches a person who arrives, and the two figures beside those of 0044 (docs/slices/P1-22.md, section 6, items 4
 * and 12; 0091_arrivals_figures.sql). The seed gives the season summer-camps-2027 with accepted people, travel details
 * and teams. Rows are written as the superuser; each question is asked as `app_rw` in a context made by hand. A
 * statement that writes is rolled back, but in the erasure, which has people of its own. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type ActorContext, type Context, withContext } from '../src/context.ts';
import { ReportError } from '../src/reports/errors.ts';
import { readReturning, readSeasonPace } from '../src/reports/statistics.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 240_000;
const READ = 'applications.read';

interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}
interface Candidate {
  person: string;
  given_name: string;
  office: boolean;
}

let database: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;

/** Somebody of the office, with no role anywhere: the contexts below say what they hold. */
let actor: string;
let open: string;
let archived: string;
/** An accepted application of the open season with travel, whose person is asked about below. */
let arrival: { application: string; person: string; region: string };
/** Another one, of somebody who is in a team and of age. */
let helper: { application: string; person: string };
let coordinator: string;

async function adminRows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function one<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await adminRows<T>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row;
}

async function addPerson(givenName: string): Promise<string> {
  const { id } = await one<{ id: string }>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff') returning id::text as id`,
    [givenName],
  );
  return id;
}

async function giveRole(person: string, role: string, season?: string): Promise<void> {
  await adminRows(
    `insert into role_assignment (person_id, role, scope_type, season_id, active) values ($1, $2, $3, $4, true)`,
    [person, role, season === undefined ? 'org' : 'season', season ?? null],
  );
}

interface Scope {
  seasons?: string[];
  regions?: string[];
}

/** A context of `person` made for `purpose`: held for the organisation, or for the seasons or regions named alone. */
function held(person: string, purpose: string, scope?: Scope): { actor: ActorContext } {
  return {
    actor: {
      person,
      purpose,
      permissions: scope === undefined ? [purpose] : [],
      regions: scope?.regions ?? [],
      seasons: scope?.seasons ?? [],
      teams: [],
    },
  };
}

/** The person's own context, made for no permission. */
function own(person: string): Context {
  return {
    actor: { person, purpose: undefined, permissions: [], regions: [], seasons: [], teams: [] },
  };
}

const ROLL_BACK = new Error('roll back');

/** `work` as `app_rw` in `context`, rolled back; a refusal of the database is the answer. */
async function tried<T>(
  context: Context,
  work: (client: pg.ClientBase) => Promise<T>,
): Promise<T | Refusal> {
  let answer: T | Refusal | undefined;
  await withContext(app, context, async (client: pg.PoolClient) => {
    try {
      answer = await work(client);
    } catch (error) {
      const { code, constraint } = error as Refusal;
      if (code === undefined) throw error;
      answer = { code, constraint };
    }
    throw ROLL_BACK;
  }).catch((error: unknown) => {
    if (error !== ROLL_BACK) throw error;
  });
  return answer as T | Refusal;
}

async function read<T>(context: Context, text: string, values: unknown[] = []): Promise<T[]> {
  return withContext(
    app,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

const SET = 'select arrival_fetch_set($1, $2, $3, $4) as version';

async function set(
  client: pg.ClientBase,
  fetcher: string | null,
  words: string | null = null,
  version = 0,
  application = arrival.application,
): Promise<number> {
  const { rows } = await client.query<{ version: number }>(SET, [
    application,
    version,
    fetcher,
    words,
  ]);
  return rows[0]?.version ?? -1;
}

/**
 * `work` as the superuser with the context's settings, then as `app_rw`: for a state of the season the guards let no
 * test step to at once. Rolled back.
 */
async function prepared<T>(
  context: Context,
  prepare: string[],
  work: (client: pg.ClientBase) => Promise<T>,
): Promise<T | Refusal> {
  let answer: T | Refusal | undefined;
  await withClient(database.urls.admin, async (client) => {
    await withContext(client, context, async (inner) => {
      await inner.query('alter table season disable trigger season_guard');
      for (const statement of prepare) await inner.query(statement);
      await inner.query('set local role app_rw');
      try {
        answer = await work(inner);
      } catch (error) {
        const { code, constraint } = error as Refusal;
        if (code === undefined) throw error;
        answer = { code, constraint };
      }
      throw ROLL_BACK;
    }).catch((error: unknown) => {
      if (error !== ROLL_BACK) throw error;
    });
  });
  return answer as T | Refusal;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 1);
  ({ id: open } = await one<{ id: string }>(
    `select id::text as id from season where slug = 'summer-camps-2027'`,
  ));
  ({ id: archived } = await one<{ id: string }>(
    `select id::text as id from season where slug = 'summer-camps-2025'`,
  ));
  const inTeam = `exists (select from team_member m where m.season_id = a.season_id and m.person_id = a.person_id)`;
  helper = await one(
    `select a.id::text as application, a.person_id::text as person from application a
      where a.season_id = $1 and a.status = 'accepted' and not a.minor and ${inTeam} order by a.id limit 1`,
    [open],
  );
  arrival = await one(
    `select a.id::text as application, a.person_id::text as person, a.region_id::text as region
       from application a join travel_details t on t.application_id = a.id
      where a.season_id = $1 and a.status = 'accepted' and a.region_id is not null and a.id <> $2
      order by a.id limit 1`,
    [open, helper.application],
  );
  actor = await addPerson('Ilie');
  coordinator = await addPerson('Corina');
  await giveRole(coordinator, 'coordinator', open);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('who may be asked to fetch a person (0091 arrival_fetch_candidates)', () => {
  const CANDIDATES = `select person::text as person, given_name, office from arrival_fetch_candidates($1)`;
  const candidates = (context: Context, season = open): Promise<Candidate[]> =>
    read<Candidate>(context, CANDIDATES, [season]);

  test('the office of the season and whoever is in a team and of age; nobody of another season, of no role and no team', async () => {
    const elsewhere = await addPerson('Petra');
    await giveRole(elsewhere, 'coordinator', archived);
    const found = await candidates(held(actor, READ));
    const ids = found.map((each) => each.person);
    expect(found.find((each) => each.person === coordinator)).toEqual({
      person: coordinator,
      given_name: 'Corina',
      office: true,
    });
    expect(ids).toContain(helper.person);
    expect(ids).not.toContain(elsewhere);
    expect(ids).not.toContain(actor);
    expect(new Set(ids).size).toBe(ids.length);
    const placed = await adminRows<{ person: string; minor: boolean }>(
      `select a.person_id::text as person, a.minor from application a
         join team_member m on m.season_id = a.season_id and m.person_id = a.person_id
        where a.season_id = $1 and a.status = 'accepted'`,
      [open],
    );
    const outside = found.filter((each) => !each.office).map((each) => each.person);
    const grown = placed.filter((each) => !each.minor).map((each) => each.person);
    expect(grown).toEqual(expect.arrayContaining(outside));
  });

  test('somebody under age and somebody suspended are not asked', async () => {
    const names = async (statement: string): Promise<string[]> => {
      const answer = await prepared(held(actor, READ), [statement], async (client) =>
        (await client.query<Candidate>(CANDIDATES, [open])).rows.map((row) => row.person),
      );
      if (!Array.isArray(answer)) throw new Error(`Refused with ${String(answer.code)}`);
      return answer;
    };
    expect(await names('select 1')).toContain(helper.person);
    await adminRows('alter table application disable trigger user');
    try {
      expect(
        await names(`update application set minor = true where id = '${helper.application}'`),
      ).not.toContain(helper.person);
    } finally {
      await adminRows('alter table application enable trigger user');
    }
    expect(
      await names(
        `update person set suspended_at = now(), suspended_by = '${actor}' where id = '${helper.person}'`,
      ),
    ).not.toContain(helper.person);
  });

  test('nothing in a context made for something else, for another season, or for no permission', async () => {
    expect(await candidates(held(actor, 'campaigns.send'))).toEqual([]);
    expect(await candidates(held(actor, READ, { seasons: [archived] }))).toEqual([]);
    expect(await candidates(own(actor))).toEqual([]);
    expect((await candidates(held(actor, READ, { seasons: [open] }))).length).toBeGreaterThan(0);
  });

  test('says of nobody which team they are in or that they lead one', async () => {
    const [row] = await read<Record<string, unknown>>(
      held(actor, READ),
      'select * from arrival_fetch_candidates($1) limit 1',
      [open],
    );
    expect(Object.keys(row ?? {}).sort()).toEqual([
      'family_name',
      'given_name',
      'office',
      'person',
    ]);
  });
});

describe('setting who fetches a person (0091 arrival_fetch_set)', () => {
  const FETCHERS = `select person::text as person, given_name, words, set_at = now() as now, version
                      from arrival_fetchers($1) where application = $2`;

  test('one of the office, one of a team, a name in words and nobody, each counted; the travel itself stands', async () => {
    const TRAVEL = `select version, updated_at::text as updated_at from travel_details where application_id = $1`;
    const answer = await tried(held(actor, READ), async (client) => {
      const before = (await client.query(TRAVEL, [arrival.application])).rows[0] as unknown;
      const seen: unknown[] = [];
      for (const [fetcher, words] of [
        [coordinator, null],
        [helper.person, null],
        [null, 'Pavel from the host'],
        [null, null],
      ] as const) {
        const version = await set(client, fetcher, words, seen.length);
        expect(version).toBe(seen.length + 1);
        seen.push((await client.query(FETCHERS, [open, arrival.application])).rows[0]);
      }
      expect((await client.query(TRAVEL, [arrival.application])).rows[0]).toEqual(before);
      return seen;
    });
    expect(answer).toEqual([
      { person: coordinator, given_name: 'Corina', words: null, now: true, version: 1 },
      expect.objectContaining({ person: helper.person, words: null, version: 2 }),
      { person: null, given_name: null, words: 'Pavel from the host', now: true, version: 3 },
      { person: null, given_name: null, words: null, now: null, version: 4 },
    ]);
  });

  test('who set it and when are the context and the moment', async () => {
    const answer = await prepared(held(actor, READ), [], async (client) => {
      await set(client, coordinator);
      await client.query('reset role');
      const { rows } = await client.query<{ by: string; now: boolean }>(
        `select fetch_set_by::text as by, fetch_set_at = now() as now from travel_details where application_id = $1`,
        [arrival.application],
      );
      return rows[0];
    });
    expect(answer).toEqual({ by: actor, now: true });
  });

  test('refused: a version that is not the one that stands, somebody who is no candidate, a person and a name at once, a name of two lines', async () => {
    const stranger = await addPerson('Vlad');
    const attempt = (
      ...given: Parameters<typeof set> extends [unknown, ...infer Rest] ? Rest : []
    ) => tried(held(actor, READ), (client) => set(client, ...given));
    expect(await attempt(coordinator, null, 3)).toEqual({
      code: '23514',
      constraint: 'travel_details_fetch_stale',
    });
    expect(await attempt(stranger)).toEqual({
      code: '23514',
      constraint: 'travel_details_fetch_who',
    });
    expect(await attempt(coordinator, 'Pavel')).toEqual({
      code: '23514',
      constraint: 'travel_details_fetcher_one',
    });
    expect(await attempt(null, 'a\nb')).toMatchObject({ code: '23514' });
  });

  test('nobody fetches themself, though they are in a team', async () => {
    const travels = `insert into travel_details (application_id, arrival_on, departure_on, transport, meeting)
      values ('${helper.application}', '2027-07-30', '2027-08-14', 'train', 'pickup')
      on conflict (application_id) do nothing`;
    expect(
      await prepared(held(actor, READ), [travels], (client) =>
        set(client, helper.person, null, 0, helper.application),
      ),
    ).toEqual({ code: '23514', constraint: 'travel_details_fetch_who' });
  });

  test('only in a context made for applications.read that reaches the application', async () => {
    const refused = { code: '23503', constraint: 'travel_details_application' };
    const attempt = (context: Context) => tried(context, (client) => set(client, coordinator));
    for (const context of [
      own(actor),
      own(arrival.person),
      held(actor, 'campaigns.send'),
      held(actor, 'applications.decide'),
      held(actor, READ, { seasons: [archived] }),
      held(actor, READ, { regions: ['5eed0002-0000-4000-8000-0000000000ff'] }),
      // Held for the organisation, and the context made for something else: it reads, and sets nothing.
      { actor: { ...held(actor, 'campaigns.send').actor, permissions: ['campaigns.send', READ] } },
    ] as Context[]) {
      expect(await attempt(context)).toEqual(refused);
    }
    expect(await attempt(held(actor, READ, { seasons: [open] }))).toBe(1);
    expect(await attempt(held(actor, READ, { regions: [arrival.region] }))).toBe(1);
  });

  test('a season in mission still takes it; an archived one does not, and nobody is always taken', async () => {
    const state = (name: string) =>
      `update season set state = '${name}', featured = false where id = '${open}'`;
    const stands = `update travel_details set fetcher_name = 'Pavel' where application_id = '${arrival.application}'`;
    const attempt = (prepare: string[], fetcher: string | null, version: number) =>
      prepared(held(actor, READ), prepare, (client) => set(client, fetcher, null, version));
    expect(await attempt([state('in_mission')], coordinator, 0)).toBe(1);
    expect(await attempt([state('archived')], coordinator, 0)).toEqual({
      code: '23514',
      constraint: 'travel_details_fetch_archived',
    });
    expect(await attempt([stands, state('archived')], null, 1)).toBe(2);
  });

  test('the same driver named again is a change: whoever reads learns that they know of the journey as it is now', async () => {
    const before = [
      `update travel_details set fetcher_id = '${coordinator}' where application_id = '${arrival.application}'`,
      'alter table travel_details disable trigger user',
      `update travel_details set fetch_set_at = now() - interval '2 days', updated_at = now() - interval '1 day'
        where application_id = '${arrival.application}'`,
      'alter table travel_details enable trigger user',
      'alter table travel_details enable always trigger travel_details_guard',
    ];
    const answer = await prepared(held(actor, READ), before, async (client) => {
      const stood = (await client.query(FETCHERS, [open, arrival.application])).rows[0] as unknown;
      await set(client, coordinator, null, 1);
      return [
        stood,
        (await client.query(FETCHERS, [open, arrival.application])).rows[0] as unknown,
      ];
    });
    expect(answer).toEqual([
      expect.objectContaining({ person: coordinator, now: false, version: 1 }),
      expect.objectContaining({ person: coordinator, now: true, version: 2 }),
    ]);
  });

  test("a driver chosen before the person's own change is not set for the journey that came of it", async () => {
    const changed = `update travel_details set arrival_time = '05:55', version = version + 1
      where application_id = '${arrival.application}'`;
    const attempt = (version: number) =>
      prepared(held(actor, READ), [changed], (client) => set(client, coordinator, null, version));
    expect(await attempt(0)).toEqual({ code: '23514', constraint: 'travel_details_fetch_stale' });
    expect(await attempt(1)).toBe(2);
  });

  test('whoever fetches now may be named again from a region that does not reach them, and nobody else of theirs', async () => {
    const elsewhere = [
      'alter table application disable trigger user',
      `update application set region_id = (select id from region where id <> '${arrival.region}' limit 1)
        where id = '${helper.application}'`,
      'alter table application enable trigger user',
    ];
    const fetches = `update travel_details set fetcher_id = '${helper.person}' where application_id = '${arrival.application}'`;
    const attempt = (prepare: string[], version: number) =>
      prepared(held(actor, READ, { regions: [arrival.region] }), prepare, (client) =>
        set(client, helper.person, null, version),
      );
    expect(await attempt(elsewhere, 0)).toEqual({
      code: '23514',
      constraint: 'travel_details_fetch_who',
    });
    expect(await attempt([...elsewhere, fetches], 1)).toBe(2);
  });

  test("the person's own change is told from the office's: its moment moves, and only then", async () => {
    const answer = await prepared(own(arrival.person), [], async (client) => {
      await client.query('reset role');
      await client.query(
        `update travel_details set fetcher_name = 'Pavel' where application_id = $1`,
        [arrival.application],
      );
      const moved = `select updated_at = now() as moved, fetcher_name as name from travel_details where application_id = $1`;
      const office = (await client.query(moved, [arrival.application])).rows[0] as unknown;
      await client.query('set local role app_rw');
      await client.query(
        `update travel_details set arrival_time = '05:55', version = version + 1 where application_id = $1`,
        [arrival.application],
      );
      await client.query('reset role');
      return [office, (await client.query(moved, [arrival.application])).rows[0] as unknown];
    });
    expect(answer).toEqual([
      { moved: false, name: 'Pavel' },
      { moved: true, name: 'Pavel' },
    ]);
  });
});

describe('what each reader gets (0091)', () => {
  test('the columns are not read or written past the functions, by the person or by staff', async () => {
    for (const context of [own(arrival.person), held(actor, READ)]) {
      for (const column of ['fetcher_id', 'fetcher_name', 'fetch_set_by', 'fetch_set_at']) {
        expect(
          await tried(context, (client) => client.query(`select ${column} from travel_details`)),
        ).toMatchObject({ code: '42501' });
      }
      expect(
        await tried(context, (client) =>
          client.query(`update travel_details set fetcher_name = 'Pavel'`),
        ),
      ).toMatchObject({ code: '42501' });
    }
  });

  test('the person who arrives gets a name alone, and nobody else gets it', async () => {
    const mine = 'select * from own_arrival_fetchers()';
    const given = `update travel_details set fetcher_id = '${coordinator}' where application_id = '${arrival.application}'`;
    const asked = async (context: Context) =>
      prepared(context, [given], async (client) => (await client.query(mine)).rows as unknown[]);
    expect(await asked(own(arrival.person))).toEqual([
      { application: arrival.application, name: 'Corina Example' },
    ]);
    expect(await asked(own(helper.person))).toEqual([]);
    expect(await asked(held(arrival.person, READ))).toEqual([]);
    expect(await read(own(arrival.person), mine)).toEqual([]);
  });

  test('a driver of a team has no name for the person while that team is a secret, whichever team it is', async () => {
    const name = async (...before: string[]): Promise<unknown> =>
      prepared(
        own(arrival.person),
        [
          `update travel_details set fetcher_id = '${helper.person}' where application_id = '${arrival.application}'`,
          ...before,
        ],
        async (client) =>
          (await client.query<{ name: string | null }>('select name from own_arrival_fetchers()'))
            .rows,
      );
    const secret = `delete from team_opening where season_id = '${open}'`;
    const placed = `insert into team_opening (season_id, participants, leaders) values ('${open}', 'placed', 'placed')`;
    expect(await name(secret)).toEqual([{ name: null }]);
    expect(await name(secret, placed)).toEqual([
      { name: expect.stringContaining('Example') as string },
    ]);
    // Somebody of the office is of no team for the person who arrives.
    expect(
      await name(
        secret,
        `insert into role_assignment (person_id, role, scope_type, season_id, active) values ('${helper.person}', 'coordinator', 'season', '${open}', true)`,
      ),
    ).toEqual([{ name: expect.stringContaining('Example') as string }]);
  });

  test('a driver who left their team or was suspended since fetches nobody, for the office and for the person', async () => {
    const fetches = `update travel_details set fetcher_id = '${helper.person}' where application_id = '${arrival.application}'`;
    const asked = async (since: string): Promise<unknown[]> => {
      const office = await prepared(
        held(actor, READ),
        [fetches, since],
        async (client) =>
          (
            await client.query<{ person: string | null; given_name: string | null }>(
              'select person::text as person, given_name, version from arrival_fetchers($1) where application = $2',
              [open, arrival.application],
            )
          ).rows[0],
      );
      const person = await prepared(own(arrival.person), [fetches, since], async (client) =>
        Number((await client.query('select * from own_arrival_fetchers()')).rowCount),
      );
      return [office, person];
    };
    expect(await asked('select 1')).toEqual([
      expect.objectContaining({ person: helper.person, version: 1 }),
      1,
    ]);
    const nobody = [{ person: null, given_name: null, version: 1 }, 0];
    for (const since of [
      `delete from team_member where person_id = '${helper.person}' and season_id = '${open}'`,
      `update person set suspended_at = now(), suspended_by = '${actor}' where id = '${helper.person}'`,
    ]) {
      expect(await asked(since)).toEqual(nobody);
    }
  });

  test('who may fetch at all is asked by the functions alone', async () => {
    expect(
      await tried(held(actor, READ), (client) =>
        client.query('select * from arrival_drivers($1)', [open]),
      ),
    ).toMatchObject({ code: '42501' });
  });

  test('staff read who fetches the people of the applications they reach', async () => {
    const count = async (context: Context): Promise<number> =>
      (await read(context, 'select application from arrival_fetchers($1)', [open])).length;
    const all = await count(held(actor, READ));
    expect(all).toBeGreaterThan(1);
    expect(await count(held(actor, READ, { seasons: [open] }))).toBe(all);
    const region = await count(held(actor, READ, { regions: [arrival.region] }));
    expect(region).toBeGreaterThan(0);
    const { n } = await one<{ n: number }>(
      `select count(*)::integer as n from travel_details t join application a on a.id = t.application_id
        where t.season_id = $1 and a.region_id = $2`,
      [open, arrival.region],
    );
    expect(region).toBe(n);
    expect(await count(held(actor, 'campaigns.send'))).toBe(0);
    expect(await count(own(actor))).toBe(0);
  });
});

describe('an erased person fetches nobody (0091 travel_fetch_forget)', () => {
  test('the reference to them is cleared, as whoever fetches and as whoever set it; the travel stands', async () => {
    const gone = await addPerson('Grigore');
    const [first, second] = await adminRows<{ id: string }>(
      `select application_id::text as id from travel_details where season_id = $1 order by 1 limit 2`,
      [open],
    );
    await adminRows('update travel_details set fetcher_id = $1 where application_id = $2', [
      gone,
      first?.id,
    ]);
    await adminRows(`update travel_details set fetcher_name = 'Pavel' where application_id = $1`, [
      second?.id,
    ]);
    await adminRows('update travel_details set fetch_set_by = $1 where application_id = $2', [
      gone,
      second?.id,
    ]);
    await adminRows('insert into erasure (person_id, decided_by) values ($1, $2)', [gone, actor]);
    await withContext(worker, { system: 'retention' }, (client) =>
      client.query('select * from erasure_carry_out()'),
    );
    expect(
      await adminRows(
        `select application_id::text as id, fetcher_id as person, fetcher_name as words, fetch_set_by as by,
                fetch_version as version
           from travel_details where application_id = any ($1::uuid[]) order by 1`,
        [[first?.id, second?.id]],
      ),
    ).toEqual([
      { id: first?.id, person: null, words: null, by: null, version: 2 },
      { id: second?.id, person: null, words: 'Pavel', by: null, version: 1 },
    ]);
  });
});

describe('the figures of 0091 count what the ones of 0044 count', () => {
  const STATISTICS = 'statistics.people';
  const RETURNING = 'select returnee, total from application_returning($1) order by returnee';
  const WITHIN = 'select application_sent_within($1, $2) as total';

  test('how many come for the first time, of the applications sent and reached', async () => {
    const expected = (where = ''): Promise<{ returnee: boolean; total: number }[]> =>
      adminRows(
        `select returnee, count(*)::integer as total from application
          where season_id = $1 and submitted_at is not null ${where} group by 1 order by 1`,
        [open],
      );
    const every = await expected();
    expect(every.length).toBeGreaterThan(0);
    expect(await read(held(actor, STATISTICS), RETURNING, [open])).toEqual(every);
    expect(
      await read(held(actor, STATISTICS, { regions: [arrival.region] }), RETURNING, [open]),
    ).toEqual(await expected(`and region_id = '${arrival.region}'`));
    for (const context of [
      held(actor, READ),
      own(actor),
      held(actor, STATISTICS, { seasons: [archived] }),
    ]) {
      expect(await read(context, RETURNING, [open])).toEqual([]);
      expect(await read(context, WITHIN, [open, 4000])).toEqual([{ total: 0 }]);
    }
  });

  test('a season up to a day after its registration opened, that day included', async () => {
    const days = await adminRows<{ day: number }>(
      `select (a.submitted_at at time zone 'UTC')::date - s.registration_opens_on as day
         from application a join season s on s.id = a.season_id
        where a.season_id = $1 and a.submitted_at is not null order by 1`,
      [open],
    );
    const last = days.at(-1)?.day ?? 0;
    const total = async (day: number): Promise<number | undefined> =>
      (await read<{ total: number }>(held(actor, STATISTICS), WITHIN, [open, day]))[0]?.total;
    expect(await total(last)).toBe(days.length);
    expect(await total(last - 1)).toBe(days.filter((each) => each.day < last).length);
    expect(await total(-4000)).toBe(0);
  });

  test('the readers of the page: both groups with 0 where nobody is, and a season beside the one before of its kind', async () => {
    const STAFF = held(actor, STATISTICS);
    const counted = await read<{ returnee: boolean; total: number }>(STAFF, RETURNING, [open]);
    const of = (returnee: boolean) => counted.find((row) => row.returnee === returnee)?.total ?? 0;
    expect(await withContext(app, STAFF, (client) => readReturning(client, open))).toEqual({
      first: of(false),
      before: of(true),
    });
    expect(await withContext(app, own(actor), (client) => readReturning(client, open))).toEqual({
      first: 0,
      before: 0,
    });

    // A season before it, of the same kind, whose one application was sent 10 days after its registration opened.
    const { opens } = await one<{ opens: string }>(
      `select registration_opens_on::text as opens from season where id = $1`,
      [open],
    );
    const paceOn = (day: number, context: Context = STAFF, kind = 'mission') =>
      prepared(
        context,
        [
          `insert into season (slug, name, kind, time_zone, state, starts_on, ends_on, registration_opens_on)
           select 'before-it', '{"en": "Before It"}', '${kind}', time_zone, 'archived', starts_on - 364,
                  ends_on - 364, registration_opens_on - 364
             from season where id = '${open}'`,
          'alter table application disable trigger user',
          `update application set season_id = (select id from season where slug = 'before-it'),
                  submitted_at = (select (registration_opens_on - 364 + 10)::timestamp at time zone 'UTC' from season where id = '${open}')
            where id = '${arrival.application}'`,
        ],
        (client) =>
          readSeasonPace(
            client,
            open,
            new Date(Date.parse(`${opens}T00:00:00Z`) + day * 86_400_000),
          ),
      );
    const pace = await paceOn(9);
    if ('code' in pace) throw new Error(`refused: ${String(pace.code)}`);
    expect(pace.opens).toBe(opens);
    expect(pace.weeks.reduce((sum, count) => sum + count, 0)).toBe(of(false) + of(true) - 1);
    expect(pace.before).toMatchObject({ name: { en: 'Before It' }, weeks: [0, 1], sameDay: 0 });
    expect(await paceOn(10)).toMatchObject({ before: { sameDay: 1 } });
    // Of another kind it is no season to stand beside, nor for whoever reaches the one season alone.
    expect(await paceOn(10, STAFF, 'event')).not.toMatchObject({
      before: { name: { en: 'Before It' } },
    });
    expect(await paceOn(10, held(actor, STATISTICS, { seasons: [open] }))).toMatchObject({
      before: null,
    });
    await expect(
      withContext(app, STAFF, (client) => readSeasonPace(client, actor, new Date())),
    ).rejects.toThrow(ReportError);
  });
});
