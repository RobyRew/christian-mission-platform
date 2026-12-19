/**
 * The hardening reviews H2 and H3 on the teams (docs/hardening.md, "Hardening review H2 and H3": P2-03.1 to
 * P2-03.5, P4-01.1 and P4-01.2), each as a test of 0066_team_access.sql. The seed gives the featured season
 * (live, its teams published: Example Village North with a waiting Team Leader and an active Assistant
 * Leader, Example Riverside with an active Team Leader and a member not yet told, Example Hill empty) and an
 * archived season without teams. Each question runs on one connection as the superuser, which writes what
 * the question needs outside any context, then becomes `app_rw` with a context written by hand as
 * `withContext` writes it; everything is rolled back after. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { financeRefusalOf } from '../../season/src/finance/errors.ts';
import { teamRefusalOf } from '../../season/src/teams/errors.ts';
import { publishAssignments } from '../../season/src/teams/publish.ts';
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

/**
 * Moves the featured season forward one state at a time to archived, in a context made for seasons.manage
 * for the organisation, as the season's guard asks (0016). The work after it writes a context of its own.
 */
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
let archived: string;
let north: string;
let riverside: string;
let hill: string;
let lakeside: string;
// Placed by the seed: a told helper of Example Village North, and Riverside's helper not yet told.
let toldMember: string;
let toldPerson: string;
let untoldMember: string;
// Riverside's active Team Leader, and North's waiting one.
let raduPerson: string;
let raduRole: string;
let nadiaPerson: string;
// Made here: the staff member who acts, and a person of the staff kind.
let actor: string;
let outsider: string;

/** A context made for teams.manage that reaches `seasons`. */
function manage(seasons: string[], extra: Partial<Hand> = {}): Hand {
  return { person: actor, purpose: 'teams.manage', seasons, ...extra };
}

/** The person of a membership. */
function personOf(member: string): Promise<string> {
  return adminValue<string>('select person_id::text as value from team_member where id = $1', [
    member,
  ]);
}

async function addPerson(givenName: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [givenName],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });

  season = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  archived = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2025' and state = 'archived'`,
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
  [toldMember, toldPerson] = await adminRows<{ id: string; person: string }>(
    `select id::text as id, person_id::text as person from team_member
      where team_id = $1 and function = 'helper' and notified_at is not null order by id limit 1`,
    [north],
  ).then(([row]) => {
    if (row === undefined) throw new Error('The seed gives no told helper');
    return [row.id, row.person];
  });
  untoldMember = await adminValue<string>(
    `select id::text as value from team_member where team_id = $1 and notified_at is null`,
    [riverside],
  );
  [raduPerson, raduRole] = await adminRows<{ person: string; role: string }>(
    `select person_id::text as person, id::text as role from role_assignment
      where team_id = $1 and role = 'team_leader' and active and revoked_at is null`,
    [riverside],
  ).then(([row]) => {
    if (row === undefined) throw new Error('The seed gives no active Team Leader');
    return [row.person, row.role];
  });
  nadiaPerson = await adminValue<string>(
    `select person_id::text as value from role_assignment
      where team_id = $1 and role = 'team_leader' and not active and revoked_at is null`,
    [north],
  );
  actor = await addPerson('Ilie');
  outsider = await addPerson('Olga');
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('under teams.manage a person changes in their experience level alone (P2-03.1)', () => {
  test("an update of a member's name, birth date or city reaches no row", async () => {
    const changed = await inContext(manage([season]), nothing, (client) =>
      rowsIn(
        client,
        `update person set given_name = 'Changed', birth_date = '2000-01-01', city = 'Elsewhere'
          where id = $1 returning id`,
        [toldPerson],
      ),
    );
    expect(changed).toEqual([]);
  });

  test('the guard refuses another column under teams.manage, through any policy that opens the row', async () => {
    // A context made for teams.manage that also holds applications.decide for the organisation reaches a
    // person of the staff kind through `person_merge` (0032).
    const refusal = await inContext(
      manage([season], { permissions: ['applications.decide'] }),
      nothing,
      (client) =>
        refusalOf(client.query(`update person set city = 'Elsewhere' where id = $1`, [outsider])),
    );
    expect(refusal).toEqual({ code: '23514', constraint: 'person_team_guard' });
    // The level too, outside `team_set_level`: that context reaches people of no season it places.
    const level = await inContext(
      manage([season], { permissions: ['applications.decide'] }),
      nothing,
      (client) =>
        refusalOf(client.query('update person set experience_level = 2 where id = $1', [outsider])),
    );
    expect(level).toEqual({ code: '23514', constraint: 'person_team_guard' });
  });

  test("team_set_level sets the level of a member in reach, refuses one's own, and reaches nobody else", async () => {
    const result = await inContext(manage([season]), nothing, async (client) => {
      const [set] = await rowsIn<{ changed: boolean }>(
        client,
        'select team_set_level($1, 3::smallint) as changed',
        [toldPerson],
      );
      const [away] = await rowsIn<{ changed: boolean }>(
        client,
        'select team_set_level($1, 2::smallint) as changed',
        [outsider],
      );
      const [level] = await rowsIn<{ level: number; city: string | null }>(
        client,
        'select experience_level as level from team_candidates($1) where person = $2',
        [season, toldPerson],
      );
      return { set: set?.changed, away: away?.changed, level: level?.level };
    });
    expect(result).toEqual({ set: true, away: false, level: 3 });

    // Another level than the member's own, so that the call changes it.
    const own = await inContext(manage([season], { person: toldPerson }), nothing, (client) =>
      refusalOf(
        client.query(
          `select team_set_level($1, (select case when experience_level = 1 then 2 else 1 end
                                          from team_candidates($2) where person = $1)::smallint)`,
          [toldPerson, season],
        ),
      ),
    );
    expect(own).toEqual({ code: '23514', constraint: 'person_experience_guard' });
  });
});

describe('under teams.manage no column of a person is read but through the functions (P2-03.2)', () => {
  test("a member's birth date and city are not readable; the board's function still gives the member", async () => {
    const result = await inContext(manage([season]), nothing, async (client) => ({
      row: await rowsIn(client, 'select birth_date, city from person where id = $1', [toldPerson]),
      board: await rowsIn<{ person: string }>(
        client,
        'select person::text as person from team_candidates($1) where person = $2',
        [season, toldPerson],
      ),
    }));
    expect(result.row).toEqual([]);
    expect(result.board).toEqual([{ person: toldPerson }]);
  });
});

describe("a team's row is read through a role on it that stands, in one's own context (P2-03.3)", () => {
  const readRiverside = (client: pg.Client): Promise<unknown[]> =>
    rowsIn(client, 'select id from team where id = $1', [riverside]);

  test('the leader reads it while the role stands; a waiting Team Leader reads theirs too', async () => {
    expect(await inContext({ person: raduPerson }, nothing, readRiverside)).toHaveLength(1);
    expect(
      await inContext({ person: nadiaPerson }, nothing, (client) =>
        rowsIn(client, 'select id from team where id = $1', [north]),
      ),
    ).toHaveLength(1);
  });

  test('once the leader leaves the team and the role is revoked, the row is not read', async () => {
    const rows = await inContext(
      { person: raduPerson },
      (client) =>
        client.query('delete from team_member where person_id = $1 and season_id = $2', [
          raduPerson,
          season,
        ]),
      readRiverside,
    );
    expect(rows).toEqual([]);
  });

  test('in a context made for a permission, the role opens nothing', async () => {
    const rows = await inContext(
      { person: raduPerson, purpose: 'money.view', teams: [riverside] },
      nothing,
      readRiverside,
    );
    expect(rows).toEqual([]);
  });
});

describe("a member's mark is set once, and nothing of an archived season changes (P2-03.4)", () => {
  test('a mark is not cleared, nor set to another moment', async () => {
    const cleared = await inContext(manage([season]), nothing, (client) =>
      refusalOf(
        client.query('update team_member set notified_at = null where id = $1', [toldMember]),
      ),
    );
    expect(cleared).toEqual({ code: '23514', constraint: 'team_member_guard' });
    const moved = await inContext(manage([season]), nothing, (client) =>
      refusalOf(
        client.query(
          `update team_member set notified_at = now() - interval '1 day' where id = $1`,
          [untoldMember],
        ),
      ),
    );
    expect(moved).toEqual({ code: '23514', constraint: 'team_member_guard' });
  });

  test('a member not yet told is marked now (the control)', async () => {
    const marked = await inContext(manage([season]), nothing, (client) =>
      rowsIn(client, 'update team_member set notified_at = now() where id = $1 returning id', [
        untoldMember,
      ]),
    );
    expect(marked).toHaveLength(1);
  });

  test('no mark is written in an archived season', async () => {
    const refusal = await inContext(manage([season]), archiveSeason, (client) =>
      refusalOf(
        client.query('update team_member set notified_at = now() where id = $1', [untoldMember]),
      ),
    );
    expect(refusal).toEqual({ code: '23514', constraint: 'team_member_archived' });
  });

  test('nobody chooses their own function, nor dates or clears their own mark', async () => {
    const untoldPerson = await personOf(untoldMember);
    const own = manage([season], { person: untoldPerson });
    const moved = await inContext(own, nothing, (client) =>
      refusalOf(
        client.query(`update team_member set function = 'teacher' where id = $1`, [untoldMember]),
      ),
    );
    expect(moved).toEqual({ code: '23514', constraint: 'team_member_self' });
    // The first mark of one's own row passes the self check with nothing else of the row changed.
    const markedWithMore = await inContext(own, nothing, (client) =>
      refusalOf(
        client.query(
          `update team_member set notified_at = now(), updated_at = now() - interval '1 hour'
            where id = $1`,
          [untoldMember],
        ),
      ),
    );
    expect(markedWithMore).toEqual({ code: '23514', constraint: 'team_member_self' });
    const dated = await inContext(own, nothing, (client) =>
      refusalOf(
        client.query(
          `update team_member set notified_at = now() - interval '1 day' where id = $1`,
          [untoldMember],
        ),
      ),
    );
    expect(dated).toEqual({ code: '23514', constraint: 'team_member_guard' });
    const told = await personOf(toldMember);
    const cleared = await inContext(manage([season], { person: told }), nothing, (client) =>
      refusalOf(
        client.query('update team_member set notified_at = null where id = $1', [toldMember]),
      ),
    );
    expect(cleared).toEqual({ code: '23514', constraint: 'team_member_self' });
  });

  test('an announcement by a staff member placed in a team of the season completes, their own mark too', async () => {
    // The announcer is Riverside's member not yet told, in a context made for teams.manage; the season's
    // assignments are published by the seed, so this is an announcement.
    const announcer = await personOf(untoldMember);
    const result = await inContext(
      manage([season], { person: announcer }),
      nothing,
      async (client) => {
        const announcement = await publishAssignments(client, {
          season,
          href: 'https://app.example.org/portal/teams',
          settings: {
            orgName: 'Example Mission',
            allowedOrigins: ['https://app.example.org', 'https://www.example.org'],
            appOrigin: 'https://app.example.org',
          },
        });
        const marks = await rowsIn<{ marked: boolean }>(
          client,
          'select notified_at is not null as marked from team_member where id = $1',
          [untoldMember],
        );
        return { reached: announcement.told + announcement.unreachable, marks };
      },
    );
    expect(result).toEqual({ reached: 1, marks: [{ marked: true }] });
  });
});

describe('a team role changes only by the sync of its team (P2-03.5)', () => {
  const granter: () => Hand = () => ({
    person: actor,
    purpose: 'roles.assign',
    permissions: ['roles.assign'],
  });

  test('a context made for roles.assign neither revokes nor ends a Team Leader role', async () => {
    const revoked = await inContext(granter(), nothing, (client) =>
      refusalOf(
        client.query(
          'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
          [raduRole, actor],
        ),
      ),
    );
    expect(revoked).toEqual({ code: '23514', constraint: 'role_assignment_team' });
    const ended = await inContext(granter(), nothing, (client) =>
      refusalOf(
        client.query(
          `update role_assignment set ends_at = now() + interval '1 day' where id = $1`,
          [raduRole],
        ),
      ),
    );
    expect(ended).toEqual({ code: '23514', constraint: 'role_assignment_team' });
  });

  test('a context of another purpose, or of none, whose permissions hold roles.assign neither revokes nor ends it', async () => {
    // `role_assignment_change` (0013, 0016) opens the row to any context whose permissions hold
    // roles.assign (`ctx_has`), whatever it was made for: the first branch of 0066 names the purpose
    // roles.assign alone, and the second refuses the rest.
    for (const purpose of ['seasons.manage', undefined]) {
      const hand: Hand = { person: actor, permissions: ['roles.assign', 'seasons.manage'] };
      if (purpose !== undefined) hand.purpose = purpose;
      const revoked = await inContext(hand, nothing, (client) =>
        refusalOf(
          client.query(
            'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
            [raduRole, actor],
          ),
        ),
      );
      expect({ purpose, revoked }).toEqual({
        purpose,
        revoked: { code: '23514', constraint: 'role_assignment_team' },
      });
      const ended = await inContext(hand, nothing, (client) =>
        refusalOf(
          client.query(
            `update role_assignment set ends_at = now() + interval '1 day' where id = $1`,
            [raduRole],
          ),
        ),
      );
      expect({ purpose, ended }).toEqual({
        purpose,
        ended: { code: '23514', constraint: 'role_assignment_team' },
      });
    }
  });

  test('the sync still revokes it when the function goes (the control)', async () => {
    const revoked = await inContext(manage([season]), nothing, async (client) => {
      await client.query(`update team_member set function = 'helper' where person_id = $1`, [
        raduPerson,
      ]);
      // The assignment is read as the superuser: a context made for teams.manage does not read it.
      await client.query('reset role');
      return rowsIn<{ revoked: boolean }>(
        client,
        'select revoked_at is not null as revoked from role_assignment where id = $1',
        [raduRole],
      );
    });
    expect(revoked).toEqual([{ revoked: true }]);
  });

  test('a delegator still revokes their own delegation of it (the control)', async () => {
    const delegate = await addPerson('Delia');
    const changed = await inContext(
      { person: raduPerson },
      (client) =>
        client.query(
          `insert into role_assignment (id, person_id, role, scope_type, team_id, starts_at, granted_by,
                                        delegated_from, permission, active)
           values ('5eed0266-0000-4000-8000-000000000001', $2, 'team_leader', 'team', $3,
                   now() - interval '1 hour', $1, $4, 'teams.read', true)`,
          [raduPerson, delegate, riverside, raduRole],
        ),
      (client) =>
        rowsIn(
          client,
          `update role_assignment set revoked_at = now(), revoked_by = $1
            where id = '5eed0266-0000-4000-8000-000000000001' returning id`,
          [raduPerson],
        ),
    );
    expect(changed).toHaveLength(1);
  });
});

describe('no publication or announcement in an archived season (P4-01.1)', () => {
  test('a publication of an archived season is refused', async () => {
    const refusal = await inContext(manage([archived]), nothing, (client) =>
      refusalOf(client.query('insert into team_publication (season_id) values ($1)', [archived])),
    );
    expect(refusal).toEqual({ code: '23514', constraint: 'team_publication_archived' });
  });

  test('an announcement of a season archived since its publication is refused', async () => {
    const refusal = await inContext(manage([season]), archiveSeason, (client) =>
      refusalOf(
        client.query(
          `update team_publication set announced_at = now(), announced_by = ctx_person()
              where season_id = $1`,
          [season],
        ),
      ),
    );
    expect(refusal).toEqual({ code: '23514', constraint: 'team_publication_archived' });
  });
});

describe('a team of an archived season is not added, changed or removed (P4-01.2)', () => {
  test('adding one is refused', async () => {
    const refusal = await inContext(manage([archived]), nothing, (client) =>
      refusalOf(
        client.query(
          `insert into team (season_id, location_id, name) values ($1, $2, 'Example Lakeside')`,
          [archived, lakeside],
        ),
      ),
    );
    expect(refusal).toEqual({ code: '23514', constraint: 'team_archived' });
  });

  test('renaming one and removing an empty one are refused', async () => {
    const renamed = await inContext(manage([season]), archiveSeason, (client) =>
      refusalOf(
        client.query(`update team set name = name || ' x', version = version + 1 where id = $1`, [
          north,
        ]),
      ),
    );
    expect(renamed).toEqual({ code: '23514', constraint: 'team_archived' });
    const removed = await inContext(manage([season]), archiveSeason, (client) =>
      refusalOf(client.query('delete from team where id = $1', [hill])),
    );
    expect(removed).toEqual({ code: '23514', constraint: 'team_archived' });
  });

  test("a live season's team still changes, and retention still removes an archived season's (the controls)", async () => {
    const renamed = await inContext(manage([season]), nothing, (client) =>
      rowsIn(client, `update team set name = 'Example Hill Two' where id = $1 returning id`, [
        hill,
      ]),
    );
    expect(renamed).toHaveLength(1);
    // An empty team with nothing of the season's money on it, added before the season is archived.
    const empty = '5eed0266-0000-4000-8000-000000000002';
    const removed = await inContext(
      { system: 'retention' },
      async (client) => {
        await client.query(
          `insert into team (id, season_id, location_id, name) values ($1, $2, $3, 'Example Lakeside')`,
          [empty, season, lakeside],
        );
        await archiveSeason(client);
      },
      (client) => rowsIn(client, 'delete from team where id = $1 returning id', [empty]),
      null,
    );
    expect(removed).toHaveLength(1);
  });
});

describe('the refusals of 0066 and 0068 are named where the code maps them (second round)', () => {
  test('the teams map gives archived for a team or a publication of an archived season', async () => {
    const team = await inContext(manage([archived]), nothing, (client) =>
      refusalOf(
        client.query(
          `insert into team (season_id, location_id, name) values ($1, $2, 'Example Lakeside')`,
          [archived, lakeside],
        ),
      ),
    );
    const publication = await inContext(manage([archived]), nothing, (client) =>
      refusalOf(client.query('insert into team_publication (season_id) values ($1)', [archived])),
    );
    expect([teamRefusalOf(team)?.code, teamRefusalOf(publication)?.code]).toEqual([
      'archived',
      'archived',
    ]);
  });

  test("the teams map gives not_found for a person's other column and a team role changed by hand", async () => {
    const person = await inContext(
      manage([season], { permissions: ['applications.decide'] }),
      nothing,
      (client) =>
        refusalOf(client.query(`update person set city = 'Elsewhere' where id = $1`, [outsider])),
    );
    const role = await inContext(
      { person: actor, purpose: 'roles.assign', permissions: ['roles.assign'] },
      nothing,
      (client) =>
        refusalOf(
          client.query(
            'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
            [raduRole, actor],
          ),
        ),
    );
    expect([person?.constraint, role?.constraint]).toEqual([
      'person_team_guard',
      'role_assignment_team',
    ]);
    expect([teamRefusalOf(person)?.code, teamRefusalOf(role)?.code]).toEqual([
      'not_found',
      'not_found',
    ]);
  });

  test("the money map gives not_found for a void out of advances.record's reach (0068)", () => {
    // The refusal as the driver gives it; h3-money.integration.test.ts drives the statement itself.
    const refusal = { code: '23514', constraint: 'cash_advance_void_reach' };
    expect(financeRefusalOf(refusal)?.code).toBe('not_found');
  });
});
