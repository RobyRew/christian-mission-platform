/**
 * What the leader of a team has on the days of the mission (0100_leader_day.sql; docs/slices/P1-22.md, 3.11, 3.13 and
 * item 8), each rule as a test of the database: the note of a day, the numbers of the team, and the health answers of
 * its people. The seed gives the featured season; each test writes the days, the state and the opening it needs as the
 * superuser, becomes a service role in a context written by hand as `withContext` writes it, and is rolled back.
 *
 * The hour of the season is chosen by its time zone: `now()` stands still in a transaction, and the zone is the one in
 * which that moment is the hour the test asks for. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 180_000;

const SEASON = '5eed0002-0000-4000-8000-000000000001';
const NORTH = '5eed0203-0021-4000-8000-000000000001';
const RIVERSIDE = '5eed0203-0021-4000-8000-000000000002';
/** The seed's people by their number, all accepted: 1 leads North, 2 assists there, 6 leads Riverside. */
const someone = (number: number): string =>
  `5eed0203-0001-4000-8000-${String(number).padStart(12, '0')}`;
const LEADER = someone(1);
const ASSISTANT = someone(2);
const HELPER = someone(4);
const OTHER_LEADER = someone(6);
const PUBLISHED = ['assignments_published'];
const NEARLY = ['season_in_preparation_or_mission'];

let database: MigratedDatabase;
/** Somebody of the office, in no season of the seed. */
let office: string;

interface Hand {
  person: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
  regions?: string[];
  teams?: string[];
  conditions?: string[];
  reason?: string;
}

const own = (person: string): Hand => ({ person });
/** The context a Team Leader reads the applications of a team in, and the one they read its health answers in. */
const applications = (person: string, team = NORTH): Hand => ({
  person,
  purpose: 'applications.read',
  teams: [team],
  conditions: PUBLISHED,
});
const medical = (person: string, team = NORTH): Hand => ({
  person,
  purpose: 'applications.read_medical',
  teams: [team],
  conditions: NEARLY,
});

async function rowsIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

async function become(client: pg.Client, hand: Hand): Promise<void> {
  await client.query('reset role');
  await client.query('set local role app_rw');
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', '', true),
            set_config('platform.purpose', $2, true), set_config('platform.permissions', $3, true),
            set_config('platform.regions', $4, true), set_config('platform.seasons', $5, true),
            set_config('platform.teams', $6, true), set_config('platform.reason', $7, true),
            set_config('platform.conditions', $8, true)`,
    [
      hand.person,
      hand.purpose ?? '',
      (hand.permissions ?? []).join(','),
      (hand.regions ?? []).join(','),
      (hand.seasons ?? []).join(','),
      (hand.teams ?? []).join(','),
      hand.reason ?? '',
      (hand.conditions ?? []).join(','),
    ],
  );
}

async function leave(client: pg.Client): Promise<void> {
  await client.query('reset role');
  await client.query(`select set_config('platform.at', '', true)`);
}

async function rolledBack<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

async function refusalOf(
  client: pg.Client,
  text: string,
  values: unknown[] = [],
): Promise<{ code?: string | undefined; constraint?: string | undefined } | null> {
  await client.query('savepoint refused');
  try {
    await client.query(text, values);
    await client.query('release savepoint refused');
    return null;
  } catch (error) {
    await client.query('rollback to savepoint refused');
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

/** The season, `day` days into its days, in `state`, where it is now `hour` o'clock. */
async function season(
  client: pg.Client,
  { day = 3, last = 10, state = 'in_mission', hour = 21 } = {},
): Promise<void> {
  await leave(client);
  await client.query('alter table season disable trigger user');
  await client.query(
    `update season s
        set time_zone = z.zone, state = $2, featured = s.featured and $2 <> 'archived',
            registration_opens_on = date '2020-01-01', registration_closes_on = date '2020-01-02',
            training_day = null, answers_on = null, contribution_due_on = null, travel_due_on = null,
            evaluation_day = null,
            starts_on = (now() at time zone z.zone)::date - $3::integer,
            ends_on = (now() at time zone z.zone)::date - $3::integer + $4::integer
       from (
         select case when h.off = 0 then 'Etc/GMT'
                     when h.off > 0 then 'Etc/GMT-' || h.off
                     else 'Etc/GMT+' || -h.off
                end as zone
           from (
             select ((w.o + 36) % 24) - 12 as off
               from (select $5::integer - extract(hour from now() at time zone 'UTC')::integer as o) w
           ) h
       ) z
      where s.id = $1`,
    [SEASON, state, day - 1, last - 1, hour],
  );
  await client.query('alter table season enable trigger user');
}

/** The teams of the season are out for everybody, or the leaders alone know theirs. */
async function out(client: pg.Client, everybody = true): Promise<void> {
  await leave(client);
  await client.query('delete from team_opening where season_id = $1', [SEASON]);
  await client.query(
    `insert into team_opening (season_id, participants, leaders, chosen_at)
     values ($1, $2, 'placed', now() - interval '1 day')`,
    [SEASON, everybody ? 'placed' : 'secret'],
  );
  await client.query('update team set opened_at = null, opened_by = null where season_id = $1', [
    SEASON,
  ]);
  await client.query(
    `select team_roles_sync(person_id, season_id) from team_member where season_id = $1`,
    [SEASON],
  );
  await step(client, true);
}

/** The roles of the teams stand, as if their people had passed the second step, or wait for it. */
async function step(client: pg.Client, passed: boolean): Promise<void> {
  await leave(client);
  await client.query('alter table role_assignment disable trigger user');
  await client.query(
    `update role_assignment set active = $1 where scope_type = 'team' and revoked_at is null`,
    [passed],
  );
  await client.query('alter table role_assignment enable trigger user');
}

const WRITE = `insert into team_day_note (team_id, day, mood, words)
               values ($1, $2, 'good', 'The older ones led the game.')`;
const CHANGE = `update team_day_note set mood = 'hard' where team_id = $1`;

/** The day a person may write the note of, as text. */
async function openDay(client: pg.Client, person: string, team = NORTH): Promise<string | null> {
  await become(client, own(person));
  const [row] = await rowsIn<{ day: string | null }>(
    client,
    'select team_day_open($1)::text as day',
    [team],
  );
  return row?.day ?? null;
}

/** Today where the season is, moved by `days`, as text. */
async function today(client: pg.Client, days = 0): Promise<string> {
  await leave(client);
  const [row] = await rowsIn<{ day: string }>(
    client,
    `select ((now() at time zone time_zone)::date + $2::integer)::text as day from season where id = $1`,
    [SEASON, days],
  );
  return row?.day ?? '';
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await withClient(database.urls.admin, async (client) => {
    const [row] = await rowsIn<{ id: string }>(
      client,
      `insert into person (given_name, family_name, source) values ('Dana', 'Example', 'staff')
       returning id::text as id`,
    );
    office = row?.id ?? '';
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('the hours of the note of a day (team_day_open)', () => {
  test.each([
    [19, null],
    [20, 0],
    [23, 0],
    [0, -1],
    [5, -1],
    [6, null],
    [12, null],
  ])('at %i o’clock the leader writes the note of the day moved by %s', (hour, moved) =>
    rolledBack(async (client) => {
      await out(client);
      await season(client, { hour });
      expect(await openDay(client, LEADER)).toBe(
        moved === null ? null : await today(client, moved),
      );
    }),
  );

  test('the first and the last day have one, the days around them none', () =>
    rolledBack(async (client) => {
      const open = async (day: number, hour: number, state = 'in_mission') => {
        await out(client);
        await season(client, { day, hour, state });
        return (await openDay(client, LEADER)) !== null;
      };
      expect(await open(0, 21, 'preparation')).toBe(false);
      expect(await open(1, 21)).toBe(true);
      expect(await open(10, 21)).toBe(true);
      expect(await open(11, 5, 'thanks')).toBe(true);
      expect(await open(11, 21, 'thanks')).toBe(false);
      expect(await open(3, 21, 'archived')).toBe(false);
    }));

  test('it is open to the leader of that team alone, and to nobody while the team is a secret', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      expect(await openDay(client, LEADER)).not.toBeNull();
      expect(await openDay(client, ASSISTANT)).toBeNull();
      expect(await openDay(client, HELPER)).toBeNull();
      expect(await openDay(client, OTHER_LEADER)).toBeNull();
      expect(await openDay(client, OTHER_LEADER, RIVERSIDE)).not.toBeNull();
      await out(client, false);
      await season(client, { day: 1 });
      expect(await openDay(client, LEADER)).toBeNull();
    }));
});

describe('the note of a day', () => {
  test('a leader writes one, and changes it that evening: who, when and which version are the database’s', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      const day = await today(client);
      await become(client, own(LEADER));
      await client.query(WRITE, [NORTH, day]);
      expect(await refusalOf(client, WRITE, [NORTH, day])).toEqual({
        code: '23505',
        constraint: 'team_day_note_once',
      });
      await client.query(CHANGE, [NORTH]);
      expect(
        await rowsIn(
          client,
          `select mood, words, version, author_id::text as author, season_id::text as season, day::text as day
             from team_day_note`,
        ),
      ).toEqual([
        {
          mood: 'hard',
          words: 'The older ones led the game.',
          version: 2,
          author: LEADER,
          season: SEASON,
          day,
        },
      ]);
    }));

  test('no other day is written, and the note of yesterday does not change after the morning', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      const closed = { code: '23514', constraint: 'team_day_closed' };
      const [day, before] = [await today(client), await today(client, -1)];
      await become(client, own(LEADER));
      expect(await refusalOf(client, WRITE, [NORTH, before])).toEqual(closed);
      await client.query(WRITE, [NORTH, day]);
      // The same moment is twelve o'clock elsewhere: the hours of the note are over.
      await season(client, { hour: 12 });
      await become(client, own(LEADER));
      expect(await refusalOf(client, CHANGE, [NORTH])).toEqual(closed);
    }));

  test('an assistant, a helper and the leader of another team neither read nor write it', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      const day = await today(client);
      await become(client, own(LEADER));
      await client.query(WRITE, [NORTH, day]);
      for (const person of [ASSISTANT, HELPER, OTHER_LEADER]) {
        await become(client, own(person));
        expect(await rowsIn(client, 'select from team_day_note')).toEqual([]);
        expect((await client.query(CHANGE, [NORTH])).rowCount).toBe(0);
        expect(await refusalOf(client, WRITE, [NORTH, day])).not.toBeNull();
        await become(client, { person, purpose: 'teams.read', teams: [NORTH, RIVERSIDE] });
        expect(await rowsIn(client, 'select from team_day_note')).toEqual([]);
      }
    }));

  test('a leader whose role waits for its second step, or was taken back, neither reads nor writes it', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      const day = await today(client);
      await become(client, own(LEADER));
      await client.query(WRITE, [NORTH, day]);
      const none = async () => {
        expect(await openDay(client, LEADER)).toBeNull();
        expect(await rowsIn(client, 'select from team_day_note')).toEqual([]);
        expect((await client.query(CHANGE, [NORTH])).rowCount).toBe(0);
        expect(await refusalOf(client, WRITE, [NORTH, day])).not.toBeNull();
      };
      await step(client, false);
      await none();
      await step(client, true);
      expect(await openDay(client, LEADER)).toBe(day);
      await leave(client);
      await client.query('alter table role_assignment disable trigger user');
      await client.query(
        `update role_assignment set revoked_at = now() where person_id = $1 and team_id = $2`,
        [LEADER, NORTH],
      );
      await client.query('alter table role_assignment enable trigger user');
      await none();
    }));

  test('whoever reads the teams of the season reads it, and writes none', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      const day = await today(client);
      await become(client, own(LEADER));
      await client.query(WRITE, [NORTH, day]);
      const read = async (hand: Omit<Hand, 'person'>) => {
        await become(client, { person: office, ...hand });
        return (await rowsIn(client, 'select from team_day_note')).length;
      };
      expect(await read({ purpose: 'teams.read', seasons: [SEASON] })).toBe(1);
      expect(await refusalOf(client, WRITE, [NORTH, day])).not.toBeNull();
      expect((await client.query(CHANGE, [NORTH])).rowCount).toBe(0);
      expect(await read({ purpose: 'teams.read', permissions: ['teams.read'] })).toBe(1);
      expect(
        await read({ purpose: 'teams.read', seasons: ['5eed0002-0000-4000-8000-0000000000ff'] }),
      ).toBe(0);
      expect(await read({ purpose: 'applications.read', seasons: [SEASON] })).toBe(0);
      expect(await read({})).toBe(0);
    }));

  test('it is in the copy of its author’s data and in the season’s, and goes with either', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      const day = await today(client);
      await become(client, own(LEADER));
      await client.query(WRITE, [NORTH, day]);
      await leave(client);
      const entities = (text: string, id: string) =>
        rowsIn<{ entity: string }>(
          client,
          `select entity from ${text} where entity = 'team_day_note'`,
          [id],
        );
      expect(await entities('lifecycle_rows($1)', LEADER)).toHaveLength(1);
      expect(await entities('lifecycle_rows($1)', ASSISTANT)).toEqual([]);
      expect(await entities('season_rows($1)', SEASON)).toHaveLength(1);
      // Both deletions remove the application of whoever wrote it, and the note goes with that.
      const [{ held } = { held: '' }] = await rowsIn<{ held: string }>(
        client,
        `select confdeltype::text as held from pg_constraint
          where conrelid = 'team_day_note'::regclass and confrelid = 'application'::regclass`,
      );
      expect(held).toBe('c');
    }));
});

describe('the numbers of a team (team_phones)', () => {
  const PHONES = 'select person::text as person, phone from team_phones($1)';

  /** Everybody of North has a number. */
  async function numbered(client: pg.Client): Promise<void> {
    await leave(client);
    await client.query(
      `insert into person_contact (person_id, email, verified_at, phone)
       select m.person_id, 'number-' || row_number() over () || '@example.test', now(), '+4072200000' || row_number() over ()
         from team_member m where m.team_id = $1
       on conflict (person_id) do update set phone = excluded.phone`,
      [NORTH],
    );
  }

  test('the leader has them from the opening to the last day of the mission, that day included', () =>
    rolledBack(async (client) => {
      const has = async (when: { day?: number; state?: string }, everybody = true) => {
        await out(client, everybody);
        await season(client, when);
        await numbered(client);
        await become(client, applications(LEADER));
        return rowsIn<{ person: string; phone: string }>(client, PHONES, [NORTH]);
      };
      const all = await has({});
      expect(all.length).toBeGreaterThan(2);
      expect(all.map((row) => row.person)).toContain(HELPER);
      expect(all.map((row) => row.person)).not.toContain(LEADER);
      expect(await has({ day: -20, state: 'preparation' })).toHaveLength(all.length);
      expect(await has({ day: 10 })).toHaveLength(all.length);
      // The office may thank everybody while the last day still runs: the days end the numbers, not the state.
      expect(await has({ day: 10, state: 'thanks' })).toHaveLength(all.length);
      expect(await has({ day: 11 })).toEqual([]);
      expect(await has({ day: 11, state: 'thanks' })).toEqual([]);
      expect(await has({ day: -20, state: 'preparation' }, false)).toEqual([]);
      expect(await has({ state: 'archived' })).toEqual([]);
    }));

  test('nobody else has them: an assistant, a helper, another leader, a delegate, a context of another kind', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      await numbered(client);
      for (const person of [ASSISTANT, HELPER, OTHER_LEADER, office]) {
        await become(client, applications(person));
        expect(await rowsIn(client, PHONES, [NORTH])).toEqual([]);
      }
      for (const hand of [
        own(LEADER),
        applications(LEADER, RIVERSIDE),
        { ...applications(LEADER), purpose: 'teams.read' },
        { ...applications(LEADER), teams: [], seasons: [SEASON] },
        { ...applications(LEADER), conditions: [...PUBLISHED, 'minors_only'] },
      ]) {
        await become(client, hand);
        expect(await rowsIn(client, PHONES, [NORTH])).toEqual([]);
      }
      await become(client, applications(OTHER_LEADER, RIVERSIDE));
      expect(await rowsIn(client, PHONES, [NORTH])).toEqual([]);
    }));

  test('a suspended person’s number is left out', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      await numbered(client);
      await client.query(
        'update person set suspended_at = now(), suspended_by = $2 where id = $1',
        [HELPER, office],
      );
      await become(client, applications(LEADER));
      const rows = await rowsIn<{ person: string }>(client, PHONES, [NORTH]);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.map((row) => row.person)).not.toContain(HELPER);
    }));
});

describe('the health answers of a team', () => {
  const PEOPLE = 'select person::text as person from team_health_people($1)';
  const ROWS = 'select application_id::text as application from application_medical';

  /** A sealed row for everybody of North and Riverside: what is in it is not read here. */
  async function answered(client: pg.Client): Promise<void> {
    await leave(client);
    await client.query('delete from application_medical');
    await client.query('alter table application_medical disable trigger user');
    await client.query('set local session_replication_role = replica');
    await client.query(
      `insert into application_medical (id, application_id, key_id, sealed, complete)
       select gen_random_uuid(), a.id, gen_random_uuid(), '\\x00', true
         from application a join team_member m on m.person_id = a.person_id and m.season_id = a.season_id
        where m.team_id = any ($1)`,
      [[NORTH, RIVERSIDE]],
    );
    await client.query('set local session_replication_role = origin');
  }

  async function opened(client: pg.Client, hand: Hand, team = NORTH): Promise<[number, number]> {
    await become(client, hand);
    return [(await rowsIn(client, PEOPLE, [team])).length, (await rowsIn(client, ROWS)).length];
  }

  test('the leader opens those of the team, in preparation and in mission, and not their own', () =>
    rolledBack(async (client) => {
      for (const state of ['preparation', 'in_mission']) {
        await out(client);
        await season(client, { state });
        await answered(client);
        const [people, rows] = await opened(client, medical(LEADER));
        expect(people).toBeGreaterThan(2);
        expect(rows).toBe(people);
        const names = await rowsIn<{ person: string }>(client, PEOPLE, [NORTH]);
        expect(names.map((row) => row.person)).toContain(HELPER);
        expect(names.map((row) => row.person)).not.toContain(LEADER);
      }
    }));

  test.each(['registration_open', 'thanks', 'archived'])('nothing is opened in %s', (state) =>
    rolledBack(async (client) => {
      await out(client);
      await season(client, { state });
      await answered(client);
      expect(await opened(client, medical(LEADER))).toEqual([0, 0]);
    }),
  );

  test('nothing is opened while the team is a secret, or to a role that waits for its second step', () =>
    rolledBack(async (client) => {
      await out(client, false);
      await season(client, { day: -20, state: 'preparation' });
      await answered(client);
      expect(await opened(client, medical(LEADER))).toEqual([0, 0]);
      await out(client);
      expect((await opened(client, medical(LEADER)))[1]).toBeGreaterThan(0);
      await step(client, false);
      expect(await opened(client, medical(LEADER))).toEqual([0, 0]);
    }));

  test('nobody else opens them: an assistant, a helper, another leader, the office, a context of another kind', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      await answered(client);
      for (const person of [ASSISTANT, HELPER, OTHER_LEADER, office]) {
        expect(await opened(client, medical(person)), person).toEqual([0, 0]);
      }
      for (const hand of [
        medical(LEADER, RIVERSIDE),
        { ...medical(LEADER), purpose: 'applications.read' },
        { ...medical(LEADER), teams: [], seasons: [SEASON] },
        { ...medical(LEADER), conditions: ['assignments_published'] },
      ]) {
        expect(await opened(client, hand)).toEqual([0, 0]);
      }
      // In their own context a leader reads their own answers, as everybody does.
      expect(await opened(client, own(LEADER))).toEqual([0, 1]);
    }));

  test('a role without the place opens nothing: an assistant’s, or a leader’s whose team is a secret', () =>
    rolledBack(async (client) => {
      const leads = async (person: string) => {
        await leave(client);
        await client.query('alter table role_assignment disable trigger user');
        await client.query(
          `insert into role_assignment (person_id, role, scope_type, team_id, active)
           values ($1, 'team_leader', 'team', $2, true) on conflict do nothing`,
          [person, NORTH],
        );
        await client.query('alter table role_assignment enable trigger user');
        return opened(client, medical(person));
      };
      await out(client);
      await season(client, { day: -20, state: 'preparation' });
      await answered(client);
      expect(await leads(ASSISTANT)).toEqual([0, 0]);
      await out(client, false);
      expect(await leads(LEADER)).toEqual([0, 0]);
    }));

  test('the office opens them as before: in a context for the season, one that leads nothing', () =>
    rolledBack(async (client) => {
      await out(client);
      await season(client);
      await answered(client);
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'director', 'org', true)`,
        [office],
      );
      const [people, rows] = await opened(client, {
        person: office,
        purpose: 'applications.read_medical',
        permissions: ['applications.read_medical'],
        conditions: ['application_submitted', 'season_not_archived'],
      });
      expect(people).toBe(0);
      expect(rows).toBeGreaterThan(5);
    }));
});
