/**
 * The hardening review H7 (docs/hardening.md, "Hardening review H7"): a delegation rests while the person who gave it is
 * suspended (0112_suspended_granter.sql). Ada, a Coordinator, delegates her role to Bea, one permission of it to Cora and
 * her role of the season to Dora, and gives Bea the role of Editor; Gus, a System Admin, suspends Ada and lifts it. Each
 * question is asked before, while she is suspended and after. Names and addresses are invented.
 */
import { setSuspension } from '@platform/apply/people/suspend';
import { type Actor, authorize, isPlain, ownContext } from '@platform/core/access/authorize';
import { ORGANISATION } from '@platform/core/access/scopes';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { readersOf } from '../../email/src/notices/recipients.ts';
import { loadActor, readActor } from '../src/actor.ts';
import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { delegate, readDelegations } from '../src/delegations.ts';
import { grantRole, listAssignments } from '../src/roles.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const FACTOR = { secondFactor: true };

let database: MigratedDatabase;
let pool: pg.Pool;
let workerPool: pg.Pool;
let season: string;
let team: string;
let application: string;
/** The Coordinator who delegates and is suspended. */
let ada: string;
/** Holds Ada's role by delegation, and the role of Editor, which Ada granted. */
let bea: string;
/** Holds `applications.read` of Ada's role by delegation, and nothing else. */
let cora: string;
/** Holds Ada's role of the season by delegation, and nothing else. */
let dora: string;
/** A Coordinator of their own. */
let eva: string;
/** A System Admin. */
let gus: string;
/** Ada's own assignments, and the delegation of Bea. */
let adaOrg: string;
let adaSeason: string;
let ofBea: string;

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ value: T }>(text, values);
    const row = result.rows[0];
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

async function addPerson(givenName: string): Promise<string> {
  const id = await adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [givenName],
  );
  await adminValue(
    `insert into person_contact (person_id, email, verified_at) values ($1, $2, now())
     returning true as value`,
    [id, `${givenName.toLowerCase()}@example.test`],
  );
  return id;
}

/** An assignment of the person's own, written as the superuser. */
async function give(person: string, role: string, ofSeason?: string): Promise<string> {
  return adminValue<string>(
    `insert into role_assignment (person_id, role, scope_type, season_id, active)
     values ($1, $2, case when $3::uuid is null then 'org' else 'season' end, $3::uuid, true)
     returning id::text as value`,
    [person, role, ofSeason ?? null],
  );
}

function madeFor(person: string, purpose: string): Context {
  return {
    actor: { person, purpose, permissions: [purpose], regions: [], seasons: [], teams: [] },
  };
}

async function actorOf(person: string): Promise<Actor> {
  const actor = await loadActor(pool, person, FACTOR);
  if (actor === undefined) throw new Error('No actor was read');
  return actor;
}

/** Suspends Ada or lifts it, as the page of a person does. */
async function suspend(suspended: boolean): Promise<void> {
  await withContext(pool, madeFor(gus, 'system.manage'), (client) =>
    setSuspension(client, { person: ada, actor: gus, suspended }),
  );
}

/** What `ask` answers before the suspension, during it and once it is lifted. */
async function threeTimes<T>(ask: () => Promise<T>): Promise<[T, T, T]> {
  const before = await ask();
  await suspend(true);
  let during: T;
  try {
    during = await ask();
  } finally {
    await suspend(false);
  }
  return [before, during, await ask()];
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  pool = createPool(database.urls.app, 2);
  workerPool = createPool(database.urls.worker, 2);
  season = await adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ('example-h7', '{"en": "Example Season"}', 'mission', 'Europe/Bucharest', 'preparation',
             current_date - 30, current_date - 10, current_date + 60, current_date + 70)
     returning id::text as value`,
  );
  const location = await adminValue<string>(
    `insert into location (name) values ('Example Hall') returning id::text as value`,
  );
  team = await adminValue<string>(
    `insert into team (season_id, location_id, name) values ($1, $2, 'Example Team')
     returning id::text as value`,
    [season, location],
  );
  ada = await addPerson('Ada');
  bea = await addPerson('Bea');
  cora = await addPerson('Cora');
  dora = await addPerson('Dora');
  eva = await addPerson('Eva');
  gus = await addPerson('Gus');
  adaOrg = await give(ada, 'coordinator');
  adaSeason = await give(ada, 'coordinator', season);
  await give(eva, 'coordinator');
  await give(eva, 'coordinator', season);
  await give(gus, 'system_admin');

  const definition = await adminValue<string>(
    `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
     values ($1, 'application', 1, 'published', '{"questions": []}', $2, now(), $2)
     returning id::text as value`,
    [season, gus],
  );
  application = await adminValue<string>(
    `insert into application (season_id, person_id, form_definition_id, status, submitted_at, idempotency_key)
     values ($1, $2, $3, 'submitted', now(), gen_random_uuid()) returning id::text as value`,
    [season, await addPerson('Filip'), definition],
  );

  const coordinator = await actorOf(ada);
  const from = { startsAt: null, endsAt: null, secondFactor: true };
  ({ id: ofBea } = await delegate(pool, coordinator, {
    source: adaOrg,
    to: bea,
    permission: null,
    ...from,
  }));
  await delegate(pool, coordinator, {
    source: adaOrg,
    to: cora,
    permission: 'applications.read',
    ...from,
  });
  await delegate(pool, coordinator, { source: adaSeason, to: dora, permission: null, ...from });
  await grantRole(pool, coordinator, {
    role: 'editor',
    scope: { type: 'org' },
    to: bea,
    ...FACTOR,
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await workerPool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the actor of a delegate', () => {
  const reads = (actor: Actor | undefined): boolean =>
    actor !== undefined && isPlain(authorize(actor, 'applications.read', { season }));

  test('holds nothing of the delegation while whoever gave it is suspended, and all of it again afterwards', async () => {
    for (const person of [bea, cora, dora]) {
      expect(await threeTimes(async () => reads(await actorOf(person)))).toEqual([
        true,
        false,
        true,
      ]);
    }
  });

  test('read in a context made for a permission, where the record of the giver is not read, is the same', async () => {
    const ask = (): Promise<boolean> =>
      withContext(pool, madeFor(bea, 'content.manage'), async (client) =>
        reads(await readActor(client, bea, FACTOR)),
      );
    expect(await threeTimes(ask)).toEqual([true, false, true]);
  });

  test('does not wait for a second step for it either', async () => {
    const ask = async (): Promise<boolean> =>
      reads(await loadActor(pool, cora, { secondFactor: true, waiting: true }));
    expect(await threeTimes(ask)).toEqual([true, false, true]);
  });

  test('keeps the role the suspended person granted, and one of their own', async () => {
    const edits = async (): Promise<boolean> =>
      isPlain(authorize(await actorOf(bea), 'content.manage', ORGANISATION));
    expect(await threeTimes(edits)).toEqual([true, true, true]);
    // Bea's Editor is no part of what rests: it was granted, and names no assignment as its source.
    expect(
      await adminValue<boolean>(
        `select bool_and(granted_by = $2 and delegated_from is null) as value
           from role_assignment where person_id = $1 and role = 'editor'`,
        [bea, ada],
      ),
    ).toBe(true);
    expect(await threeTimes(async () => reads(await actorOf(eva)))).toEqual([true, true, true]);
  });

  test('is sent no digest of the applications by the worker meanwhile', async () => {
    const readers = (): Promise<string[]> =>
      withContext(workerPool, { system: 'digest' }, async (client) =>
        (await readersOf(client, season)).map((each) => each.person),
      );
    const [before, during, after] = await threeTimes(readers);
    expect(before).toEqual(expect.arrayContaining([bea, cora, eva]));
    expect(during).toContain(eva);
    expect(during.filter((each) => [bea, cora, dora].includes(each))).toEqual([]);
    expect(after.sort()).toEqual(before.sort());
  });
});

describe('the functions that ask the assignments themselves', () => {
  interface Question {
    asks: string;
    values?: () => unknown[];
    /** What the context is made for; none for the person's own. */
    purpose?: string;
    /** The delegate it is asked of: Bea, unless her role of Editor or its scope gives another answer. */
    of?: () => string;
  }

  const QUESTIONS: readonly Question[] = [
    { asks: `also_holds('applications.read', null, null)`, purpose: 'campaigns.send' },
    { asks: 'team_secret_read($1)', values: () => [team], purpose: 'applications.read' },
    {
      asks: 'reminder_tells_contribution($1, null)',
      values: () => [season],
      purpose: 'campaigns.send',
    },
    { asks: 'reminder_tells_team($1)', values: () => [season], purpose: 'campaigns.send' },
    { asks: 'testimonial_guardian_recorder()', purpose: 'testimonials.moderate' },
    {
      asks: `contact_addressed_to_actor(gen_random_uuid(), 'coordinator')`,
      purpose: 'inbox.manage',
    },
    {
      asks: `application_opens_sensitive($1, 'applications.notes')`,
      values: () => [application],
      purpose: 'applications.notes',
    },
    { asks: 'money_view_season($1, true)', values: () => [season], purpose: 'exports.money' },
    { asks: `event_role_holder(ctx_person(), 'coordinator', $1)`, values: () => [season] },
    { asks: 'event_portal_reader(ctx_person(), $1)', values: () => [season], of: () => dora },
    { asks: 'season_member($1)', values: () => [season], of: () => dora },
    { asks: 'chat_staff_role(ctx_person(), $1) is not null', values: () => [season] },
  ];

  /** The answer in a context of `person`, asked as the superuser: no service role may run all of them. */
  function answerTo(person: string, { asks, values, purpose }: Question): Promise<unknown> {
    const context: Context =
      purpose === undefined ? { actor: ownContext({ person }) } : madeFor(person, purpose);
    return withClient(database.urls.admin, (client) =>
      withContext(client, context, async () => {
        const { rows } = await client.query<{ value: unknown }>(
          `select ${asks} as value`,
          values?.() ?? [],
        );
        return rows[0]?.value;
      }),
    );
  }

  test.each(QUESTIONS)(
    '$asks is no by a delegation that rests, and yes by a role of their own',
    async (question) => {
      const delegated = question.of?.() ?? bea;
      expect(await threeTimes(() => answerTo(delegated, question))).toEqual([true, false, true]);
      expect(await threeTimes(() => answerTo(eva, question))).toEqual([true, true, true]);
    },
  );

  test('an announcement of the season is sent to whoever may read it', async () => {
    const recipients = (): Promise<string[]> =>
      withContext(pool, madeFor(gus, 'announcements.write'), async (client) => {
        const { rows } = await client.query<{ person: string }>(
          'select person::text as person from announcement_recipients($1)',
          [season],
        );
        return rows.map((row) => row.person);
      });
    const [before, during, after] = await threeTimes(recipients);
    expect(before).toEqual(expect.arrayContaining([dora, eva]));
    expect(during).toContain(eva);
    expect(during).not.toContain(dora);
    expect(after).toContain(dora);
  });

  /**
   * What counts an assignment that stands and does not ask whether it rests, by its reason. A new line here is a
   * decision: it says why a delegation that rests opens nothing through it.
   */
  const LISTED: Readonly<Record<string, readonly string[]>> = {
    'of roles that are never delegated': [
      'application_applicant_role',
      'application_missionary_role',
      'c3_reason_recipients',
      'campaign_groups',
      'claim_person',
      'merge_alumni',
      'person_alumni_roles',
      'season_alumni_roles',
      'season_thanks_figures',
      'team_day_leads',
      'team_health_people',
      'team_openings_tell',
      'team_roles_sync',
    ],
    'the acts on an assignment and the end of a delegation, which go on while it rests': [
      'delegation_fits',
      'delegation_notices_due',
      'erasure_carry_out',
      'role_assignment_follow_source',
      'role_assignment_guard',
    ],
    'counts people, or offers them by name to whoever chooses: being named opens nothing': [
      'account_figures',
      'arrival_drivers',
      'campaign_audience',
      'contact_inbox_people',
      'contact_message_readers',
      'everyone_of',
      'season_contact_candidates',
      'survey_audience',
      'survey_season_members',
    ],
    'marks an expense for the review of somebody else': ['expense_entered_by_treasurer'],
  };

  test('every other function that counts an assignment asks whether it rests', async () => {
    const found = await adminValue<string[]>(
      `select array_agg(distinct p.proname::text) as value
         from pg_proc p
        where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
          and p.prosrc ~ '\\mrole_assignment\\M' and p.prosrc ~ 'revoked_at is null'
          and p.prosrc !~ '\\m(delegation_rests|event_assignment_live)\\M'`,
    );
    expect([...found].sort()).toEqual(Object.values(LISTED).flat().sort());
  });
});

describe('where a delegation is listed', () => {
  test('the delegate and Access are told that it rests, and a role that was granted never does', async () => {
    const own = (): Promise<boolean[]> =>
      withContext(pool, { actor: ownContext({ person: bea }) }, async (client) =>
        (await readDelegations(client)).to.map((view) => view.rests),
      );
    expect(await threeTimes(own)).toEqual([[false], [true], [false]]);

    const admin = await actorOf(gus);
    const access = async (): Promise<string[]> =>
      (await listAssignments(pool, admin, { include: 'standing' }))
        .filter((view) => view.rests)
        .map((view) => view.person)
        .sort();
    expect(await threeTimes(access)).toEqual([[], [bea, cora, dora].sort(), []]);
  });

  test('one that rests still ends with the role it comes from', async () => {
    const person = await addPerson('Hana');
    const source = await give(person, 'treasurer');
    const { id } = await delegate(pool, await actorOf(person), {
      source,
      to: cora,
      permission: null,
      startsAt: null,
      endsAt: null,
      secondFactor: true,
    });
    await withContext(pool, madeFor(gus, 'system.manage'), (client) =>
      setSuspension(client, { person, actor: gus, suspended: true }),
    );
    await withContext(pool, madeFor(gus, 'roles.assign'), (client) =>
      client.query('update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1', [
        source,
        gus,
      ]),
    );
    expect(
      await adminValue<boolean>(
        'select revoked_at is not null as value from role_assignment where id = $1',
        [id],
      ),
    ).toBe(true);
  });

  test('of an id that names no delegation the question says no', async () => {
    await suspend(true);
    try {
      const rests = (id: string): Promise<boolean> =>
        adminValue<boolean>('select delegation_rests($1) as value', [id]);
      expect(await rests(ofBea)).toBe(true);
      expect(await rests(adaOrg)).toBe(false);
      expect(await rests(adaSeason)).toBe(false);
      expect(await rests(ada)).toBe(false);
    } finally {
      await suspend(false);
    }
  });
});
