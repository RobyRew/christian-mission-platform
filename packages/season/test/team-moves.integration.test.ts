/**
 * Moving people between the teams of a season (docs/slices/P1-23.md, section 8; 0093_team_places.sql;
 * src/teams/move.ts): one act for one or many, who stays and why, who is told, one Undo for the whole of it, and the
 * number of places a team may say. Each question runs on one connection as the superuser, which writes what it needs
 * outside any context, then becomes `app_rw` with a context as `withContext` writes it; everything is rolled back after.
 * Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { readBoard } from '../src/teams/board.ts';
import { TeamError } from '../src/teams/errors.ts';
import { readTeam as readTeamValues } from '../src/teams/input.ts';
import { MOST_MOVED, type MoveItem, movePeople, readMove, undoPeople } from '../src/teams/move.ts';
import { addTeam, listTeams, readTeam, saveTeam } from '../src/teams/teams.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let season: string;
let north: string;
let riverside: string;
let hill: string;
let lakeside: string;
let actor: string;
let other: string;
/** Accepted people in no team, adults. */
let free: string[] = [];

async function become(
  client: pg.Client,
  person: string,
  permission = 'teams.manage',
): Promise<void> {
  await client.query('reset role');
  await client.query('set local role app_rw');
  await client.query(
    `select set_config('platform.at', now()::text, true),
            set_config('platform.person', $1, true), set_config('platform.system', '', true),
            set_config('platform.purpose', $2, true), set_config('platform.permissions', '', true),
            set_config('platform.regions', '', true), set_config('platform.seasons', $3, true),
            set_config('platform.teams', '', true), set_config('platform.reason', '', true),
            set_config('platform.conditions', '', true)`,
    [person, permission, season],
  );
}

async function leave(client: pg.Client): Promise<void> {
  await client.query('reset role');
  await client.query(
    `select set_config('platform.at', '', true), set_config('platform.person', '', true),
            set_config('platform.purpose', '', true), set_config('platform.seasons', '', true)`,
  );
}

/** Runs in one transaction that is rolled back; `setup` as the superuser, `work` as the actor under `teams.manage`. */
async function rolledBack<T>(
  setup: (client: pg.Client) => Promise<unknown>,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await setup(client);
      await become(client, actor);
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

/** Runs `write` with the guards of a table off, for what they would not let a test put there. */
async function unguarded(
  client: pg.Client,
  table: 'application' | 'season' | 'cash_advance',
  write: string,
  values: unknown[],
): Promise<void> {
  await client.query(`alter table ${table} disable trigger user`);
  await client.query(write, values);
  await client.query(`alter table ${table} enable trigger user`);
}

/** Makes an accepted person sixteen, for whom no parent has agreed. */
const sixteen = (client: pg.Client, person: string): Promise<void> =>
  unguarded(
    client,
    'application',
    `update application set core = jsonb_set(core, '{birthDate}', to_jsonb((
       select (starts_on - interval '16 years 2 months')::date::text from season where id = $1)))
      where season_id = $1 and person_id = $2`,
    [season, person],
  );

const nothing = (): Promise<unknown> => Promise.resolve();

/** Reads or writes as the superuser inside the transaction, and comes back to the actor. */
async function asOwner<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  await leave(client);
  const { rows } = await client.query(text, values);
  await become(client, actor);
  return rows as T[];
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const [row] = (await client.query(text, values)).rows as { value: T }[];
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

async function refusedWith(work: Promise<unknown>): Promise<TeamError | undefined> {
  try {
    await work;
    return undefined;
  } catch (error) {
    if (error instanceof TeamError) return error;
    throw error;
  }
}

interface Row {
  team: string;
  function: string;
  opened: boolean;
  how: string | null;
  notified: string | null;
  updated: string;
  placed: string | null;
}

async function placeOf(client: pg.Client, person: string): Promise<Row | undefined> {
  const [row] = await asOwner<Row>(
    client,
    `select team_id::text as team, function, opened_at is not null as opened, opened_how as how,
            notified_at::text as notified, updated_at::text as updated, placed_by::text as placed
       from team_member where season_id = $1 and person_id = $2`,
    [season, person],
  );
  return row;
}

const freePerson = (index: number): string => {
  const person = free[index];
  if (person === undefined) throw new Error('The seed gives too few accepted adults in no team');
  return person;
};

/** What became of each person of an act, by person. */
async function outcomes(client: pg.Client, act: string): Promise<Record<string, string>> {
  const move = await readMove(client, act);
  return Object.fromEntries((move?.people ?? []).map((each) => [each.person, each.outcome]));
}

const go = (
  client: pg.Client,
  items: readonly MoveItem[],
  team: string | null,
  fn?: 'leader' | 'helper',
): Promise<string> => movePeople(client, { season, team, function: fn, items });

/** A member of a team of the seed with this function. */
async function memberOf(client: pg.Client, team: string, fn: string): Promise<string> {
  const [row] = await asOwner<{ person: string }>(
    client,
    `select person_id::text as person from team_member where team_id = $1 and function = $2 order by id limit 1`,
    [team, fn],
  );
  if (row === undefined) throw new Error(`The seed gives no ${fn} in that team`);
  return row.person;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  season = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  const teamNamed = (name: string): Promise<string> =>
    adminValue<string>(`select id::text as value from team where season_id = $1 and name = $2`, [
      season,
      name,
    ]);
  north = await teamNamed('Example Village North');
  riverside = await teamNamed('Example Riverside');
  hill = await teamNamed('Example Hill');
  lakeside = await adminValue<string>(
    `select id::text as value from location where name = 'Example Lakeside'`,
  );
  free = await adminValue<string[]>(
    `select array_agg(a.person_id::text order by a.person_id) as value from application a
      where a.season_id = $1 and a.status = 'accepted' and not a.minor
        and not exists (select from team_member m where m.season_id = a.season_id and m.person_id = a.person_id)`,
    [season],
  );
  const added = `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
                 returning id::text as value`;
  actor = await adminValue<string>(added, ['Ilie']);
  other = await adminValue<string>(added, ['Ana']);
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('several people in one act', () => {
  test('whoever can go is moved, and the others stay with their reason', () =>
    rolledBack(
      async (client) => {
        // One accepted person becomes sixteen, one goes back to waiting, one is whoever presses.
        await sixteen(client, freePerson(1));
        await unguarded(
          client,
          'application',
          `update application set status = 'waitlisted' where season_id = $1 and person_id = $2`,
          [season, freePerson(2)],
        );
      },
      async (client) => {
        await become(client, freePerson(3));
        const act = await go(
          client,
          [0, 1, 2, 3].map((index) => ({ person: freePerson(index) })),
          hill,
        );
        expect(await outcomes(client, act)).toEqual({
          [freePerson(0)]: 'moved',
          [freePerson(1)]: 'consent',
          [freePerson(2)]: 'candidate',
          [freePerson(3)]: 'self',
        });
        // Whoever is not accepted has no name on the page of the teams.
        const waiting = (await readMove(client, act))?.people.find(
          (each) => each.person === freePerson(2),
        );
        expect(waiting?.givenName).toBeNull();
        expect(await placeOf(client, freePerson(0))).toMatchObject({
          team: hill,
          function: 'helper',
          placed: freePerson(3),
        });
        for (const index of [1, 2, 3]) {
          expect(await placeOf(client, freePerson(index))).toBeUndefined();
        }
      },
    ));

  test('an application names its person, and one of nobody here names nobody', () =>
    rolledBack(nothing, async (client) => {
      const [row] = await asOwner<{ id: string }>(
        client,
        'select id::text as id from application where season_id = $1 and person_id = $2',
        [season, freePerson(0)],
      );
      const act = await go(client, [{ application: row?.id ?? '' }], hill, 'leader');
      expect(await placeOf(client, freePerson(0))).toMatchObject({
        team: hill,
        function: 'leader',
      });
      expect((await readMove(client, act))?.people[0]?.application).toBe(row?.id);
      const none = '0b8f3f3a-6f0e-4a57-9f55-0d5c8a3d2b11';
      expect((await refusedWith(go(client, [{ application: none }], hill)))?.code).toBe(
        'not_found',
      );
    }));

  test('a team another person chose meanwhile is not run over', () =>
    rolledBack(nothing, async (client) => {
      const person = freePerson(0);
      await go(client, [{ person }], riverside);
      const act = await go(client, [{ person, seen: null }], hill);
      const [read] = (await readMove(client, act))?.people ?? [];
      expect(read).toMatchObject({ outcome: 'changed', from: { id: riverside } });
      expect((await placeOf(client, person))?.team).toBe(riverside);
      // Seen where they are now, they go.
      const again = await go(client, [{ person, seen: riverside }], hill);
      expect(await outcomes(client, again)).toEqual({ [person]: 'moved' });
    }));

  test('without a function whoever has a team keeps theirs, and the same place twice is no change', () =>
    rolledBack(nothing, async (client) => {
      const person = freePerson(0);
      await go(client, [{ person }], hill, 'leader');
      await go(client, [{ person }], riverside);
      expect(await placeOf(client, person)).toMatchObject({ team: riverside, function: 'leader' });
      // With another person beside them, for the same press twice is one act (team-moves-together.integration.test.ts).
      const act = await go(client, [{ person }, { person: freePerson(1) }], riverside);
      expect(await outcomes(client, act)).toEqual({
        [person]: 'same',
        [freePerson(1)]: 'moved',
      });
    }));

  test('a full team takes one more', () =>
    rolledBack(
      (client) => client.query('update team set places = 1 where id = $1', [hill]),
      async (client) => {
        const act = await go(client, [{ person: freePerson(0) }, { person: freePerson(1) }], hill);
        expect(Object.values(await outcomes(client, act))).toEqual(['moved', 'moved']);
      },
    ));

  test('takes a hundred at once, and of more says that they are too many and moves nobody', () =>
    rolledBack(nothing, async (client) => {
      const items = Array.from({ length: MOST_MOVED + 1 }, () => ({ person: freePerson(0) }));
      const refused = await refusedWith(go(client, items, hill));
      expect(refused).toMatchObject({ code: 'invalid', fields: ['most'] });
      expect(await placeOf(client, freePerson(0))).toBeUndefined();
    }));

  test('needs teams.manage of the season, a team of it, somebody, and a season that goes on', () =>
    rolledBack(nothing, async (client) => {
      const items = [{ person: freePerson(0) }];
      expect((await refusedWith(go(client, [], hill)))?.code).toBe('invalid');
      await client.query('savepoint asked');
      expect(
        (await refusedWith(go(client, items, '0b8f3f3a-6f0e-4a57-9f55-0d5c8a3d2b11')))?.code,
      ).toBe('not_found');
      await client.query('rollback to savepoint asked');
      await become(client, actor, 'teams.read');
      expect((await refusedWith(go(client, items, hill)))?.code).toBe('not_found');
      await client.query('rollback to savepoint asked');
      await leave(client);
      await unguarded(
        client,
        'season',
        `update season set state = 'archived', featured = false where id = $1`,
        [season],
      );
      await become(client, actor);
      expect((await refusedWith(go(client, items, hill)))?.code).toBe('archived');
    }));

  test('no service role reads what is kept of a move', () =>
    rolledBack(nothing, async (client) => {
      for (const table of ['team_act', 'team_act_person']) {
        await client.query('savepoint asked');
        await expect(client.query(`select from ${table}`)).rejects.toMatchObject({ code: '42501' });
        await client.query('rollback to savepoint asked');
      }
    }));
});

describe('who is told', () => {
  test('whoever knew their team is told, whoever did not is moved without a word', () =>
    rolledBack(nothing, async (client) => {
      const knows = await memberOf(client, north, 'helper');
      await asOwner(
        client,
        `update team_member set opened_at = now(), opened_how = 'pressed', notified_at = now() - interval '1 day'
          where season_id = $1 and person_id = $2`,
        [season, knows],
      );
      const act = await go(client, [{ person: knows }], hill);
      const [read] = (await readMove(client, act))?.people ?? [];
      expect(read).toMatchObject({ outcome: 'moved', told: true, knew: true });
      expect(await placeOf(client, knows)).toMatchObject({ opened: false, notified: null });

      const [quiet] = await asOwner<{ person: string }>(
        client,
        `update team_member set opened_at = null, opened_how = null, notified_at = now()
          where id = (select id from team_member where team_id = $1 and function = 'helper' order by id limit 1)
          returning person_id::text as person`,
        [riverside],
      );
      const other = await go(client, [{ person: quiet?.person ?? '' }], hill);
      expect((await readMove(client, other))?.people[0]).toMatchObject({
        told: false,
        knew: false,
      });
    }));

  test('a leader with the cash of the team they leave goes, and it is said', () =>
    rolledBack(
      async (client) => {
        await unguarded(
          client,
          'cash_advance',
          `insert into cash_advance (season_id, team_id, leader_id, amount_minor, currency, handed_on, handed_by)
           select season_id, team_id, person_id, 100000, 'MDL', current_date, $2
             from team_member where team_id = $1 and function = 'leader' order by id limit 1`,
          [north, actor],
        );
      },
      async (client) => {
        const [row] = await asOwner<{ person: string }>(
          client,
          `select leader_id::text as person from cash_advance where team_id = $1 and handed_by = $2`,
          [north, actor],
        );
        const person = row?.person ?? '';
        const act = await go(client, [{ person }], hill, 'leader');
        expect((await readMove(client, act))?.people[0]).toMatchObject({
          outcome: 'moved',
          cash: true,
          from: { id: north },
        });
      },
    ));
});

describe('one Undo for the whole of it', () => {
  test('takes back a first place, a move and the tasks that went with it, with the marks of an opening', () =>
    rolledBack(nothing, async (client) => {
      const moved = await memberOf(client, north, 'helper');
      await asOwner(
        client,
        `update team_member set opened_at = now() - interval '1 hour', opened_how = 'pressed',
                notified_at = now() - interval '1 day' where season_id = $1 and person_id = $2`,
        [season, moved],
      );
      await asOwner(
        client,
        `insert into task_assignee (task_id, team_id, person_id)
         select t.id, t.team_id, $2 from task t where t.team_id = $1 order by t.id limit 1
         on conflict do nothing`,
        [north, moved],
      );
      const tasks = async (): Promise<unknown[]> =>
        asOwner(
          client,
          'select task_id, team_id, waits from task_assignee where person_id = $1 order by task_id',
          [moved],
        );
      const before = { place: await placeOf(client, moved), tasks: await tasks() };
      expect(before.tasks.length).toBeGreaterThan(0);
      const notices = 'select count(*)::int as n from notification';
      const said = await asOwner(client, notices);

      const act = await go(client, [{ person: moved }, { person: freePerson(0) }], hill);
      expect((await placeOf(client, moved))?.team).toBe(hill);
      expect(await tasks()).toEqual([]);

      expect(await undoPeople(client, act)).toBe('undone');
      expect(await placeOf(client, moved)).toEqual(before.place);
      expect(await tasks()).toEqual(before.tasks);
      expect(await placeOf(client, freePerson(0))).toBeUndefined();
      expect(await asOwner(client, notices)).toEqual(said);
      // The same press sent twice.
      expect(await undoPeople(client, act)).toBe('undone');
      expect((await readMove(client, act))?.undone).toBe(true);
    }));

  test('puts back whoever was taken out, as they were', () =>
    rolledBack(nothing, async (client) => {
      const person = await memberOf(client, north, 'assistant_leader');
      const before = await placeOf(client, person);
      const act = await go(client, [{ person }], null);
      expect(await placeOf(client, person)).toBeUndefined();
      expect((await readMove(client, act))?.people[0]?.from?.id).toBe(north);
      expect(await undoPeople(client, act)).toBe('undone');
      expect(await placeOf(client, person)).toEqual(before);
    }));

  test('is for whoever moved them, for thirty seconds, and while nobody else changed it', () =>
    rolledBack(nothing, async (client) => {
      const [one, two] = [freePerson(0), freePerson(1)];
      const act = await go(client, [{ person: one }, { person: two }], hill);
      await become(client, other);
      expect(await undoPeople(client, act)).toBe('none');
      expect(await readMove(client, act)).toBeNull();
      await become(client, actor);
      await client.query('savepoint moved');

      await asOwner(client, `update team_act set acted_at = acted_at - interval '31 seconds'`);
      expect(await undoPeople(client, act)).toBe('late');
      await client.query('rollback to savepoint moved');
      await become(client, actor);

      // One of the two is moved again by somebody else, a moment later: nobody goes back.
      await asOwner(
        client,
        `update team_member set team_id = $1 where season_id = $2 and person_id = $3`,
        [riverside, season, two],
      );
      await asOwner(
        client,
        `update team_member set updated_at = updated_at + interval '1 second'
          where season_id = $1 and person_id = $2`,
        [season, two],
      );
      expect(await undoPeople(client, act)).toBe('changed');
      expect((await placeOf(client, one))?.team).toBe(hill);
    }));

  test('what nobody can take back any more goes with the next move', () =>
    rolledBack(nothing, async (client) => {
      const act = await go(client, [{ person: freePerson(0) }], hill);
      await asOwner(client, `update team_act set acted_at = acted_at - interval '2 minutes'`);
      await go(client, [{ person: freePerson(1) }], hill);
      expect(await readMove(client, act)).toBeNull();
      expect(
        await asOwner(client, 'select from team_act_person where act_id = $1', [act]),
      ).toHaveLength(0);
    }));

  test('each change is recorded on its membership', () =>
    rolledBack(nothing, async (client) => {
      const events = (): Promise<{ action: string }[]> =>
        asOwner(
          client,
          `select action from audit_event where entity = 'team_member' and actor_person = $1 order by id`,
          [actor],
        );
      const act = await go(client, [{ person: freePerson(0) }], hill);
      await undoPeople(client, act);
      expect((await events()).map((each) => each.action)).toEqual([
        'team_member.place',
        'team_member.remove',
      ]);
    }));
});

describe('the number of places', () => {
  const form = { location: '0b8f3f3a-6f0e-4a57-9f55-0d5c8a3d2b11', name: 'Example Meadow' };

  test('is a whole number from 1 to 99, or nothing', () => {
    expect(readTeamValues({ ...form, places: ' 8 ' }).places).toBe(8);
    expect(readTeamValues({ ...form, places: '' }).places).toBeNull();
    expect(readTeamValues(form).places).toBeNull();
    for (const bad of ['0', '100', '8.5', '-1', 'eight']) {
      expect(() => readTeamValues({ ...form, places: bad })).toThrow(TeamError);
    }
  });

  test('is written and read with the team, and nobody has to give one', () =>
    rolledBack(nothing, async (client) => {
      const values = {
        location: lakeside,
        name: 'Example Lakeside',
        expectedChildren: null,
        ageGroups: [],
        albumUrl: null,
        places: 8,
      };
      const id = await addTeam(client, season, values);
      const added = await readTeam(client, season, id);
      expect(added.places).toBe(8);
      await saveTeam(client, {
        season,
        team: id,
        expected: added.version,
        values: { ...values, places: null },
      });
      expect((await readTeam(client, season, id)).places).toBeNull();
      // The colour of a team is its place in the order the teams were made: a new one changes nobody's.
      const teams = await listTeams(client, season);
      expect(teams.map((team) => team.order).sort((a, b) => a - b)).toEqual(
        teams.map((_, index) => index),
      );
      expect(teams.find((team) => team.id === id)?.order).toBe(teams.length - 1);
    }));
});

describe('the board', () => {
  test('says whose application it is, and whose parent has not agreed', () =>
    rolledBack(
      (client) => sixteen(client, freePerson(1)),
      async (client) => {
        const board = await readBoard(client, season);
        const missing = board.unassigned.filter((person) => person.consentMissing);
        expect(missing.map((person) => person.person)).toEqual([freePerson(1)]);
        expect(board.unassigned.every((person) => person.application !== '')).toBe(true);
        // Whoever only reads the teams places nobody, and is not told of anybody's parent.
        await become(client, actor, 'teams.read');
        const seen = await readBoard(client, season);
        expect(seen.unassigned.length).toBe(board.unassigned.length);
        expect(new Set(seen.unassigned.map((person) => person.consentMissing))).toEqual(
          new Set([null]),
        );
      },
    ));
});
