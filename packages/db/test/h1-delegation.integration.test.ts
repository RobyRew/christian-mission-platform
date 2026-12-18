/**
 * The hardening review H1 (docs/hardening.md, "Hardening review H1"), findings P2-11.2, P2-11.3, P2-11.4,
 * P2-11.7, P2-11.8, P2-14.2 and P1-13.3, each as a test of 0062_delegation_filters.sql: what a one-permission
 * delegation counts for where the database asks who holds a role, a delegation's end, the chat's roster
 * question and the health group of an archived season. Every row is written as the superuser; every question
 * is asked as `app_rw` in a context made by hand, or as the superuser for the owner's own functions.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type ActorContext, type Context, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const GUARD = { code: '23514', constraint: 'role_assignment_guard' };

let database: MigratedDatabase;
let pool: pg.Pool;

async function asAdmin<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  return withClient(database.urls.admin, work);
}

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return asAdmin(async (client) => {
    const result = await client.query<{ value: T }>(text, values);
    const row = result.rows[0];
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

async function asApp<T>(context: Context, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return withContext(pool, context, work);
}

async function appValue<T>(context: Context, text: string, values: unknown[] = []): Promise<T> {
  return asApp(context, async (client) => {
    const result = await client.query<{ value: T }>(text, values);
    return result.rows[0]?.value as T;
  });
}

/** A context of `person` made for `purpose`, held for the organisation. */
function handMade(
  person: string,
  purpose: string | undefined,
  permissions: readonly string[],
  extra: Partial<ActorContext> = {},
): Context {
  return {
    actor: { person, purpose, permissions, regions: [], seasons: [], teams: [], ...extra },
  };
}

async function addPerson(givenName: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [givenName],
  );
}

async function addSeason(state: string, slug: string): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', $2,
             current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [slug, state],
  );
}

interface Assignment {
  person: string;
  role: string;
  season?: string;
  active?: boolean;
  /** For a delegation: the source row, its one permission (none for the whole role) and its granter. */
  source?: string;
  permission?: string;
  grantedBy?: string;
  /** An end as an interval from now, `10 days`; none when left out. */
  endsIn?: string;
}

/** An assignment written as the superuser, as the seed writes its own; returns its id. */
async function give(row: Assignment): Promise<string> {
  return adminValue<string>(
    `insert into role_assignment (person_id, role, scope_type, season_id, active, delegated_from, permission,
                                  granted_by, ends_at)
     values ($1, $2, case when $3::uuid is null then 'org' else 'season' end, $3::uuid, $4, $5::uuid, $6,
             $7::uuid, case when $8::text is null then null else date_trunc('second', now()) + $8::interval end)
     returning id::text as value`,
    [
      row.person,
      row.role,
      row.season ?? null,
      row.active ?? true,
      row.source ?? null,
      row.permission ?? null,
      row.grantedBy ?? null,
      row.endsIn ?? null,
    ],
  );
}

/** What the database answered to a statement run as `app_rw` in `context`. */
async function answerOf(
  context: Context,
  text: string,
  values: unknown[],
): Promise<{ changed: number } | { code: string | undefined; constraint: string | undefined }> {
  try {
    const result = await asApp(context, (client) => client.query(text, values));
    return { changed: result.rowCount ?? 0 };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  pool = createPool(database.urls.app, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('a one-permission delegation counts only for its permission (P2-11.2, .3, .4)', () => {
  let season: string;
  let coordinator: string;
  let coordinatorRow: string;
  let seasonCoordinatorRow: string;
  let treasurer: string;
  let treasurerRow: string;

  beforeAll(async () => {
    season = await addSeason('preparation', 'example-h1-delegation');
    coordinator = await addPerson('Alma');
    coordinatorRow = await give({ person: coordinator, role: 'coordinator' });
    seasonCoordinatorRow = await give({ person: coordinator, role: 'coordinator', season });
    treasurer = await addPerson('Toma');
    treasurerRow = await give({ person: treasurer, role: 'treasurer' });
  }, LONG_TIMEOUT);

  test('P2-11.2: a delegation of testimonials.moderate records no guardian consent', async () => {
    const bravo = await addPerson('Bravo');
    await give({
      person: bravo,
      role: 'coordinator',
      source: coordinatorRow,
      permission: 'testimonials.moderate',
      grantedBy: coordinator,
    });
    const recorder = (person: string): Promise<boolean> =>
      appValue<boolean>(
        handMade(person, 'testimonials.moderate', ['testimonials.moderate']),
        'select testimonial_guardian_recorder() as value',
      );

    expect(await recorder(bravo)).toBe(false);
    // The controls: the whole role, and a delegation of that very permission.
    expect(await recorder(coordinator)).toBe(true);
    const carla = await addPerson('Carla');
    await give({
      person: carla,
      role: 'coordinator',
      source: coordinatorRow,
      permission: 'applications.record_consent',
      grantedBy: coordinator,
    });
    expect(await recorder(carla)).toBe(true);
  });

  test("P2-11.3: a delegation of one permission puts nobody in a season's chat as staff", async () => {
    const foxtrot = await addPerson('Foxtrot');
    await give({
      person: foxtrot,
      role: 'coordinator',
      season,
      source: seasonCoordinatorRow,
      permission: 'money.view',
      grantedBy: coordinator,
    });
    const staffRole = (person: string): Promise<string | null> =>
      adminValue<string | null>('select chat_staff_role($1, $2) as value', [person, season]);

    expect(await staffRole(foxtrot)).toBeNull();
    expect(await staffRole(coordinator)).toBe('coordinator');
    // A delegation of the whole role is a holder of it.
    const golf = await addPerson('Golf');
    await give({
      person: golf,
      role: 'coordinator',
      season,
      source: seasonCoordinatorRow,
      grantedBy: coordinator,
    });
    expect(await staffRole(golf)).toBe('coordinator');
  });

  test('P2-11.4: an expense of a one-permission Treasurer delegate is not entered by a Treasurer', async () => {
    const echo = await addPerson('Echo');
    await give({
      person: echo,
      role: 'treasurer',
      source: treasurerRow,
      permission: 'money.view',
      grantedBy: treasurer,
    });
    const byTreasurer = (person: string): Promise<boolean> =>
      adminValue<boolean>('select expense_entered_by_treasurer($1, $2) as value', [person, season]);

    expect(await byTreasurer(echo)).toBe(false);
    expect(await byTreasurer(treasurer)).toBe(true);
  });
});

describe("a delegation's end follows its source alone (P2-11.7)", () => {
  let delegator: string;
  let source: string;
  let delegation: string;
  let granter: string;

  beforeAll(async () => {
    delegator = await addPerson('Delia');
    source = await give({ person: delegator, role: 'coordinator', endsIn: '10 days' });
    const delegate = await addPerson('Dan');
    delegation = await give({
      person: delegate,
      role: 'coordinator',
      source,
      permission: 'money.view',
      grantedBy: delegator,
      endsIn: '10 days',
    });
    granter = await addPerson('Grigore');
    await give({ person: granter, role: 'director' });
  }, LONG_TIMEOUT);

  const endOf = (id: string): Promise<Date | null> =>
    adminValue<Date | null>('select ends_at as value from role_assignment where id = $1', [id]);

  test('a granter neither takes the end away nor moves it past the source', async () => {
    const context = handMade(granter, 'roles.assign', ['roles.assign']);
    const before = await endOf(delegation);

    expect(
      await answerOf(context, 'update role_assignment set ends_at = null where id = $1', [
        delegation,
      ]),
    ).toEqual(GUARD);
    expect(
      await answerOf(
        context,
        `update role_assignment set ends_at = ends_at + interval '20 days' where id = $1`,
        [delegation],
      ),
    ).toEqual(GUARD);
    expect(await endOf(delegation)).toEqual(before);
  });

  test('the source still brings it back to its end, and a granter still revokes it', async () => {
    await asAdmin((client) =>
      client.query(
        `update role_assignment set ends_at = ends_at - interval '5 days' where id = $1`,
        [source],
      ),
    );
    expect(await endOf(delegation)).toEqual(await endOf(source));

    const context = handMade(granter, 'roles.assign', ['roles.assign']);
    expect(
      await answerOf(
        context,
        'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
        [delegation, granter],
      ),
    ).toEqual({ changed: 1 });
  });
});

describe("a survey's audience by role (P2-11.8)", () => {
  test('a role still waiting for its second factor is not of the audience', async () => {
    const season = await addSeason('preparation', 'example-h1-survey');
    const manager = await addPerson('Mara');
    const waiting = await addPerson('Hotel');
    const standing = await addPerson('India');
    await give({ person: waiting, role: 'missionary', season, active: false });
    await give({ person: standing, role: 'missionary', season });
    const survey = await adminValue<string>(
      `insert into survey (season_id, title, audience)
       values ($1, '{"en": "Example survey"}', '{"roles": ["missionary"]}') returning id::text as value`,
      [season],
    );

    const people = await asApp(
      handMade(manager, 'surveys.manage', ['surveys.manage']),
      async (client) => {
        const result = await client.query<{ person: string }>(
          'select person::text as person from survey_audience($1)',
          [survey],
        );
        return result.rows.map((row) => row.person);
      },
    );
    expect(people).toContain(standing);
    expect(people).not.toContain(waiting);
  });
});

describe("the chat's roster question (P2-14.2)", () => {
  test('answers only under chat.reset_access or the chat service', async () => {
    const season = await addSeason('preparation', 'example-h1-chat');
    const publisher = await addPerson('Paula');
    await asAdmin((client) =>
      client.query(
        `insert into team_publication (season_id, published_by, announced_by) values ($1, $2, $2)`,
        [season, publisher],
      ),
    );
    const staff = await addPerson('Kilo');
    await give({ person: staff, role: 'coordinator', season });
    const asker = await addPerson('Lima');
    const ask = (context: Context): Promise<boolean> =>
      appValue<boolean>(context, 'select chat_in_roster($1) as value', [staff]);

    // Their own context, and one made for another permission: nothing.
    expect(await ask(handMade(asker, undefined, []))).toBe(false);
    expect(await ask(handMade(asker, 'applications.read', ['applications.read']))).toBe(false);
    // The controls.
    expect(await ask(handMade(asker, 'chat.reset_access', ['chat.reset_access']))).toBe(true);
    expect(await ask({ system: 'chat-service' })).toBe(true);
  });
});

describe('the health group of an archived season (P1-13.3)', () => {
  const HELD = ['application_submitted', 'season_not_archived'];

  async function applicationIn(season: string, author: string, givenName: string): Promise<string> {
    const definition = await adminValue<string>(
      `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at,
                                    published_by)
       values ($1, 'application', 1, 'published', '{"questions": []}', $2, now(), $2)
       returning id::text as value`,
      [season, author],
    );
    const person = await addPerson(givenName);
    return adminValue<string>(
      `insert into application (season_id, person_id, form_definition_id, status, submitted_at, idempotency_key)
       values ($1, $2, $3, 'accepted', now(), gen_random_uuid()) returning id::text as value`,
      [season, person, definition],
    );
  }

  test('is closed by application_opens_sensitive, and the other groups stay open there', async () => {
    const archived = await addSeason('archived', 'example-h1-archived');
    const open = await addSeason('preparation', 'example-h1-open');
    const director = await addPerson('Juliet');
    await give({ person: director, role: 'director' });
    const past = await applicationIn(archived, director, 'Mike');
    const current = await applicationIn(open, director, 'November');

    const opens = (
      application: string,
      permission: string,
      held: readonly string[],
    ): Promise<boolean> =>
      appValue<boolean>(
        handMade(director, permission, [permission], { conditions: held }),
        'select application_opens_sensitive($1, $2, $3::text[]) as value',
        [application, permission, held],
      );

    expect(await opens(past, 'applications.read_medical', HELD)).toBe(false);
    // The controls: health in a season that is not archived, and another group in the archived one.
    expect(await opens(current, 'applications.read_medical', HELD)).toBe(true);
    expect(await opens(past, 'applications.read_guardian', [])).toBe(true);
  });
});
