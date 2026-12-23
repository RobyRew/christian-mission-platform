/**
 * Rules of P2-15 (docs/hardening.md, "P2-15 — the links between the parts") that live in the code that reads
 * the travel and the contribution of an application, the travel of a team, the team of a person, and the
 * clone of a season. The seed gives the season summer-camps-2027 (registration open, twelve accepted people,
 * seven travel details, six contributions). Rows are written as the superuser; each reading runs as `app_rw`
 * in a context made by hand. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { cloneParts, cloneSeason } from '../../season/src/clone.ts';
import { teamOfPerson } from '../../season/src/teams/teams.ts';
import { readApplicationContribution } from '../src/trip/contributions.ts';
import { readApplicationTravel, readTeamTravel } from '../src/trip/travel.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let app: pg.Pool;
let actor: string;
let open: string;
let archived: string;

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

/** A context of the actor made for `purpose`, holding `permissions` for the organisation or the places named. */
function made(
  purpose: string,
  permissions: readonly string[],
  scope: { seasons?: string[]; teams?: string[]; conditions?: string[] } = {},
): Context {
  return {
    actor: {
      person: actor,
      purpose,
      permissions,
      regions: [],
      seasons: scope.seasons ?? [],
      teams: scope.teams ?? [],
      conditions: scope.conditions,
    },
  };
}

function inApp<T>(context: Context, work: (client: pg.ClientBase) => Promise<T>): Promise<T> {
  return withContext(app, context, work);
}

/** How many reads of `subject` the log holds whose filter names `needle`, and the row count of the last. */
async function logged(
  subject: string,
  needle: string,
): Promise<{ events: number; rows: number | undefined }> {
  const rows = await adminRows<{ row_count: number }>(
    `select row_count from data_access_event
      where subject = $1 and kind = 'read' and filter::text like '%' || $2 || '%' order by id`,
    [subject, needle],
  );
  return { events: rows.length, rows: rows.at(-1)?.row_count };
}

async function accepted(
  filter: string,
  order = 'a.id',
): Promise<{ application: string; person: string }> {
  const [row] = await adminRows<{ application: string; person: string }>(
    `select a.id::text as application, a.person_id::text as person from application a
      where a.season_id = $1 and ${filter} order by ${order} limit 1`,
    [open],
  );
  if (row === undefined) throw new Error(`The seed gives no application where ${filter}`);
  return row;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  actor = await adminValue<string>(
    `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
     returning id::text as value`,
  );
  open = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  archived = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2025'`,
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('readApplicationTravel', () => {
  const staff = (): Context => made('applications.read', ['applications.read']);

  test('gives the person and the travel of an accepted application and records the read', async () => {
    const target = await accepted(
      `a.status = 'accepted' and exists (select from travel_details t where t.application_id = a.id)`,
    );
    const before = await logged('travel_details', target.application);
    const read = await inApp(staff(), (client) =>
      readApplicationTravel(client, target.application),
    );
    expect(read?.person).toBe(target.person);
    expect(read?.travel).not.toBeNull();
    const after = await logged('travel_details', target.application);
    expect(after.events).toBe(before.events + 1);
    expect(after.rows).toBe(1);
  });

  test('gives null for an application that is not accepted, one out of reach, and an id that is none', async () => {
    const submitted = await accepted(`a.status = 'submitted'`);
    const target = await accepted(
      `a.status = 'accepted' and exists (select from travel_details t where t.application_id = a.id)`,
    );
    expect(
      await inApp(staff(), (client) => readApplicationTravel(client, submitted.application)),
    ).toBeNull();
    expect(
      await inApp(made('applications.read', [], { seasons: [archived] }), (client) =>
        readApplicationTravel(client, target.application),
      ),
    ).toBeNull();
    expect(await inApp(staff(), (client) => readApplicationTravel(client, 'not-an-id'))).toBeNull();
  });
});

describe('readTeamTravel', () => {
  test('returns only the rows the context opens, keyed by person, and records the read', async () => {
    const [chosen] = await adminRows<{ season: string; team: string }>(
      `select m.season_id::text as season, m.team_id::text as team
         from team_member m
         join application a on a.person_id = m.person_id and a.season_id = m.season_id
         join travel_details t on t.application_id = a.id
        group by m.season_id, m.team_id order by count(*) desc, m.team_id limit 1`,
    );
    if (chosen === undefined) throw new Error('The seed gives no team whose members gave travel');
    await adminRows(
      `insert into team_publication (season_id, published_by, announced_by) values ($1, $2, $2)
       on conflict do nothing`,
      [chosen.season, actor],
    );
    const members = (
      await adminRows<{ person: string }>(
        `select t.person_id::text as person from travel_details t
          where t.season_id = $1 and exists (select from team_member m
                where m.person_id = t.person_id and m.season_id = t.season_id and m.team_id = $2)`,
        [chosen.season, chosen.team],
      )
    ).map((row) => row.person);
    const everyone = (
      await adminRows<{ person: string }>(
        `select person_id::text as person from travel_details where season_id = $1`,
        [chosen.season],
      )
    ).map((row) => row.person);
    expect(everyone.length).toBeGreaterThan(members.length);

    const before = await logged('travel_details', chosen.season);
    const leader = made('applications.read', [], {
      teams: [chosen.team],
      conditions: ['assignments_published'],
    });
    const found = await inApp(leader, (client) => readTeamTravel(client, chosen.season, everyone));
    expect([...found.keys()].sort()).toEqual([...members].sort());
    const after = await logged('travel_details', chosen.season);
    expect(after.events).toBe(before.events + 1);
    expect(after.rows).toBe(members.length);
  });
});

describe('readApplicationContribution', () => {
  test('reads one row under read_contribution or contributions.set and records the read', async () => {
    const target = await accepted(`a.status = 'accepted'`, 'a.id desc');
    for (const permission of ['applications.read_contribution', 'contributions.set']) {
      const before = await logged('contribution', target.application);
      const row = await inApp(made(permission, [permission]), (client) =>
        readApplicationContribution(client, open, target.application),
      );
      expect(row?.application, permission).toBe(target.application);
      const after = await logged('contribution', target.application);
      expect(after.events, permission).toBe(before.events + 1);
      expect(after.rows, permission).toBe(1);
    }
  });

  test('gives null under another permission, for another season, and for an application not accepted', async () => {
    const target = await accepted(`a.status = 'accepted'`);
    const submitted = await accepted(`a.status = 'submitted'`);
    const staff = made('applications.read_contribution', ['applications.read_contribution']);
    expect(
      await inApp(made('applications.read', ['applications.read']), (client) =>
        readApplicationContribution(client, open, target.application),
      ),
    ).toBeNull();
    expect(
      await inApp(made('contributions.set', [], { seasons: [archived] }), (client) =>
        readApplicationContribution(client, open, target.application),
      ),
    ).toBeNull();
    expect(
      await inApp(staff, (client) =>
        readApplicationContribution(client, open, submitted.application),
      ),
    ).toBeNull();
  });
});

describe('teamOfPerson', () => {
  test("gives the person's team in the season under teams.read, and null for no team or bad ids", async () => {
    const [member] = await adminRows<{ person: string; team: string }>(
      `select person_id::text as person, team_id::text as team from team_member
        where season_id = $1 order by id limit 1`,
      [open],
    );
    if (member === undefined) throw new Error('The seed gives no team member');
    const reader = made('teams.read', ['teams.read']);
    const before = await logged('team_member', member.person);
    const found = await inApp(reader, (client) => teamOfPerson(client, open, member.person));
    expect(found?.id).toBe(member.team);
    const after = await logged('team_member', member.person);
    expect(after.events).toBe(before.events + 1);
    expect(after.rows).toBe(1);
    expect(await inApp(reader, (client) => teamOfPerson(client, open, actor))).toBeNull();
    expect(await inApp(reader, (client) => teamOfPerson(client, 'nope', member.person))).toBeNull();
    expect(await inApp(reader, (client) => teamOfPerson(client, open, 'nope'))).toBeNull();
    // Another permission opens no team.
    expect(
      await inApp(made('applications.read', ['applications.read']), (client) =>
        teamOfPerson(client, open, member.person),
      ),
    ).toBeNull();
  });
});

describe('the clone of a season and its hidden categories', () => {
  test('counts the categories the source hides and copies them into the new season', async () => {
    // The seed may hide one already: the source hides these two besides.
    const some = await adminRows<{ id: string }>(
      `select id::text as id from expense_category order by id limit 2`,
    );
    for (const { id } of some) {
      await adminRows(
        `insert into expense_category_hidden (season_id, category_id) values ($1, $2)
         on conflict do nothing`,
        [open, id],
      );
    }
    const categories = (
      await adminRows<{ id: string }>(
        `select category_id::text as id from expense_category_hidden where season_id = $1 order by 1`,
        [open],
      )
    ).map((row) => row.id);
    expect(categories.length).toBeGreaterThanOrEqual(2);
    const manager = made('seasons.manage', ['seasons.manage']);
    const counted = await inApp(manager, (client) => cloneParts(client, open));
    expect(counted.categories).toBe(categories.length);

    const made2 = await inApp(manager, (client) =>
      cloneSeason(client, {
        input: {
          source: open,
          slug: 'example-clone-2028',
          name: { en: 'Example Clone' },
          years: 1,
        },
        personId: actor,
      }),
    );
    expect(made2.copied.categories).toBe(categories.length);
    const copied = await adminRows<{ id: string }>(
      `select category_id::text as id from expense_category_hidden where season_id = $1 order by 1`,
      [made2.season.id],
    );
    expect(copied.map((row) => row.id)).toEqual(categories);
  });
});
