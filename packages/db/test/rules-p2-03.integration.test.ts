/**
 * The rules of P2-03 (docs/hardening.md, "P2-03 — teams and the assignment board") that live in the database
 * (0033_teams.sql and what later migrations made of it) or in the actor's reading of a team role, written from
 * their sentences. The seed gives the featured season (live, its teams published: Example Village North with
 * a waiting Team Leader, Example Riverside with an active Team Leader and a member not yet told, Example Hill
 * empty), four accepted people in no team and an archived season without teams. Each question runs on one
 * connection as the superuser, which writes what the question needs outside any context, then becomes
 * `app_rw` with a context written by hand as `withContext` writes it; everything is rolled back after.
 * Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { loadActor } from '../src/actor.ts';
import { withClient } from '../src/client.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

let database: MigratedDatabase;

interface Hand {
  person?: string;
  system?: string;
  purpose?: string;
  permissions?: string[];
  seasons?: string[];
  teams?: string[];
}

/** A refusal of the database, as the driver gives it. */
interface Refusal {
  code: string | undefined;
  constraint: string | undefined;
}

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

/**
 * Runs `setup` as the superuser outside any context, then `work` as `app_rw` (or as the superuser, when
 * `role` is null) in the context `hand`, in one transaction that is rolled back.
 */
async function inContext<T>(
  hand: Hand,
  setup: (client: pg.Client) => Promise<unknown>,
  work: (client: pg.Client) => Promise<T>,
  role: string | null = 'app_rw',
): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    await client.query('begin');
    try {
      await setup(client);
      if (role !== null) await client.query(`set local role ${role}`);
      await client.query(
        `select set_config('platform.at', now()::text, true),
                set_config('platform.person', $1, true), set_config('platform.system', $2, true),
                set_config('platform.purpose', $3, true), set_config('platform.permissions', $4, true),
                set_config('platform.regions', '', true), set_config('platform.seasons', $5, true),
                set_config('platform.teams', $6, true), set_config('platform.reason', '', true),
                set_config('platform.conditions', '', true)`,
        [
          hand.person ?? '',
          hand.system ?? '',
          hand.purpose ?? '',
          (hand.permissions ?? []).join(','),
          (hand.seasons ?? []).join(','),
          (hand.teams ?? []).join(','),
        ],
      );
      return await work(client);
    } finally {
      await client.query('rollback');
    }
  });
}

const nothing = (): Promise<unknown> => Promise.resolve();

/** Moves the featured season forward to archived, in a context made for seasons.manage. */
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

/** Takes the publication of the featured season away, and the marks of its members. */
async function unpublish(client: pg.Client): Promise<void> {
  await client.query('delete from team_publication where season_id = $1', [season]);
}

/** The refusal `work` ends in, or null when it went through. */
async function refusalOf(work: Promise<unknown>): Promise<Refusal | null> {
  try {
    await work;
    return null;
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

async function rowsIn<T>(client: pg.Client, text: string, values: unknown[] = []): Promise<T[]> {
  return (await client.query(text, values)).rows as T[];
}

let season: string;
let north: string;
let riverside: string;
let hill: string;
let lakeside: string;
let toldMember: string;
let toldPerson: string;
let untoldMember: string;
let raduPerson: string;
let actor: string;
let outsider: string;
/** Accepted for the season and in no team. */
let unplaced: string[] = [];
/** Applied to the season and not accepted. */
let notAccepted: string;

/** A context made for teams.manage that reaches `seasons`. */
function manage(seasons: string[], extra: Partial<Hand> = {}): Hand {
  return { person: actor, purpose: 'teams.manage', seasons, ...extra };
}

function placement(
  person: string,
  team: string,
  fn: string,
): (client: pg.Client) => Promise<unknown> {
  return (client) =>
    client.query(
      `insert into team_member (team_id, season_id, person_id, function) values ($1, $2, $3, $4)`,
      [team, season, person, fn],
    );
}

async function addPerson(givenName: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [givenName],
  );
}

function unplacedPerson(index: number): string {
  const person = unplaced[index];
  if (person === undefined) throw new Error('The seed gives too few accepted people in no team');
  return person;
}

interface RoleLine {
  role: string;
  active: boolean;
  revoked: boolean;
  team: string;
}

/** The team roles of a person, read as the superuser: the rows are not the reader's own to see. */
async function rolesOf(client: pg.Client, person: string): Promise<RoleLine[]> {
  await client.query('reset role');
  try {
    return await rowsIn<RoleLine>(
      client,
      `select role, active, revoked_at is not null as revoked, team_id::text as team
         from role_assignment
        where person_id = $1 and role in ('team_leader', 'assistant_leader')
        order by revoked_at is null, role, id`,
      [person],
    );
  } finally {
    await client.query('set local role app_rw');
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
  const told = await adminRows<{ id: string; person: string }>(
    `select id::text as id, person_id::text as person from team_member
      where team_id = $1 and function = 'helper' and notified_at is not null order by id limit 1`,
    [north],
  );
  const [first] = told;
  if (first === undefined) throw new Error('The seed gives no told helper');
  toldMember = first.id;
  toldPerson = first.person;
  untoldMember = await adminValue<string>(
    `select id::text as value from team_member where team_id = $1 and notified_at is null`,
    [riverside],
  );
  raduPerson = await adminValue<string>(
    `select person_id::text as value from role_assignment
      where team_id = $1 and role = 'team_leader' and active and revoked_at is null`,
    [riverside],
  );
  unplaced = (
    await adminRows<{ person: string }>(
      `select a.person_id::text as person from application a
        where a.season_id = $1 and a.status = 'accepted'
          and not exists (select from team_member m where m.season_id = a.season_id
                           and m.person_id = a.person_id)
        order by a.person_id`,
      [season],
    )
  ).map((row) => row.person);
  notAccepted = await adminValue<string>(
    `select a.person_id::text as value from application a
      where a.season_id = $1 and a.status <> 'accepted' order by a.person_id limit 1`,
    [season],
  );
  actor = await addPerson('Ilie');
  outsider = await addPerson('Olga');
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('who is placed, and where (team_member_candidate, team_member_one_team, team_member_self)', () => {
  test('only a person with an accepted application of the season is placed', async () => {
    const candidate = unplacedPerson(0);
    const refused = await inContext(manage([season]), nothing, async (client) => ({
      noApplication: await refusalOf(placement(outsider, hill, 'helper')(client)),
    }));
    expect(refused.noApplication).toEqual({ code: '23514', constraint: 'team_member_candidate' });
    const notYet = await inContext(manage([season]), nothing, (client) =>
      refusalOf(placement(notAccepted, hill, 'helper')(client)),
    );
    expect(notYet).toEqual({ code: '23514', constraint: 'team_member_candidate' });
    const placed = await inContext(manage([season]), nothing, async (client) => {
      await placement(candidate, hill, 'helper')(client);
      return rowsIn<{ team: string }>(
        client,
        'select team_id::text as team from team_member where person_id = $1 and season_id = $2',
        [candidate, season],
      );
    });
    expect(placed).toEqual([{ team: hill }]);
  });

  test('a person is in at most one team of a season', async () => {
    const candidate = unplacedPerson(0);
    const refused = await inContext(manage([season]), nothing, async (client) => {
      await placement(candidate, hill, 'helper')(client);
      return refusalOf(placement(candidate, north, 'teacher')(client));
    });
    expect(refused).toEqual({ code: '23505', constraint: 'team_member_one_team' });
    // The control: the same person moved with an update stays one membership.
    const moved = await inContext(manage([season]), nothing, async (client) => {
      await placement(candidate, hill, 'helper')(client);
      await client.query(`update team_member set team_id = $2 where person_id = $1`, [
        candidate,
        north,
      ]);
      return rowsIn<{ team: string }>(
        client,
        'select team_id::text as team from team_member where person_id = $1 and season_id = $2',
        [candidate, season],
      );
    });
    expect(moved).toEqual([{ team: north }]);
  });

  test('nobody places themselves or takes themselves out', async () => {
    const candidate = unplacedPerson(1);
    const own = manage([season], { person: candidate });
    const placedSelf = await inContext(own, nothing, (client) =>
      refusalOf(placement(candidate, hill, 'helper')(client)),
    );
    expect(placedSelf).toEqual({ code: '23514', constraint: 'team_member_self' });
    const takenOut = await inContext(manage([season], { person: toldPerson }), nothing, (client) =>
      refusalOf(client.query('delete from team_member where id = $1', [toldMember])),
    );
    expect(takenOut).toEqual({ code: '23514', constraint: 'team_member_self' });
    // The controls: someone else places that person, and takes the told member out.
    const placedByOther = await inContext(manage([season]), nothing, (client) =>
      refusalOf(placement(candidate, hill, 'helper')(client)),
    );
    expect(placedByOther).toBeNull();
    const removed = await inContext(manage([season]), nothing, (client) =>
      rowsIn(client, 'delete from team_member where id = $1 returning id', [toldMember]),
    );
    expect(removed).toHaveLength(1);
  });

  test('the teams of an archived season take no member and give none up', async () => {
    const candidate = unplacedPerson(2);
    const placed = await inContext(manage([season]), archiveSeason, (client) =>
      refusalOf(placement(candidate, hill, 'helper')(client)),
    );
    expect(placed).toEqual({ code: '23514', constraint: 'team_member_archived' });
    const removed = await inContext(manage([season]), archiveSeason, (client) =>
      refusalOf(client.query('delete from team_member where id = $1', [toldMember])),
    );
    expect(removed).toEqual({ code: '23514', constraint: 'team_member_archived' });
  });
});

describe('a change of team or function clears the mark of being told', () => {
  test('a new function and a new team each clear notified_at', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const [before] = await rowsIn<{ told: boolean }>(
        client,
        'select notified_at is not null as told from team_member where id = $1',
        [toldMember],
      );
      await client.query(`update team_member set function = 'teacher' where id = $1`, [toldMember]);
      const [afterFunction] = await rowsIn<{ told: boolean }>(
        client,
        'select notified_at is not null as told from team_member where id = $1',
        [toldMember],
      );
      await client.query('update team_member set notified_at = now() where id = $1', [toldMember]);
      await client.query('update team_member set team_id = $2 where id = $1', [toldMember, hill]);
      const [afterTeam] = await rowsIn<{ told: boolean }>(
        client,
        'select notified_at is not null as told from team_member where id = $1',
        [toldMember],
      );
      return [before?.told, afterFunction?.told, afterTeam?.told];
    });
    expect(result).toEqual([true, false, false]);
  });
});

describe('team roles follow the published functions (team_roles_sync)', () => {
  test('a published leader gets an inactive Team Leader role, an assistant an active role, a helper none', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const leader = unplacedPerson(0);
      const assistant = unplacedPerson(1);
      const helper = unplacedPerson(2);
      await placement(leader, hill, 'leader')(client);
      await placement(assistant, hill, 'assistant_leader')(client);
      await placement(helper, hill, 'helper')(client);
      return {
        leader: await rolesOf(client, leader),
        assistant: await rolesOf(client, assistant),
        helper: await rolesOf(client, helper),
      };
    });
    expect(result).toEqual({
      leader: [{ role: 'team_leader', active: false, revoked: false, team: hill }],
      assistant: [{ role: 'assistant_leader', active: true, revoked: false, team: hill }],
      helper: [],
    });
  });

  test('a change of function, a move and a removal each revoke the role', async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const leader = unplacedPerson(0);
      const mover = unplacedPerson(1);
      const leaving = unplacedPerson(2);
      await placement(leader, hill, 'leader')(client);
      await placement(mover, hill, 'assistant_leader')(client);
      await placement(leaving, hill, 'assistant_leader')(client);
      await client.query(`update team_member set function = 'helper' where person_id = $1`, [
        leader,
      ]);
      await client.query('update team_member set team_id = $2 where person_id = $1', [
        mover,
        north,
      ]);
      await client.query('delete from team_member where person_id = $1', [leaving]);
      return {
        leader: await rolesOf(client, leader),
        mover: await rolesOf(client, mover),
        leaving: await rolesOf(client, leaving),
      };
    });
    expect(result).toEqual({
      leader: [{ role: 'team_leader', active: false, revoked: true, team: hill }],
      mover: [
        { role: 'assistant_leader', active: true, revoked: true, team: hill },
        { role: 'assistant_leader', active: true, revoked: false, team: north },
      ],
      leaving: [{ role: 'assistant_leader', active: true, revoked: true, team: hill }],
    });
  });

  test('nothing is given before the publication, and the publication gives it', async () => {
    const result = await inContext(manage([season]), unpublish, async (client) => {
      const leader = unplacedPerson(0);
      const assistant = unplacedPerson(1);
      await placement(leader, hill, 'leader')(client);
      await placement(assistant, hill, 'assistant_leader')(client);
      const before = [await rolesOf(client, leader), await rolesOf(client, assistant)];
      await client.query('insert into team_publication (season_id) values ($1)', [season]);
      const after = [await rolesOf(client, leader), await rolesOf(client, assistant)];
      return { before, after };
    });
    expect(result.before).toEqual([[], []]);
    expect(result.after).toEqual([
      [{ role: 'team_leader', active: false, revoked: false, team: hill }],
      [{ role: 'assistant_leader', active: true, revoked: false, team: hill }],
    ]);
  });

  test('an application that leaves accepted deletes the membership and revokes the roles, also under the own context', async () => {
    const asStaff = await inContext(
      manage([season]),
      (client) =>
        client.query(
          `update application set status = 'in_review', version = version + 1 where person_id = $1 and season_id = $2`,
          [raduPerson, season],
        ),
      async (client) => ({
        members: await rowsIn(client, 'select id from team_member where person_id = $1', [
          raduPerson,
        ]),
        roles: await rolesOf(client, raduPerson),
      }),
      null,
    );
    expect(asStaff.members).toEqual([]);
    expect(asStaff.roles).toEqual([
      { role: 'team_leader', active: true, revoked: true, team: riverside },
    ]);

    const own = await inContext({ person: raduPerson }, nothing, async (client) => {
      await client.query(
        `update application set status = 'withdrawn', withdrawn_at = now(), version = version + 1
          where person_id = $1 and season_id = $2`,
        [raduPerson, season],
      );
      return {
        members: await rowsIn(client, 'select id from team_member where person_id = $1', [
          raduPerson,
        ]),
        roles: await rolesOf(client, raduPerson),
      };
    });
    expect(own.members).toEqual([]);
    expect(own.roles).toEqual([
      { role: 'team_leader', active: true, revoked: true, team: riverside },
    ]);
  });

  test('a role of a team is not moved to another team', async () => {
    const role = await adminValue<string>(
      `select id::text as value from role_assignment
        where person_id = $1 and team_id = $2 and role = 'team_leader'`,
      [raduPerson, riverside],
    );
    const moved = await inContext(
      {},
      nothing,
      (client) =>
        refusalOf(
          client.query('update role_assignment set team_id = $2 where id = $1', [role, north]),
        ),
      null,
    );
    expect(moved).toEqual({ code: '23514', constraint: 'role_assignment_guard' });
    const same = await inContext(
      {},
      nothing,
      (client) =>
        refusalOf(
          client.query('update role_assignment set team_id = team_id where id = $1', [role]),
        ),
      null,
    );
    expect(same).toBeNull();
  });
});

describe('what a context reads of the teams', () => {
  const read = (hand: Hand): Promise<string[]> =>
    inContext(hand, nothing, async (client) =>
      (
        await rowsIn<{ person: string }>(
          client,
          'select person::text as person from team_candidates($1)',
          [season],
        )
      )
        .map((row) => row.person)
        .sort(),
    );

  test('team_candidates gives the accepted people of a season in reach, for teams.read or teams.manage', async () => {
    const accepted = (
      await adminRows<{ person: string }>(
        `select person_id::text as person from application where season_id = $1 and status = 'accepted'`,
        [season],
      )
    )
      .map((row) => row.person)
      .sort();
    expect(accepted.length).toBeGreaterThan(8);
    expect(accepted).not.toContain(notAccepted);
    expect(await read(manage([season]))).toEqual(accepted);
    expect(await read({ person: actor, purpose: 'teams.read', seasons: [season] })).toEqual(
      accepted,
    );
    // A context that reaches another place, or was made for another permission, sees nobody.
    expect(await read(manage([hill]))).toEqual([]);
    expect(await read({ person: actor, purpose: 'applications.read', seasons: [season] })).toEqual(
      [],
    );
    expect(await read({ person: actor })).toEqual([]);
  });

  const announced = (
    hand: Hand,
    setup: (client: pg.Client) => Promise<unknown> = nothing,
  ): Promise<string[]> =>
    inContext(hand, setup, async (client) =>
      (
        await rowsIn<{ member: string }>(
          client,
          'select member::text as member from team_announcements($1)',
          [season],
        )
      ).map((row) => row.member),
    );

  test('team_announcements gives the untold members of a published season, in a manage context in reach', async () => {
    expect(await announced(manage([season]))).toEqual([untoldMember]);
    const withAddress = await inContext(manage([season]), nothing, (client) =>
      rowsIn<{ email: string | null }>(client, 'select email from team_announcements($1)', [
        season,
      ]),
    );
    expect(withAddress.map((row) => row.email?.endsWith('@example.org'))).toEqual([true]);
    expect(await announced({ person: actor, purpose: 'teams.read', seasons: [season] })).toEqual(
      [],
    );
    expect(await announced(manage([hill]))).toEqual([]);
    // The permission held for the organisation is no purpose: a context made for another one gets no address.
    expect(
      await announced({
        person: actor,
        purpose: 'teams.read',
        permissions: ['teams.manage'],
        seasons: [season],
      }),
    ).toEqual([]);
    expect(await announced(manage([season]), unpublish)).toEqual([]);
  });

  const own = (person: string, hand: Hand = {}): Promise<{ teams: string[]; roster: string[] }> =>
    inContext({ person, ...hand }, nothing, async (client) => ({
      teams: (
        await rowsIn<{ team: string }>(client, 'select team::text as team from own_teams()')
      ).map((row) => row.team),
      roster: (
        await rowsIn<{ given_name: string }>(client, 'select given_name from team_roster($1)', [
          north,
        ])
      ).map((row) => row.given_name),
    }));

  test('own_teams and team_roster give the published teams of the context person, in an own context only', async () => {
    const mine = await own(toldPerson);
    expect(mine.teams).toEqual([north]);
    expect(mine.roster.length).toBeGreaterThan(1);
    expect(await own(toldPerson, manage([season], { person: toldPerson }))).toEqual({
      teams: [],
      roster: [],
    });
    // Someone of another team reads no roster of this one.
    expect((await own(raduPerson)).roster).toEqual([]);
    expect((await own(raduPerson)).teams).toEqual([riverside]);
    const unpublished = await inContext({ person: toldPerson }, unpublish, async (client) => ({
      teams: await rowsIn(client, 'select team from own_teams()'),
      roster: await rowsIn(client, 'select person from team_roster($1)', [north]),
    }));
    expect(unpublished).toEqual({ teams: [], roster: [] });
  });

  test('the roster gives an address and a phone to leaders and assistant leaders alone', async () => {
    const lines = await inContext(
      { person: toldPerson },
      (client) =>
        client.query(
          `update person_contact set phone = '+15550100' where person_id in
             (select person_id from team_member where team_id = $1)`,
          [north],
        ),
      (client) =>
        rowsIn<{ function: string; email: string | null; phone: string | null }>(
          client,
          'select function, email, phone from team_roster($1)',
          [north],
        ),
    );
    const leaders = lines.filter(
      (line) => line.function === 'leader' || line.function === 'assistant_leader',
    );
    const others = lines.filter(
      (line) => line.function !== 'leader' && line.function !== 'assistant_leader',
    );
    expect(leaders.length).toBeGreaterThan(0);
    expect(others.length).toBeGreaterThan(0);
    expect(leaders.every((line) => line.email !== null && line.phone !== null)).toBe(true);
    expect(others.every((line) => line.email === null && line.phone === null)).toBe(true);
  });

  test('a member reads their own membership only after the publication', async () => {
    const readOwn = (setup: (client: pg.Client) => Promise<unknown>): Promise<unknown[]> =>
      inContext({ person: toldPerson }, setup, (client) =>
        rowsIn(client, 'select id from team_member where person_id = $1', [toldPerson]),
      );
    expect(await readOwn(nothing)).toHaveLength(1);
    expect(await readOwn(unpublish)).toEqual([]);
  });

  test('a Team Leader with teams.read reads the members of their team only', async () => {
    const members = await inContext(
      { person: raduPerson, purpose: 'teams.read', teams: [riverside] },
      nothing,
      (client) =>
        rowsIn<{ team: string }>(client, 'select distinct team_id::text as team from team_member'),
    );
    expect(members).toEqual([{ team: riverside }]);
  });
});

describe('locations are written by a context that holds teams.manage somewhere', () => {
  const add = (hand: Hand): Promise<Refusal | null> =>
    inContext(hand, nothing, (client) =>
      refusalOf(client.query(`insert into location (name) values ('Example Meadow')`)),
    );

  test('teams.manage in a season or for the organisation may add and change; nothing else may', async () => {
    expect(await add(manage([season]))).toBeNull();
    expect(await add(manage([], { permissions: ['teams.manage'] }))).toBeNull();
    expect((await add({ person: actor, purpose: 'teams.read', seasons: [season] }))?.code).toBe(
      '42501',
    );
    expect((await add(manage([])))?.code).toBe('42501');
    expect((await add({ person: actor }))?.code).toBe('42501');

    const change = (hand: Hand): Promise<unknown[]> =>
      inContext(hand, nothing, (client) =>
        rowsIn(client, `update location set note = 'Changed' where id = $1 returning id`, [
          lakeside,
        ]),
      );
    expect(await change(manage([season]))).toHaveLength(1);
    expect(await change({ person: actor, purpose: 'teams.read', seasons: [season] })).toEqual([]);
    expect(await change(manage([]))).toEqual([]);
  });
});

describe('the age groups and the album of a team are checked by the database', () => {
  const check = (value: unknown): Promise<boolean> =>
    adminValue<boolean>('select team_age_groups($1::jsonb) as value', [JSON.stringify(value)]);

  test('team_age_groups accepts at most eight {from,to} ranges of 0 to 18 and nothing else', async () => {
    const range = (from: number): { from: number; to: number } => ({ from, to: from + 1 });
    expect(await check([])).toBe(true);
    expect(await check([{ from: 0, to: 0 }])).toBe(true);
    expect(await check([{ from: 17, to: 18 }])).toBe(true);
    expect(await check(Array.from({ length: 8 }, (_, index) => range(index)))).toBe(true);
    expect(await check(Array.from({ length: 9 }, (_, index) => range(index)))).toBe(false);
    expect(await check([{ from: 7, to: 6 }])).toBe(false);
    expect(await check([{ from: 4, to: 19 }])).toBe(false);
    expect(await check([{ from: -1, to: 3 }])).toBe(false);
    expect(await check([{ from: 4, to: 6, extra: 1 }])).toBe(false);
    expect(await check([{ from: 4 }])).toBe(false);
    expect(await check([{ from: '4', to: 6 }])).toBe(false);
    expect(await check([{ from: 1.5, to: 6 }])).toBe(false);
    expect(await check([[4, 6]])).toBe(false);
    expect(await check({ from: 4, to: 6 })).toBe(false);
  });

  test('the column refuses what the function refuses', async () => {
    const write = (groups: unknown): Promise<Refusal | null> =>
      inContext(manage([season]), nothing, (client) =>
        refusalOf(
          client.query('update team set age_groups = $2::jsonb where id = $1', [
            hill,
            JSON.stringify(groups),
          ]),
        ),
      );
    expect(await write([{ from: 4, to: 6 }])).toBeNull();
    expect((await write([{ from: 4, to: 19 }]))?.code).toBe('23514');
  });

  test('an album address is https, without spaces, of at most 500 characters', async () => {
    const write = (url: string): Promise<Refusal | null> =>
      inContext(manage([season]), nothing, (client) =>
        refusalOf(client.query('update team set album_url = $2 where id = $1', [hill, url])),
      );
    expect(await write('https://photos.example.org/album/1')).toBeNull();
    expect((await write('http://photos.example.org/album/1'))?.code).toBe('23514');
    expect((await write('https://photos.example.org/my album'))?.code).toBe('23514');
    const long = `https://photos.example.org/${'a'.repeat(500)}`;
    expect((await write(long))?.code).toBe('23514');
    const exact = `https://photos.example.org/${'a'.repeat(473)}`;
    expect(exact).toHaveLength(500);
    expect(await write(exact)).toBeNull();
  });
});

describe('the actor reads a team-scoped assignment with its season (team_season)', () => {
  test("a Team Leader's assignment carries the team and the season of the team", async () => {
    const actorOfRadu = await withClient(database.urls.app, (client) =>
      loadActor(client, raduPerson, { secondFactor: true }),
    );
    const leader = actorOfRadu?.assignments.find((line) => line.role === 'team_leader');
    expect(leader?.scope).toEqual({ type: 'team', id: riverside, season });
  });
});
