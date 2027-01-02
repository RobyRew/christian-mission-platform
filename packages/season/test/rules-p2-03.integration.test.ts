/**
 * The rules of P2-03 (docs/hardening.md, "P2-03 — teams and the assignment board") that live in the functions
 * of packages/season/src/teams, written from their sentences. The pure readers and the board's counts run
 * without a database; the rest runs on the seed (the featured season: live, its teams open, Example
 * Village North and Example Riverside with people, Example Hill empty, four accepted people in no team, and an
 * archived season without teams). Each question runs on one connection as the superuser, which writes what the
 * question needs outside any context, then becomes `app_rw` with a context written by hand as `withContext`
 * writes it; everything is rolled back after. Names are invented.
 */
import { randomUUID } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Queryable } from '../../db/src/context.ts';
import { withClient } from '../../db/src/client.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { readBoard, statsOf, type Candidate } from '../src/teams/board.ts';
import { TeamError, teamRefusalOf } from '../src/teams/errors.ts';
import {
  readAgeGroups,
  readTeam as readTeamValues,
  type TeamFunction,
} from '../src/teams/input.ts';
import { addLocation, saveLocation } from '../src/teams/locations.ts';
import { makeTeam } from '../src/teams/make.ts';
import { movePeople, undoPeople } from '../src/teams/move.ts';
import {
  chooseWhoKnows,
  closeOpening,
  endEvening,
  openNextTeam,
  openOwnTeam,
  openTeam,
  planOpening,
  readOpening,
  readOpenings,
  readOwnDoors,
} from '../src/teams/opening.ts';
import { teamsInOrder } from '../src/teams/order.ts';
import { readOwnTeams } from '../src/teams/portal.ts';
import { addTeam, readTeam, removeTeam, saveTeam } from '../src/teams/teams.ts';

const LONG_TIMEOUT = 90_000;

let database: MigratedDatabase;

interface Hand {
  person?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
}

/**
 * Runs `setup` as the superuser outside any context, then `work` as `app_rw` in the context `hand`, in one
 * transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  setup: (client: pg.Client) => Promise<unknown>,
  work: (client: pg.Client) => Promise<T>,
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await setup(client);
      await client.query('set local role app_rw');
      await client.query(
        `select set_config('platform.at', now()::text, true),
                set_config('platform.person', $1, true), set_config('platform.system', '', true),
                set_config('platform.purpose', $2, true), set_config('platform.permissions', $3, true),
                set_config('platform.regions', '', true), set_config('platform.seasons', $4, true),
                set_config('platform.teams', '', true), set_config('platform.reason', '', true),
                set_config('platform.conditions', '', true)`,
        [
          hand.person ?? '',
          hand.purpose ?? '',
          (hand.permissions ?? []).join(','),
          (hand.seasons ?? []).join(','),
        ],
      );
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

const nothing = (): Promise<unknown> => Promise.resolve();

async function rowsIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

/** Reads as the superuser inside the transaction `client` is in, and comes back to `app_rw`. */
async function asSuperuser<T>(client: pg.Client, read: () => Promise<T>): Promise<T> {
  await client.query('reset role');
  try {
    return await read();
  } finally {
    await client.query('set local role app_rw');
  }
}

/** The audit events of an action, and the fields of each. */
function auditOf(client: pg.Client, action: string): Promise<{ fields: string[] | null }[]> {
  return asSuperuser(client, () =>
    rowsIn(client, 'select fields from audit_event where action = $1', [action]),
  );
}

function accessEvents(client: pg.Client, subject: string): Promise<number> {
  return asSuperuser(
    client,
    async () =>
      (
        await rowsIn<{ n: number }>(
          client,
          'select count(*)::integer as n from data_access_event where subject = $1',
          [subject],
        )
      )[0]?.n ?? 0,
  );
}

/** Wraps a connection so that the statements sent through it are kept. */
function recording(client: pg.Client): { queryable: Queryable; statements: string[] } {
  const statements: string[] = [];
  return {
    statements,
    queryable: {
      query(text: string, values?: unknown[]): Promise<unknown> {
        statements.push(text);
        return client.query(text, values);
      },
    },
  };
}

const isWrite = (text: string): boolean => /^\s*(insert|update|delete)\b/iu.test(text);

async function archiveSeason(client: pg.Client): Promise<void> {
  await client.query(
    `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
            set_config('platform.purpose', 'seasons.manage', true),
            set_config('platform.permissions', 'seasons.manage', true)`,
    [actor],
  );
  for (let step = 0; step < 10; step += 1) {
    const { rows } = await client.query<{ state: string }>(
      `update season set state = season_next_state(state), version = version + 1
        where id = $1 and state <> 'archived' returning state`,
      [season],
    );
    if (rows[0] === undefined || rows[0].state === 'archived') return;
  }
  throw new Error('The season did not reach archived');
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const [row] = (await client.query(text, values)).rows as { value: T }[];
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

let season: string;
let north: string;
let riverside: string;
let hill: string;
let lakeside: string;
let northLocation: string;
let toldMember: string;
let toldPerson: string;
let actor: string;
let unplaced: string[] = [];

function manage(seasons: string[]): Hand {
  return { person: actor, purpose: 'teams.manage', seasons };
}

function unplacedPerson(index: number): string {
  const person = unplaced[index];
  if (person === undefined) throw new Error('The seed gives too few accepted people in no team');
  return person;
}

/** The refusal `work` ends in, or undefined when it went through. */
async function refusedWith(work: Promise<unknown>): Promise<TeamError | undefined> {
  try {
    await work;
    return undefined;
  } catch (error) {
    if (error instanceof TeamError) return error;
    throw error;
  }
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
  northLocation = await adminValue<string>(
    `select location_id::text as value from team where id = $1`,
    [north],
  );
  toldMember = await adminValue<string>(
    `select id::text as value from team_member
      where team_id = $1 and function = 'helper' and notified_at is not null order by id limit 1`,
    [north],
  );
  toldPerson = await adminValue<string>(
    `select person_id::text as value from team_member where id = $1`,
    [toldMember],
  );
  unplaced = await withClient(database.urls.admin, async (client) =>
    (
      await rowsIn<{ person: string }>(
        client,
        `select a.person_id::text as person from application a
          where a.season_id = $1 and a.status = 'accepted'
            and not exists (select from team_member m where m.season_id = a.season_id
                             and m.person_id = a.person_id)
          order by a.person_id`,
        [season],
      )
    ).map((row) => row.person),
  );
  actor = await adminValue<string>(
    `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
     returning id::text as value`,
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('what a team form is read into (input.ts)', () => {
  const form = {
    location: '5eed0203-0021-4000-8000-000000000003',
    name: 'Example Team',
    expectedChildren: '12',
    ageGroups: '4-6, 7',
    albumUrl: 'https://photos.example.org/album',
  };

  test('team_age_groups: at most 8 ranges of 0 to 18, the first not after the second', () => {
    expect(readAgeGroups('')).toEqual([]);
    expect(readAgeGroups('4-6, 7, 11-14')).toEqual([
      { from: 4, to: 6 },
      { from: 7, to: 7 },
      { from: 11, to: 14 },
    ]);
    expect(readAgeGroups('0-18')).toEqual([{ from: 0, to: 18 }]);
    expect(readAgeGroups('0, 1, 2, 3, 4, 5, 6, 7')).toHaveLength(8);
    expect(readAgeGroups('0, 1, 2, 3, 4, 5, 6, 7, 8')).toBeUndefined();
    expect(readAgeGroups('7-6')).toBeUndefined();
    expect(readAgeGroups('4-19')).toBeUndefined();
    expect(readAgeGroups('four')).toBeUndefined();
    expect(readAgeGroups('4-6-8')).toBeUndefined();
    expect(readAgeGroups('-3')).toBeUndefined();
  });

  test('the album address is https without spaces and of at most 500 characters', () => {
    const albumOf = (value: string): string | null =>
      readTeamValues({ ...form, albumUrl: value }).albumUrl;
    expect(albumOf('https://photos.example.org/album')).toBe('https://photos.example.org/album');
    expect(albumOf('')).toBeNull();
    const exact = `https://photos.example.org/${'a'.repeat(473)}`;
    expect(exact).toHaveLength(500);
    expect(albumOf(exact)).toBe(exact);
    for (const bad of [
      'http://photos.example.org/album',
      'https://photos.example.org/my album',
      `${exact}a`,
      'ftp://photos.example.org/album',
    ]) {
      expect(() => readTeamValues({ ...form, albumUrl: bad })).toThrow(TeamError);
    }
    try {
      readTeamValues({ ...form, albumUrl: 'http://photos.example.org/album' });
    } catch (error) {
      expect(error instanceof TeamError && error.fields).toEqual(['albumUrl']);
    }
  });

  test("an empty team name falls back to the location's name; a typed one stays", () => {
    const names = (id: string): string | undefined =>
      id === form.location ? 'Example Lakeside' : undefined;
    expect(readTeamValues({ ...form, name: '' }, names).name).toBe('Example Lakeside');
    expect(readTeamValues({ ...form, name: '   ' }, names).name).toBe('Example Lakeside');
    expect(readTeamValues(form, names).name).toBe('Example Team');
    expect(() => readTeamValues({ ...form, name: '' })).toThrow(TeamError);
  });
});

describe('what the board counts (statsOf)', () => {
  function candidate(name: string, over: Partial<Candidate>): Candidate {
    return {
      person: name,
      application: name,
      givenName: name,
      familyName: 'Example',
      age: 20,
      minor: false,
      consentMissing: false,
      languages: [],
      otherLanguage: null,
      region: null,
      level: null,
      serveWith: null,
      preferredLocation: null,
      returning: false,
      member: null,
      ...over,
    };
  }

  test('ages, minors, languages, levels and wishes of a team', () => {
    const stats = statsOf([
      candidate('Ana', {
        age: 17,
        minor: true,
        languages: ['en', 'ro'],
        level: 1,
        serveWith: 'Bea',
      }),
      candidate('Bea', { age: 30, languages: ['ro'], level: 3 }),
      candidate('Cora', { age: null, languages: ['en', 'ro', 'es'], level: 3, serveWith: 'Ana' }),
      candidate('Dana', { age: 22, minor: false, languages: [] }),
    ]);
    expect(stats.members).toBe(4);
    expect(stats.youngest).toBe(17);
    expect(stats.oldest).toBe(30);
    expect(stats.minors).toBe(1);
    expect(stats.languages).toEqual([
      { language: 'ro', count: 3 },
      { language: 'en', count: 2 },
      { language: 'es', count: 1 },
    ]);
    expect(stats.levels).toEqual({ '1': 1, '2': 0, '3': 2, none: 1 });
    expect(stats.wishes).toEqual([
      { person: 'Ana', name: 'Ana Example', text: 'Bea' },
      { person: 'Cora', name: 'Cora Example', text: 'Ana' },
    ]);
    expect(statsOf([])).toMatchObject({ members: 0, youngest: null, oldest: null, minors: 0 });
  });

  test('readBoard counts the members of each team by function, and tells the untold', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const board = await readBoard(client, season);
      const expected = await asSuperuser(client, () =>
        rowsIn<{ function: string; n: number }>(
          client,
          `select function, count(*)::integer as n from team_member where team_id = $1 group by function`,
          [north],
        ),
      );
      return { board, expected };
    });
    const team = result.board.teams.find((each) => each.id === north);
    const counted = Object.fromEntries(Object.entries(team?.counts ?? {}).filter(([, n]) => n > 0));
    expect(counted).toEqual(
      Object.fromEntries(result.expected.map((row) => [row.function, row.n])),
    );
    expect(Object.keys(counted).length).toBeGreaterThan(1);
    expect(result.board.unassigned).toHaveLength(unplaced.length);
    expect(result.board.untold).toBe(1);
  });
});

describe('names, versions and use (errors.ts, locations.ts, teams.ts)', () => {
  test('unique folded names and a location once a season are `taken`, with the field', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      // Each refused statement ends its transaction's work, so each runs under a savepoint of its own.
      const attempt = async (work: () => Promise<unknown>): Promise<TeamError | undefined> => {
        await client.query('savepoint attempt');
        const refused = await refusedWith(work());
        await client.query('rollback to savepoint attempt');
        return refused;
      };
      const values = { expectedChildren: null, ageGroups: [], albumUrl: null, places: null };
      const location = await attempt(() =>
        addLocation(client, { name: 'EXAMPLE LAKESIDE', place: null, note: null }),
      );
      const teamName = await attempt(() =>
        addTeam(client, season, { ...values, location: lakeside, name: 'EXAMPLE HILL' }),
      );
      const teamLocation = await attempt(() =>
        addTeam(client, season, {
          ...values,
          location: northLocation,
          name: 'Example Another Name',
        }),
      );
      return { location, teamName, teamLocation };
    });
    expect([result.location?.code, result.location?.fields]).toEqual(['taken', ['name']]);
    expect([result.teamName?.code, result.teamName?.fields]).toEqual(['taken', ['name']]);
    expect([result.teamLocation?.code, result.teamLocation?.fields]).toEqual([
      'taken',
      ['location'],
    ]);
  });

  test('a new team with the name or the place of one that is there gives that one and makes none', async () => {
    const made = await inContext(manage([season]), nothing, async (client) => {
      const count = async (): Promise<number> =>
        (
          await client.query<{ n: number }>(
            'select count(*)::int as n from team where season_id = $1',
            [season],
          )
        ).rows[0]?.n ?? 0;
      const before = await count();
      // A team that is called otherwise than its place: its own name, typed, was refused as taken before.
      const team = await addTeam(client, season, {
        location: lakeside,
        name: 'Example Shore Team',
        expectedChildren: null,
        ageGroups: [],
        albumUrl: null,
        places: null,
      });
      const byName = await makeTeam(client, season, { name: ' example SHORE team ' });
      const byPlace = await makeTeam(client, season, { location: lakeside });
      const fresh = await makeTeam(client, season, { name: 'Example Far Meadow' });
      return { team, byName, byPlace, fresh, more: (await count()) - before };
    });
    expect(made.byName).toEqual({ team: made.team, made: false });
    expect(made.byPlace).toEqual({ team: made.team, made: false });
    expect(made.fresh.made).toBe(true);
    expect(made.more).toBe(2);
  });

  test('a place that is called like a team somewhere else is taken, and whoever manages another season is given no team by its name', async () => {
    const byPlace = await inContext(manage([season]), nothing, async (client) => {
      const place = await addLocation(client, { name: 'Example Dune', place: null, note: null });
      await addTeam(client, season, {
        location: lakeside,
        name: 'example DUNE',
        expectedChildren: null,
        ageGroups: [],
        albumUrl: null,
        places: null,
      });
      return refusedWith(makeTeam(client, season, { location: place }));
    });
    expect([byPlace?.code, byPlace?.fields]).toEqual(['taken', ['name']]);

    const elsewhere = await inContext(manage([randomUUID()]), nothing, (client) =>
      makeTeam(client, season, { name: 'Example Hill' }).then(
        (given) => given,
        () => 'refused',
      ),
    );
    expect(elsewhere).toBe('refused');
  });

  test('a unique violation of each name maps to its field', () => {
    const field = (constraint: string): string[] | undefined =>
      teamRefusalOf({ code: '23505', constraint })?.fields;
    expect(field('location_name')).toEqual(['name']);
    expect(field('team_name')).toEqual(['name']);
    expect(field('team_location_once')).toEqual(['location']);
    expect(teamRefusalOf({ code: '23505', constraint: 'team_name' })?.code).toBe('taken');
  });

  test('a distinct name and a free location are added (the control)', async () => {
    const added = await inContext(manage([season]), nothing, (client) =>
      addTeam(client, season, {
        location: lakeside,
        name: 'Example Lakeside Team',
        expectedChildren: 10,
        ageGroups: [{ from: 4, to: 6 }],
        albumUrl: null,
        places: null,
      }),
    );
    expect(added).toMatch(/^[0-9a-f-]{36}$/u);
  });

  test('saveLocation and saveTeam refuse a version that is not the current one', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const id = await addLocation(client, { name: 'Example Meadow', place: null, note: null });
      const values = { name: 'Example Meadow', place: 'Example Village', note: null };
      const stale = await refusedWith(
        saveLocation(client, { id, expected: 2, values, archived: false }),
      );
      await saveLocation(client, { id, expected: 1, values, archived: false });
      const again = await refusedWith(
        saveLocation(client, { id, expected: 1, values, archived: false }),
      );
      const current = await readTeam(client, season, hill);
      const teamValues = {
        location: current.location,
        name: 'Example Hill Renamed',
        expectedChildren: null,
        ageGroups: [],
        albumUrl: null,
        places: null,
      };
      const teamStale = await refusedWith(
        saveTeam(client, { season, team: hill, expected: current.version + 1, values: teamValues }),
      );
      await saveTeam(client, { season, team: hill, expected: current.version, values: teamValues });
      const after = await readTeam(client, season, hill);
      return {
        stale,
        again,
        teamStale,
        name: after.name,
        version: after.version,
        was: current.version,
      };
    });
    expect(result.stale?.code).toBe('stale');
    expect(result.again?.code).toBe('stale');
    expect(result.teamStale?.code).toBe('stale');
    expect(result.name).toBe('Example Hill Renamed');
    expect(result.version).toBe(result.was + 1);
  });

  test('removeTeam refuses a team with members and removes an empty one', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const refused = await refusedWith(removeTeam(client, season, north));
      const empty = await addTeam(client, season, {
        location: lakeside,
        name: 'Example Short Lived',
        expectedChildren: null,
        ageGroups: [],
        albumUrl: null,
        places: null,
      });
      await removeTeam(client, season, empty);
      const gone = await refusedWith(readTeam(client, season, empty));
      return { refused, gone };
    });
    expect(result.refused?.code).toBe('in_use');
    expect(result.gone?.code).toBe('not_found');
  });
});

describe('the teams of an archived season do not change (refuseArchived)', () => {
  test('adding, saving and removing a team send no write', async () => {
    const result = await inContext(manage([season]), archiveSeason, async (client) => {
      const sent = recording(client);
      const current = await readTeam(client, season, hill);
      const added = await refusedWith(
        addTeam(sent.queryable, season, {
          location: lakeside,
          name: 'Example Late Team',
          expectedChildren: null,
          ageGroups: [],
          albumUrl: null,
          places: null,
        }),
      );
      const saved = await refusedWith(
        saveTeam(sent.queryable, {
          season,
          team: hill,
          expected: current.version,
          values: {
            location: current.location,
            name: 'Example Hill Late',
            expectedChildren: null,
            ageGroups: [],
            albumUrl: null,
            places: null,
          },
        }),
      );
      const removed = await refusedWith(removeTeam(sent.queryable, season, hill));
      return { added, saved, removed, writes: sent.statements.filter(isWrite) };
    });
    expect([result.added?.code, result.saved?.code, result.removed?.code]).toEqual([
      'archived',
      'archived',
      'archived',
    ]);
    expect(result.writes).toEqual([]);
  });
});

// Placing one person by hand went through `place` of board.ts until 0093_team_places.sql; there is one way now.
describe('moving one person (move.ts)', () => {
  const place = (
    client: pg.Client,
    to: { person: string; team: string; function: TeamFunction },
  ): Promise<string> =>
    movePeople(client, {
      season,
      team: to.team,
      function: to.function,
      items: [{ person: to.person }],
    });
  const counts = async (client: pg.Client): Promise<{ place: number; move: number }> => ({
    place: (await auditOf(client, 'team_member.place')).length,
    move: (await auditOf(client, 'team_member.move')).length,
  });

  test('the same team and function is a no-op, another function or team a move, a new member an insert', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const told = async (): Promise<boolean> =>
        (
          await asSuperuser(client, () =>
            rowsIn<{ told: boolean }>(
              client,
              'select notified_at is not null as told from team_member where id = $1',
              [toldMember],
            ),
          )
        )[0]?.told === true;
      const start = await counts(client);
      await place(client, { person: toldPerson, team: north, function: 'helper' });
      const afterSame = await counts(client);
      const toldAfterSame = await told();
      await place(client, { person: toldPerson, team: north, function: 'teacher' });
      const afterFunction = await counts(client);
      const functionFields = (await auditOf(client, 'team_member.move')).map((row) => row.fields);
      await place(client, { person: toldPerson, team: riverside, function: 'teacher' });
      const afterMove = await counts(client);
      const moveFields = (await auditOf(client, 'team_member.move')).map((row) => row.fields);
      const newcomer = unplacedPerson(0);
      await place(client, { person: newcomer, team: hill, function: 'helper' });
      const afterInsert = await counts(client);
      const rows = await rowsIn<{ n: number }>(
        client,
        'select count(*)::integer as n from team_member where person_id = $1 and season_id = $2',
        [toldPerson, season],
      );
      return {
        start,
        afterSame,
        toldAfterSame,
        afterFunction,
        functionFields,
        afterMove,
        moveFields,
        afterInsert,
        memberships: rows[0]?.n,
      };
    });
    expect(result.afterSame).toEqual(result.start);
    expect(result.toldAfterSame).toBe(true);
    expect(result.afterFunction).toEqual({
      place: result.start.place,
      move: result.start.move + 1,
    });
    expect(result.functionFields).toEqual([['function']]);
    expect(result.afterMove.move).toBe(result.start.move + 2);
    expect(result.moveFields).toEqual([['function'], ['team_id', 'function']]);
    expect(result.afterInsert).toEqual({
      place: result.start.place + 1,
      move: result.start.move + 2,
    });
    expect(result.memberships).toBe(1);
  });

  test('a team of another season is not found', async () => {
    const refused = await inContext(manage([season]), nothing, (client) =>
      refusedWith(
        place(client, {
          person: unplacedPerson(0),
          team: '5eed0203-0021-4000-8000-0000000000ff',
          function: 'helper',
        }),
      ),
    );
    expect(refused?.code).toBe('not_found');
  });
});

// docs/slices/P1-24.md, sections 2 and 4. What the database decides is asked in
// packages/db/test/rules-p1-24.integration.test.ts; here is what the functions make of it and what they record.
describe('the opening of the teams (opening.ts)', () => {
  /** Nothing is planned and nobody has opened anything. */
  const closed = async (client: pg.Client): Promise<void> => {
    await client.query('delete from team_opening where season_id = $1', [season]);
    await client.query(
      `update team_member set opened_at = null, opened_how = null, notified_at = null
        where season_id = $1`,
      [season],
    );
    // The last leader of one team is gone, and one member's address is not verified.
    await client.query(
      `update team_member set function = 'helper' where team_id = $1 and function = 'leader'`,
      [riverside],
    );
    await client.query(`update person_contact set verified_at = null where person_id = $1`, [
      toldPerson,
    ]);
  };
  /** The refusal of the database `work` ends in; the transaction goes on after it. */
  const refusedIn = async (
    client: pg.Client,
    work: () => Promise<unknown>,
  ): Promise<TeamError | undefined> => {
    await client.query('savepoint refused');
    const refusal = await refusedWith(work());
    await client.query(refusal ? 'rollback to savepoint refused' : 'release savepoint refused');
    return refusal;
  };
  /** Writes the context of the person's own over the one the work runs in. */
  const become = (client: pg.Client, person: string, purpose = '', reach = ''): Promise<unknown> =>
    client.query(
      `select set_config('platform.person', $1, true), set_config('platform.purpose', $2, true),
              set_config('platform.seasons', $3, true)`,
      [person, purpose, reach],
    );

  test('what is planned is read with what is not ready, and a plan is made from the version read', async () => {
    const result = await inContext(manage([season]), closed, async (client) => {
      const before = await readOpening(client, season);
      const hour = new Date(before.now.getTime() + 86_400_000);
      const plan = { season, way: 'hour', opensAt: hour, countdown: true } as const;
      const past = await refusedIn(client, () =>
        planOpening(client, { ...plan, opensAt: before.now, version: 0 }),
      );
      const version = await planOpening(client, { ...plan, version: before.version });
      const stale = await refusedIn(client, () =>
        planOpening(client, { ...plan, version: before.version }),
      );
      return {
        before,
        hour,
        past,
        version,
        stale,
        after: await readOpening(client, season),
        records: await auditOf(client, 'team_opening.plan'),
      };
    });
    expect(result.before).toMatchObject({
      participants: 'secret',
      leaders: 'with_all',
      way: null,
      opensAt: null,
      version: 0,
      closable: true,
      opened: 0,
      told: 0,
      people: 8,
      teams: 3,
      teamsOut: 0,
      leaderless: expect.arrayContaining([riverside, hill]) as unknown,
      unreachable: [toldMember],
    });
    expect(result.before.waiting).toBe(unplaced.length);
    expect(result.past).toMatchObject({ code: 'invalid', fields: ['opensAt'] });
    expect(result.version).toBe(1);
    expect(result.stale?.code).toBe('stale');
    expect(result.after).toMatchObject({
      way: 'hour',
      opensAt: result.hour,
      countdown: true,
      version: 1,
    });
    expect(result.records).toEqual([{ fields: ['way', 'opens_at', 'countdown', 'leaders_at'] }]);
  });

  test('now is thirty seconds ahead, and is closed again by who planned it with nobody to name', async () => {
    const result = await inContext(manage([season]), closed, async (client) => {
      await planOpening(client, { season, way: 'now', version: 0 });
      const soon = await readOpening(client, season);
      const quicker = await closeOpening(client, { season });
      return {
        soon,
        quicker,
        after: await readOpening(client, season),
        records: [
          await auditOf(client, 'team_opening.open'),
          await auditOf(client, 'team_opening.close'),
        ],
      };
    });
    expect(result.soon.opensAt?.getTime()).toBe(result.soon.now.getTime() + 30_000);
    expect(result.soon.undoUntil).toEqual(result.soon.opensAt);
    expect(result.quicker).toEqual([]);
    expect(result.after).toMatchObject({ way: null, opensAt: null, version: 2 });
    expect(result.records.map((each) => each.length)).toEqual([1, 1]);
  });

  test('an evening opens one team a press, and what was opened too early is closed for the quicker too', async () => {
    const result = await inContext(manage([season]), closed, async (client) => {
      await planOpening(client, { season, way: 'room', version: 0 });
      const first = await openNextTeam(client, season, 0);
      const twice = await refusedIn(client, () => openNextTeam(client, season, 0));
      const second = await openNextTeam(client, season, 1);
      const none = await openNextTeam(client, season, 2);
      const again = await openTeam(client, north);
      const opened = await auditOf(client, 'team.open');
      // The person opens theirs, in a context of their own.
      await become(client, toldPerson);
      const door = await readOwnDoors(client);
      const pressed = [await openOwnTeam(client, season), await openOwnTeam(client, 'no season')];
      await become(client, actor, 'teams.manage', season);
      const reads = await accessEvents(client, 'team_member');
      const quicker = await closeOpening(client, { season, team: north });
      const read = (await accessEvents(client, 'team_member')) - reads;
      return { first, twice, second, none, again, opened, door, pressed, quicker, read };
    });
    expect([result.first, result.second].sort()).toEqual([north, riverside].sort());
    expect(result.twice?.code).toBe('stale');
    expect(result.none).toBeNull();
    expect(result.again).toBe(false);
    expect(result.opened).toHaveLength(2);
    expect(result.door).toMatchObject([{ season, state: 'ready', opensAt: null }]);
    expect(result.pressed).toEqual([true, false]);
    expect(result.quicker).toMatchObject([
      { member: toldMember, person: toldPerson, state: 'closed', openedAt: null },
    ]);
    expect(result.quicker[0]?.knewAt).toBeInstanceOf(Date);
    expect(result.read).toBe(1);
  });

  test('an evening is ended once, and who has opened theirs is read by name with one record', async () => {
    const result = await inContext(manage([season]), closed, async (client) => {
      const early = await endEvening(client, season);
      await planOpening(client, { season, way: 'room', version: 0 });
      const ended = [await endEvening(client, season), await endEvening(client, season)];
      const before = await accessEvents(client, 'team_member');
      const people = await readOpenings(client, season);
      const recorded = (await accessEvents(client, 'team_member')) - before;
      return { early, ended, people, recorded };
    });
    expect(result.early).toBe(false);
    expect(result.ended).toEqual([true, false]);
    expect(result.people).toHaveLength(8);
    expect(result.people.every((each) => each.state === 'closed' && each.how === null)).toBe(true);
    expect(result.recorded).toBe(1);
  });

  test('the two choices of the season are written once, and recorded when they change', async () => {
    const result = await inContext(manage([season]), closed, async (client) => {
      const choice = { season, participants: 'placed', leaders: 'with_all' } as const;
      const first = await chooseWhoKnows(client, { ...choice, version: 0 });
      const same = await chooseWhoKnows(client, { ...choice, version: first });
      return {
        versions: [first, same],
        read: await readOpening(client, season),
        records: await auditOf(client, 'team_opening.choose'),
      };
    });
    expect(result.versions).toEqual([1, 1]);
    expect(result.read).toMatchObject({ participants: 'placed', opened: 8, closable: true });
    expect(result.records).toHaveLength(1);
  });

  test('a move is put back by who made it, once', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const teamOf = async (): Promise<string | undefined> =>
        (
          await rowsIn<{ team: string }>(
            client,
            'select team_id::text as team from team_member where id = $1',
            [toldMember],
          )
        )[0]?.team;
      const act = await movePeople(client, { season, team: hill, items: [{ person: toldPerson }] });
      const moved = await teamOf();
      const outcomes = [await undoPeople(client, act), await undoPeople(client, act)];
      return { moved, outcomes, back: await teamOf() };
    });
    expect(result).toEqual({ moved: hill, outcomes: ['undone', 'undone'], back: north });
  });

  test('a leader who knows first reads the numbers of their team, and of its people those who lead', async () => {
    const early = async (client: pg.Client): Promise<void> => {
      await closed(client);
      await client.query(
        `update team_member set function = 'leader' where person_id = $1 and season_id = $2`,
        [toldPerson, season],
      );
      await client.query(
        `insert into team_opening (season_id, leaders, way, opens_at, leaders_at)
         values ($1, 'before', 'hour', now() + interval '1 day', now() - interval '1 hour')`,
        [season],
      );
    };
    const result = await inContext({ person: toldPerson }, early, async (client) => {
      const before = await readOwnTeams(client, toldPerson);
      await openOwnTeam(client, season);
      return { before, after: await readOwnTeams(client, toldPerson) };
    });
    expect(result.before).toEqual([]);
    expect(result.after).toMatchObject([{ team: north, secret: true, numbers: { people: 5 } }]);
    expect(new Set(result.after[0]?.roster.map((row) => row.function))).toEqual(
      new Set(['leader', 'assistant_leader']),
    );
    const open = await inContext({ person: toldPerson }, nothing, (client) =>
      readOwnTeams(client, toldPerson),
    );
    expect(open).toMatchObject([{ team: north, secret: false, numbers: null }]);
    expect(open[0]?.roster).toHaveLength(5);
  });

  // docs/slices/P1-24.md, 2.3, rule 5: what the lists, the search and the records of the office ask.
  test.each([
    ['nobody has chosen anything', '', false],
    ['the hour is ahead', `'secret', 'with_all', 'hour', now() + interval '1 hour'`, false],
    ['the hour has come', `'secret', 'with_all', 'hour', now() - interval '1 minute'`, true],
    ['they are open now', `'secret', 'with_all', 'now', now()`, true],
    ['they open one by one, and none has', `'secret', 'with_all', 'room', null`, false],
    ['the leaders alone know', `'secret', 'placed', null, null`, false],
    ['nothing is kept', `'placed', 'with_all', null, null`, true],
  ])('teamsInOrder says whether a team is out as the database does: %s', async (_, chosen, out) => {
    const setup = async (client: pg.Client): Promise<void> => {
      await closed(client);
      await client.query('update team set opened_at = null where season_id = $1', [season]);
      if (chosen !== '') {
        await client.query(
          `insert into team_opening (season_id, participants, leaders, way, opens_at)
           values ($1, ${chosen})`,
          [season],
        );
      }
    };
    const read = (client: pg.Client) => teamsInOrder(client, [season]);
    const reader = { person: actor, purpose: 'teams.read', seasons: [season] };
    const said = await inContext(reader, setup, async (client) => ({
      here: (await read(client)).map((each) => [each.id, each.out]),
      there: await asSuperuser(client, () =>
        rowsIn<{ id: string; out: boolean }>(
          client,
          'select id::text as id, team_is_out(id) as out from team where season_id = $1 order by created_at, id',
          [season],
        ),
      ),
    }));
    expect(said.here).toEqual(said.there.map((each) => [each.id, each.out]));
    expect(new Set(said.here.map(([, is]) => is))).toEqual(new Set([out]));
  });

  test('teamsInOrder says that one team is out on the evening that opens them one by one', async () => {
    const setup = async (client: pg.Client): Promise<void> => {
      await closed(client);
      await client.query('update team set opened_at = null where season_id = $1', [season]);
      await client.query(`insert into team_opening (season_id, way) values ($1, 'room')`, [season]);
      await client.query('update team set opened_at = now() where id = $1', [north]);
    };
    const reader = { person: actor, purpose: 'teams.read', seasons: [season] };
    const teams = await inContext(reader, setup, (client) => teamsInOrder(client, [season]));
    expect(teams.filter((each) => each.out).map((each) => each.id)).toEqual([north]);
  });

  test('teamsInOrder has no secret of a season that is archived', async () => {
    const setup = async (client: pg.Client): Promise<void> => {
      await closed(client);
      await archiveSeason(client);
    };
    const reader = { person: actor, purpose: 'teams.read', seasons: [season] };
    const teams = await inContext(reader, setup, (client) => teamsInOrder(client, [season]));
    expect(teams.map((each) => each.out)).toEqual(teams.map(() => true));
    expect(teams.length).toBeGreaterThan(0);
  });

  // Rule 10: on the page of the team, and neither among its tasks nor in its chat, would read as suspended.
  test('a member who is suspended leaves the page of their team, as they leave its tasks', async () => {
    const roster = (setup: (client: pg.Client) => Promise<unknown>) =>
      inContext({ person: toldPerson }, setup, async (client) => {
        const [team] = await readOwnTeams(client, toldPerson);
        const tasks = await rowsIn<{ person: string }>(
          client,
          'select person::text as person from task_people($1)',
          [north],
        );
        return {
          page: (team?.roster ?? []).map((each) => each.person).toSorted(),
          tasks: tasks.map((each) => each.person).toSorted(),
        };
      });
    const before = await roster(nothing);
    const other = before.page.find((person) => person !== toldPerson) ?? '';
    const after = await roster((client) =>
      client.query('update person set suspended_at = now(), suspended_by = $2 where id = $1', [
        other,
        actor,
      ]),
    );
    expect(before.page).toEqual(before.tasks);
    expect(before.page).toHaveLength(5);
    expect(after.page).toEqual(before.page.filter((person) => person !== other));
    expect(after.tasks).toEqual(after.page);
  });

  test('a season out of reach is not found, and one that is archived is refused before anything is written', async () => {
    const away = await inContext(manage([hill]), nothing, async (client) => [
      (await refusedIn(client, () => readOpening(client, season)))?.code,
      (await refusedIn(client, () => planOpening(client, { season, way: 'now', version: 1 })))
        ?.code,
      (await refusedIn(client, () => openTeam(client, north)))?.code,
      (await readOpenings(client, season)).length,
    ]);
    expect(away).toEqual(['not_found', 'not_found', 'not_found', 0]);
    const result = await inContext(manage([season]), archiveSeason, async (client) => {
      const sent = recording(client);
      const refused = [
        await refusedWith(planOpening(sent.queryable, { season, way: 'now', version: 1 })),
        await refusedWith(closeOpening(sent.queryable, { season })),
        await refusedWith(
          chooseWhoKnows(sent.queryable, {
            season,
            participants: 'placed',
            leaders: 'placed',
            version: 1,
          }),
        ),
      ];
      return { refused, statements: sent.statements };
    });
    expect(result.refused.map((each) => each?.code)).toEqual(['archived', 'archived', 'archived']);
    expect(
      result.statements.filter((text) => isWrite(text) || text.includes('team_opening_')),
    ).toEqual([]);
  });
});

describe('what a read records (readBoard, readOwnTeams)', () => {
  test('readBoard writes one data_access_event of the board, whatever the number of people', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const before = await accessEvents(client, 'team_candidate');
      await readBoard(client, season);
      const once = await accessEvents(client, 'team_candidate');
      await readBoard(client, season);
      const twice = await accessEvents(client, 'team_candidate');
      return [once - before, twice - once];
    });
    expect(result).toEqual([1, 1]);
  });

  test("readOwnTeams writes one data_access_event of the roster for a person's teams", async () => {
    const mine = await inContext({ person: toldPerson }, nothing, async (client) => {
      const before = await accessEvents(client, 'team_roster');
      const teams = await readOwnTeams(client, toldPerson);
      return {
        teams: teams.length,
        recorded: (await accessEvents(client, 'team_roster')) - before,
      };
    });
    expect(mine).toEqual({ teams: 1, recorded: 1 });
  });
});
