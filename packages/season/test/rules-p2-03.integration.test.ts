/**
 * The rules of P2-03 (docs/hardening.md, "P2-03 — teams and the assignment board") that live in the functions
 * of packages/season/src/teams, written from their sentences. The pure readers and the board's counts run
 * without a database; the rest runs on the seed (the featured season: live, its teams published, Example
 * Village North and Example Riverside with people, Example Hill empty, four accepted people in no team, and an
 * archived season without teams). Each question runs on one connection as the superuser, which writes what the
 * question needs outside any context, then becomes `app_rw` with a context written by hand as `withContext`
 * writes it; everything is rolled back after. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import type { Queryable } from '../../db/src/context.ts';
import { withClient } from '../../db/src/client.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { place, readBoard, statsOf, type Candidate } from '../src/teams/board.ts';
import { TeamError, teamRefusalOf } from '../src/teams/errors.ts';
import { readAgeGroups, readTeam as readTeamValues } from '../src/teams/input.ts';
import { addLocation, saveLocation } from '../src/teams/locations.ts';
import { readOwnTeams } from '../src/teams/portal.ts';
import { publishAssignments, readUntold } from '../src/teams/publish.ts';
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

const SETTINGS = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
  appOrigin: 'https://app.example.org',
};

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
      givenName: name,
      familyName: 'Example',
      age: 20,
      minor: false,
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
      const values = { expectedChildren: null, ageGroups: [], albumUrl: null };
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

describe('place() (board.ts)', () => {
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
      await place(client, { season, person: toldPerson, team: north, function: 'helper' });
      const afterSame = await counts(client);
      const toldAfterSame = await told();
      await place(client, { season, person: toldPerson, team: north, function: 'teacher' });
      const afterFunction = await counts(client);
      const functionFields = (await auditOf(client, 'team_member.move')).map((row) => row.fields);
      await place(client, { season, person: toldPerson, team: riverside, function: 'teacher' });
      const afterMove = await counts(client);
      const moveFields = (await auditOf(client, 'team_member.move')).map((row) => row.fields);
      const newcomer = unplacedPerson(0);
      await place(client, { season, person: newcomer, team: hill, function: 'helper' });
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
          season,
          person: unplacedPerson(0),
          team: '5eed0203-0021-4000-8000-0000000000ff',
          function: 'helper',
        }),
      ),
    );
    expect(refused?.code).toBe('not_found');
  });
});

describe('publishAssignments (publish.ts)', () => {
  const href = 'https://app.example.org/portal/team';
  const unpublish = async (client: pg.Client): Promise<void> => {
    await client.query('delete from team_publication where season_id = $1', [season]);
    await client.query('update team_member set notified_at = null where season_id = $1', [season]);
    // One member whose address is not verified.
    await client.query(
      `update person_contact set verified_at = null where person_id =
         (select person_id from team_member where team_id = $1 order by id limit 1)`,
      [riverside],
    );
  };

  test('the first call publishes and tells each member, the later one announces the untold', async () => {
    const result = await inContext(manage([season]), unpublish, async (client) => {
      const members = await asSuperuser(client, async () => ({
        all: (
          await rowsIn<{ n: number }>(
            client,
            'select count(*)::integer as n from team_member where season_id = $1',
            [season],
          )
        )[0]?.n,
        withAddress: (
          await rowsIn<{ n: number }>(
            client,
            `select count(distinct m.id)::integer as n from team_member m
               join person_contact c on c.person_id = m.person_id and c.verified_at is not null
              where m.season_id = $1`,
            [season],
          )
        )[0]?.n,
        outbox: (
          await rowsIn<{ n: number }>(client, 'select count(*)::integer as n from email_outbox')
        )[0]?.n,
      }));
      const first = await publishAssignments(client, { season, href, settings: SETTINGS });
      const after = await asSuperuser(client, async () => ({
        untold: (
          await rowsIn<{ n: number }>(
            client,
            'select count(*)::integer as n from team_member where season_id = $1 and notified_at is null',
            [season],
          )
        )[0]?.n,
        publications: (
          await rowsIn<{ n: number }>(
            client,
            'select count(*)::integer as n from team_publication where season_id = $1',
            [season],
          )
        )[0]?.n,
        outbox: (
          await rowsIn<{ n: number }>(client, 'select count(*)::integer as n from email_outbox')
        )[0]?.n,
      }));
      // A later change: one more member, and the announcement moment set back so that the update is seen.
      await asSuperuser(client, async () => {
        await client.query(
          `update team_publication set announced_at = now() - interval '1 day' where season_id = $1`,
          [season],
        );
        await client.query(
          `insert into team_member (team_id, season_id, person_id, function) values ($1, $2, $3, 'helper')`,
          [hill, season, unplacedPerson(0)],
        );
      });
      const second = await publishAssignments(client, { season, href, settings: SETTINGS });
      const announced = await asSuperuser(client, async () =>
        rowsIn<{ moved: boolean; same: boolean; untold: number }>(
          client,
          `select announced_at > now() - interval '1 hour' as moved, published_at = now() as same,
                  (select count(*)::integer from team_member where season_id = $1 and notified_at is null) as untold
             from team_publication where season_id = $1`,
          [season],
        ),
      );
      return { members, first, after, second, announced };
    });
    expect(result.first.first).toBe(true);
    expect(result.first.told + result.first.unreachable).toBe(result.members.all);
    expect(result.first.told).toBe(result.members.withAddress);
    expect(result.first.unreachable).toBeGreaterThan(0);
    expect(result.after.untold).toBe(0);
    expect(result.after.publications).toBe(1);
    expect((result.after.outbox ?? 0) - (result.members.outbox ?? 0)).toBe(result.first.told);
    expect(result.second.first).toBe(false);
    expect(result.second.told + result.second.unreachable).toBe(1);
    expect(result.announced).toEqual([{ moved: true, same: true, untold: 0 }]);
  });

  test('the question says whom the publication then tells, and its answer is taken once', async () => {
    const result = await inContext(manage([season]), unpublish, async (client) => {
      const emails = async () =>
        asSuperuser(
          client,
          async () =>
            (
              await rowsIn<{ n: number }>(client, 'select count(*)::integer as n from email_outbox')
            )[0]?.n ?? 0,
        );
      const asked = await readUntold(client, season);
      const send = () =>
        publishAssignments(client, { season, href, settings: SETTINGS, asked: asked.stamp });
      const first = await send();
      const once = await emails();
      const again = await refusedWith(send());
      const twice = await emails();
      // One more member after the question was drawn: the number it said no longer holds.
      const later = await readUntold(client, season);
      await asSuperuser(client, async () => {
        await client.query(
          `insert into team_member (team_id, season_id, person_id, function) values ($1, $2, $3, 'helper')`,
          [hill, season, unplacedPerson(0)],
        );
        await client.query(`update person_contact set verified_at = null where person_id = $1`, [
          unplacedPerson(0),
        ]);
      });
      const changed = await refusedWith(
        publishAssignments(client, { season, href, settings: SETTINGS, asked: later.stamp }),
      );
      const now = await readUntold(client, season);
      return { asked, first, once, again, twice, later, changed, now, emails: await emails() };
    });
    expect(result.asked).toMatchObject({ first: true, unreachable: undefined });
    expect(result.asked.members).toHaveLength(result.first.told + result.first.unreachable);
    expect(result.again?.code).toBe('stale');
    expect(result.twice).toBe(result.once);
    expect(result.later).toMatchObject({ first: false, members: [], unreachable: [] });
    expect(result.changed?.code).toBe('stale');
    expect(result.now.members).toHaveLength(1);
    expect(result.now.unreachable).toEqual(result.now.members);
    expect(result.emails).toBe(result.once);
  });

  test('a suspended member is told nothing, so the question of a later announcement does not count them', async () => {
    const change = async (client: pg.Client): Promise<void> => {
      await client.query(`update team_member set notified_at = null where season_id = $1`, [
        season,
      ]);
      await client.query(
        `update person set suspended_at = now(), suspended_by = $2 where id = $1`,
        [toldPerson, actor],
      );
    };
    const result = await inContext(manage([season]), change, async (client) => {
      const asked = await readUntold(client, season);
      const told = await publishAssignments(client, {
        season,
        href,
        settings: SETTINGS,
        asked: asked.stamp,
      });
      return { asked, told, later: await readUntold(client, season) };
    });
    expect(result.asked.first).toBe(false);
    expect(result.asked.members.length).toBeGreaterThan(1);
    expect(result.asked.members).toHaveLength(result.told.told + result.told.unreachable);
    expect(result.asked.members).not.toContain(toldMember);
    // They stay untold, for the day the suspension ends; until then the question says that nobody is told.
    expect(result.later).toMatchObject({ first: false, members: [], unreachable: [] });
  });

  test('an archived season is refused before anything is written', async () => {
    const result = await inContext(manage([season]), archiveSeason, async (client) => {
      const sent = recording(client);
      const refused = await refusedWith(
        publishAssignments(sent.queryable, { season, href, settings: SETTINGS }),
      );
      return { refused, writes: sent.statements.filter(isWrite) };
    });
    expect(result.refused?.code).toBe('archived');
    expect(result.writes).toEqual([]);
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
