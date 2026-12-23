/**
 * Rules of P2-11 (docs/hardening.md, "The rules their builders named"), read from their sentences and put to
 * the database: what the policies and triggers of 0042 hold for a delegation, what the role editor's
 * functions hold, what a one-permission delegation opens where the database asks who holds a role, and what
 * the code over them refuses. Rows are written as the superuser; each question is asked as `app_rw` in a
 * context made by hand, or through the package's own functions.
 */
import { type Actor } from '@platform/core/access/authorize';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { readersOf } from '../../email/src/notices/recipients.ts';
import { loadActor } from '../src/actor.ts';
import { createPool, withClient } from '../src/client.ts';
import { type ActorContext, type Context, withContext } from '../src/context.ts';
import { delegate, DelegationError } from '../src/delegations.ts';
import { addRole, DefinitionError } from '../src/role-definitions.ts';
import { changeAssignmentEnd, grantRole, RoleError } from '../src/roles.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const GUARD = { code: '23514', constraint: 'role_assignment_guard' };

let database: MigratedDatabase;
let pool: pg.Pool;
let workerPool: pg.Pool;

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

async function adminRows<T extends object>(text: string, values: unknown[] = []): Promise<T[]> {
  return asAdmin(async (client) => (await client.query<T>(text, values)).rows);
}

async function asApp<T>(context: Context, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  return withContext(pool, context, work);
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

/** The context of a delegator: their own, made for no permission. */
function own(person: string): Context {
  return handMade(person, undefined, []);
}

function granterOf(person: string): Context {
  return handMade(person, 'roles.assign', ['roles.assign']);
}

type Answer = { changed: number } | { code: string | undefined; constraint: string | undefined };

async function answerOf(context: Context, text: string, values: unknown[]): Promise<Answer> {
  try {
    const result = await asApp(context, (client) => client.query(text, values));
    return { changed: result.rowCount ?? 0 };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

async function addPerson(givenName: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source) values ($1, 'Example', 'staff')
     returning id::text as value`,
    [givenName],
  );
}

interface Assignment {
  person: string;
  role: string;
  source?: string;
  permission?: string;
  grantedBy?: string;
  /** Intervals from now: `10 days`. */
  startsIn?: string | undefined;
  endsIn?: string;
  revoked?: boolean;
}

async function give(row: Assignment): Promise<string> {
  return adminValue<string>(
    `insert into role_assignment (person_id, role, scope_type, delegated_from, permission, granted_by,
                                  starts_at, ends_at, revoked_at, revoked_by)
     values ($1, $2, 'org', $3::uuid, $4, $5::uuid,
             date_trunc('second', now()) + coalesce($6::text, '0 seconds')::interval,
             case when $7::text is null then null else date_trunc('second', now()) + $7::interval end,
             case when $8 then now() else null end, case when $8 then $1::uuid else null end)
     returning id::text as value`,
    [
      row.person,
      row.role,
      row.source ?? null,
      row.permission ?? null,
      row.grantedBy ?? null,
      row.startsIn ?? null,
      row.endsIn ?? null,
      row.revoked ?? false,
    ],
  );
}

const INSERT_DELEGATION = `
  insert into role_assignment (person_id, role, scope_type, granted_by, delegated_from, permission, starts_at, ends_at)
  values ($1, $2, 'org', $3, $4, $5,
          now() + coalesce($6::text, '0 seconds')::interval,
          case when $7::text is null then null else date_trunc('second', now()) + $7::interval end)`;

interface Delegation {
  to: string;
  by: string;
  source: string;
  role?: string;
  permission?: string | null;
  startsIn?: string;
  endsIn?: string | null;
}

function delegation(context: Context, row: Delegation): Promise<Answer> {
  return answerOf(context, INSERT_DELEGATION, [
    row.to,
    row.role ?? 'coordinator',
    row.by,
    row.source,
    row.permission ?? null,
    row.startsIn ?? null,
    row.endsIn === undefined ? '30 days' : row.endsIn,
  ]);
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  pool = createPool(database.urls.app, 2);
  workerPool = createPool(database.urls.worker, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await workerPool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('what the database holds of a delegation (delegation_fits, role_assignment_delegate)', () => {
  let coordinator: string;
  let source: string;
  let stranger: string;

  beforeAll(async () => {
    coordinator = await addPerson('Alma');
    source = await give({ person: coordinator, role: 'coordinator', endsIn: '60 days' });
    stranger = await addPerson('Stella');
  }, LONG_TIMEOUT);

  test('a Coordinator delegates the whole role, or one permission of it, from their own standing assignment', async () => {
    const whole = await addPerson('Whole');
    const one = await addPerson('One');
    expect(await delegation(own(coordinator), { to: whole, by: coordinator, source })).toEqual({
      changed: 1,
    });
    expect(
      await delegation(own(coordinator), {
        to: one,
        by: coordinator,
        source,
        permission: 'money.view',
      }),
    ).toEqual({ changed: 1 });
  });

  test('a source that is not theirs is refused', async () => {
    const to = await addPerson('Other');
    expect(await delegation(own(stranger), { to, by: stranger, source })).toMatchObject({
      code: '42501',
    });
  });

  test('a delegation is not delegated again, and a role that is not delegated gives no source', async () => {
    const delegate = await addPerson('Second');
    const delegated = await give({
      person: delegate,
      role: 'coordinator',
      source,
      grantedBy: coordinator,
      endsIn: '30 days',
    });
    const to = await addPerson('Third');
    expect(await delegation(own(delegate), { to, by: delegate, source: delegated })).toMatchObject({
      code: '42501',
    });

    const director = await addPerson('Director');
    const directorRow = await give({ person: director, role: 'director' });
    expect(
      await delegation(own(director), {
        to,
        by: director,
        source: directorRow,
        role: 'director',
        endsIn: null,
      }),
    ).toMatchObject({ code: '42501' });
  });

  test('a source that does not stand is refused: revoked, ended, or not yet begun', async () => {
    const to = await addPerson('Fourth');
    for (const row of [
      { revoked: true, endsIn: '60 days' },
      { endsIn: '60 days', startsIn: '5 days' },
    ]) {
      const person = await addPerson('Holder');
      const id = await give({ person, role: 'treasurer', ...row });
      expect(
        await delegation(own(person), { to, by: person, source: id, role: 'treasurer' }),
      ).toMatchObject({ code: '42501' });
    }
  });

  test('nobody delegates to themselves', async () => {
    expect(
      await delegation(own(coordinator), { to: coordinator, by: coordinator, source }),
    ).toMatchObject({ code: '42501' });
  });

  test('a permission the role does not hold is refused', async () => {
    const to = await addPerson('Perm');
    expect(
      await delegation(own(coordinator), {
        to,
        by: coordinator,
        source,
        permission: 'roles.define',
      }),
    ).toMatchObject({ code: '42501' });
  });

  test('a start in the past is refused; a later start is taken', async () => {
    const to = await addPerson('Start');
    expect(
      await delegation(own(coordinator), { to, by: coordinator, source, startsIn: '-1 day' }),
    ).toMatchObject({ code: '42501' });
    expect(
      await delegation(own(coordinator), { to, by: coordinator, source, startsIn: '2 days' }),
    ).toEqual({ changed: 1 });
  });

  test('an end after the end of the source, or none where the source has one, is refused', async () => {
    const to = await addPerson('End');
    expect(
      await delegation(own(coordinator), { to, by: coordinator, source, endsIn: '61 days' }),
    ).toMatchObject({ code: '42501' });
    expect(
      await delegation(own(coordinator), { to, by: coordinator, source, endsIn: null }),
    ).toMatchObject({ code: '42501' });
    expect(
      await delegation(own(coordinator), { to, by: coordinator, source, endsIn: '59 days' }),
    ).toEqual({ changed: 1 });
  });

  test('the role is the role of the source', async () => {
    const to = await addPerson('Role');
    expect(
      await delegation(own(coordinator), { to, by: coordinator, source, role: 'treasurer' }),
    ).toMatchObject({ code: '42501' });
  });
});

describe('who revokes a delegation (role_assignment_delegator_revoke)', () => {
  let coordinator: string;
  let source: string;
  let bystander: string;
  const REVOKE = 'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1';

  beforeAll(async () => {
    coordinator = await addPerson('Rada');
    source = await give({ person: coordinator, role: 'coordinator', endsIn: '60 days' });
    bystander = await addPerson('Bystander');
  }, LONG_TIMEOUT);

  async function delegated(): Promise<{ id: string; person: string }> {
    const person = await addPerson('Delegate');
    const id = await give({
      person,
      role: 'coordinator',
      source,
      grantedBy: coordinator,
      endsIn: '30 days',
    });
    return { id, person };
  }

  test('the delegator revokes it; somebody else and the delegate do not', async () => {
    const { id, person } = await delegated();
    expect(await answerOf(own(bystander), REVOKE, [id, bystander])).toEqual({ changed: 0 });
    const byDelegate = await answerOf(own(person), REVOKE, [id, person]);
    expect(byDelegate).not.toEqual({ changed: 1 });
    expect(
      await adminValue<Date | null>(
        'select revoked_at as value from role_assignment where id = $1',
        [id],
      ),
    ).toBeNull();
    expect(await answerOf(own(coordinator), REVOKE, [id, coordinator])).toEqual({ changed: 1 });
  });

  test('a revocation that names another revoker is refused', async () => {
    const { id } = await delegated();
    expect(await answerOf(own(coordinator), REVOKE, [id, bystander])).toMatchObject({
      code: '42501',
    });
  });

  test('the delegator revokes no assignment of theirs that is no delegation', async () => {
    expect(await answerOf(own(coordinator), REVOKE, [source, coordinator])).not.toEqual({
      changed: 1,
    });
  });
});

describe('a delegation follows its source (role_assignment_follow_source)', () => {
  let granter: string;
  let coordinator: string;

  beforeAll(async () => {
    granter = await addPerson('Grigore');
    await give({ person: granter, role: 'director' });
    coordinator = await addPerson('Corina');
  }, LONG_TIMEOUT);

  const auditOf = (id: string): Promise<{ action: string }[]> =>
    adminRows<{ action: string }>(
      `select action from audit_event where entity = 'role_assignment' and entity_id = $1 order by id`,
      [id],
    );

  const row = (id: string) =>
    adminRows<{ revoked_at: Date | null; revoked_by: string | null; ends_at: Date | null }>(
      'select revoked_at, revoked_by::text, ends_at from role_assignment where id = $1',
      [id],
    ).then((rows) => rows[0]);

  test('revoking the source revokes its delegations, each with an audit entry', async () => {
    const source = await give({ person: coordinator, role: 'coordinator', endsIn: '60 days' });
    const first = await give({
      person: await addPerson('D1'),
      role: 'coordinator',
      source,
      grantedBy: coordinator,
      endsIn: '30 days',
    });
    const earlier = await give({
      person: await addPerson('D2'),
      role: 'coordinator',
      source,
      grantedBy: coordinator,
      revoked: true,
      endsIn: '30 days',
    });
    const before = await row(earlier);

    expect(
      await answerOf(
        granterOf(granter),
        'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
        [source, granter],
      ),
    ).toEqual({ changed: 1 });

    expect((await row(first))?.revoked_by).toBe(granter);
    expect((await row(first))?.revoked_at).not.toBeNull();
    expect((await auditOf(first)).map((entry) => entry.action)).toEqual(['role_assignment.revoke']);
    // The control: a delegation revoked before is left as it was, with no entry.
    expect(await row(earlier)).toEqual(before);
    expect(await auditOf(earlier)).toEqual([]);
  });

  test('shortening the source caps the ends and revokes the delegations that start after the new end', async () => {
    const source = await give({ person: coordinator, role: 'coordinator', endsIn: '60 days' });
    const make = (name: string, startsIn: string | undefined, endsIn: string) =>
      addPerson(name).then((person) =>
        give({ person, role: 'coordinator', source, grantedBy: coordinator, startsIn, endsIn }),
      );
    const capped = await make('Capped', undefined, '60 days');
    const late = await make('Late', '30 days', '60 days');
    const inside = await make('Inside', undefined, '5 days');

    expect(
      await answerOf(granterOf(granter), 'update role_assignment set ends_at = $2 where id = $1', [
        source,
        await adminValue<string>(
          `select (date_trunc('second', now()) + interval '10 days')::text as value`,
        ),
      ]),
    ).toEqual({ changed: 1 });

    const newEnd = (await row(source))?.ends_at;
    expect((await row(capped))?.ends_at).toEqual(newEnd);
    expect((await row(capped))?.revoked_at).toBeNull();
    expect((await auditOf(capped)).map((entry) => entry.action)).toEqual([
      'role_assignment.change_end',
    ]);
    expect((await row(late))?.revoked_at).not.toBeNull();
    expect((await auditOf(late)).map((entry) => entry.action)).toEqual(['role_assignment.revoke']);
    // The control: one that ends before the new end stays as it was.
    const kept = await row(inside);
    expect(kept?.revoked_at).toBeNull();
    expect(kept?.ends_at?.getTime()).toBeLessThan(newEnd?.getTime() ?? 0);
    expect(await auditOf(inside)).toEqual([]);
  });
});

describe("the guard on a delegate's own row (role_assignment_guard)", () => {
  test("a delegation is not given any end but its source's, and the delegate does not revoke it", async () => {
    const coordinator = await addPerson('Guard');
    const source = await give({ person: coordinator, role: 'coordinator', endsIn: '60 days' });
    const person = await addPerson('Guarded');
    const id = await give({
      person,
      role: 'coordinator',
      source,
      grantedBy: coordinator,
      endsIn: '61 days',
    });
    const set = (end: string | null): Promise<unknown> =>
      asAdmin(async (client) => {
        try {
          await client.query(
            `update role_assignment set ends_at = coalesce(date_trunc('second', now()) + $2::interval,
                                                          (select ends_at from role_assignment where id = $3))
              where id = $1`,
            [id, end, source],
          );
          return { changed: 1 };
        } catch (error) {
          const { code, constraint } = error as { code?: string; constraint?: string };
          return { code, constraint };
        }
      });
    // Shortened, but not to the end of its source.
    expect(await set('10 days')).toEqual(GUARD);
    // The control: the end of the source.
    expect(await set(null)).toEqual({ changed: 1 });
  });

  test('a delegate who also changes the source is let through with the delegation that follows it', async () => {
    const holder = await addPerson('Holder');
    const source = await give({ person: holder, role: 'coordinator', endsIn: '60 days' });
    const delegateAndGranter = await addPerson('Both');
    await give({ person: delegateAndGranter, role: 'director' });
    const id = await give({
      person: delegateAndGranter,
      role: 'coordinator',
      source,
      grantedBy: holder,
      endsIn: '60 days',
    });
    const context = granterOf(delegateAndGranter);

    // On their own, the delegate neither revokes nor shortens the delegation that is theirs.
    expect(
      await answerOf(
        context,
        'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
        [id, delegateAndGranter],
      ),
    ).not.toEqual({ changed: 1 });
    expect(
      await answerOf(
        context,
        `update role_assignment set ends_at = now() + interval '5 days' where id = $1`,
        [id],
      ),
    ).not.toEqual({ changed: 1 });

    // Revoking the source brings the same change to the delegation, and the statement stands.
    expect(
      await answerOf(
        context,
        'update role_assignment set revoked_at = now(), revoked_by = $2 where id = $1',
        [source, delegateAndGranter],
      ),
    ).toEqual({ changed: 1 });
    expect(
      await adminValue<Date | null>(
        'select revoked_at as value from role_assignment where id = $1',
        [id],
      ),
    ).not.toBeNull();
  });
});

describe('what a one-permission delegation opens where the database asks who holds a role', () => {
  let coordinator: string;
  let source: string;
  let oneOther: string;
  let oneInbox: string;
  let whole: string;
  let season: string;

  beforeAll(async () => {
    coordinator = await addPerson('Corvin');
    source = await give({ person: coordinator, role: 'coordinator' });
    oneOther = await addPerson('Other');
    await give({
      person: oneOther,
      role: 'coordinator',
      source,
      permission: 'money.view',
      grantedBy: coordinator,
    });
    oneInbox = await addPerson('Inbox');
    await give({
      person: oneInbox,
      role: 'coordinator',
      source,
      permission: 'inbox.manage',
      grantedBy: coordinator,
    });
    whole = await addPerson('Whole');
    await give({ person: whole, role: 'coordinator', source, grantedBy: coordinator });
    season = await adminValue<string>(
      `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                           starts_on, ends_on)
       values ('example-p2-11', jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest',
               'preparation', current_date - 10, current_date + 10, current_date + 60, current_date + 70)
       returning id::text as value`,
    );
  }, LONG_TIMEOUT);

  test('contact_inbox_people lists the holder of the inbox through the whole role or that permission only', async () => {
    const people = await asApp(handMade(coordinator, 'inbox.manage', ['inbox.manage']), (client) =>
      client.query<{ person: string }>('select person::text from contact_inbox_people()'),
    );
    const ids = people.rows.map((each) => each.person);
    expect(ids).toEqual(expect.arrayContaining([coordinator, whole, oneInbox]));
    expect(ids).not.toContain(oneOther);
  });

  test('contact_message_readers leaves out the delegate of another permission', async () => {
    const people = await asApp(handMade(coordinator, 'inbox.manage', ['inbox.manage']), (client) =>
      client.query<{ person: string }>(
        `select person::text from contact_message_readers($1, 'coordinator')`,
        [coordinator],
      ),
    );
    const ids = people.rows.map((each) => each.person);
    expect(ids).toEqual(expect.arrayContaining([coordinator, whole, oneInbox]));
    expect(ids).not.toContain(oneOther);
  });

  test('contact_message_readers: a role held only through a delegation of another permission is not the addressed role', async () => {
    const treasurer = await addPerson('Tavi');
    const treasurerSource = await give({ person: treasurer, role: 'treasurer' });
    const readers = async (person: string): Promise<string[]> => {
      const result = await asApp(
        handMade(coordinator, 'inbox.manage', ['inbox.manage']),
        (client) =>
          client.query<{ person: string }>(
            `select person::text from contact_message_readers($1, 'coordinator')`,
            [treasurer],
          ),
      );
      return result.rows.map((each) => each.person).filter((each) => each === person);
    };
    // Holds the inbox only as a Treasurer addressed by person, and the Coordinator role for money.view only.
    const narrow = await addPerson('Narrow');
    await give({
      person: narrow,
      role: 'treasurer',
      source: treasurerSource,
      permission: 'inbox.manage',
      grantedBy: treasurer,
    });
    await give({
      person: narrow,
      role: 'coordinator',
      source,
      permission: 'money.view',
      grantedBy: coordinator,
    });
    // The control: the same, with the whole Coordinator role.
    const broad = await addPerson('Broad');
    await give({
      person: broad,
      role: 'treasurer',
      source: treasurerSource,
      permission: 'inbox.manage',
      grantedBy: treasurer,
    });
    await give({ person: broad, role: 'coordinator', source, grantedBy: coordinator });
    expect(await readers(narrow)).toEqual([]);
    expect(await readers(broad)).toEqual([broad]);
  });

  test('contact_addressed_to_actor answers for the delegate of the inbox and not for another', async () => {
    const addressed = (person: string): Promise<boolean> =>
      asApp(handMade(person, 'inbox.manage', ['inbox.manage']), async (client) => {
        const result = await client.query<{ value: boolean }>(
          `select contact_addressed_to_actor(gen_random_uuid(), 'coordinator') as value`,
        );
        return result.rows[0]?.value ?? false;
      });
    expect(await addressed(oneOther)).toBe(false);
    expect(await addressed(oneInbox)).toBe(true);
    expect(await addressed(coordinator)).toBe(true);
  });

  test('event_portal_reader reads the delegate of portal.read and not another', async () => {
    const portal = await addPerson('Portal');
    await give({
      person: portal,
      role: 'coordinator',
      source,
      permission: 'portal.read',
      grantedBy: coordinator,
    });
    const reads = (person: string): Promise<boolean> =>
      adminValue<boolean>('select event_portal_reader($1, $2) as value', [person, season]);
    expect(await reads(oneOther)).toBe(false);
    expect(await reads(portal)).toBe(true);
    expect(await reads(coordinator)).toBe(true);
  });

  test('event_role_holder counts the whole role and not a delegation of one permission', async () => {
    const holds = (person: string): Promise<boolean> =>
      adminValue<boolean>(`select event_role_holder($1, 'coordinator', $2) as value`, [
        person,
        season,
      ]);
    expect(await holds(oneOther)).toBe(false);
    expect(await holds(oneInbox)).toBe(false);
    expect(await holds(whole)).toBe(true);
    expect(await holds(coordinator)).toBe(true);
  });
});

describe('the role editor in the database (role_define_*)', () => {
  const ADD = `select role_define_add($1, $2, $3::text[])`;
  const admin = '5ca1e001-0000-4000-8000-0000000000aa';

  test('the three functions are refused outside a plain roles.define context, with 42501', async () => {
    const calls: [string, unknown[]][] = [
      [ADD, ['plain_role', 'Plain Role', ['org']]],
      ['select role_define_grant($1, $2, $3::text[], $4)', ['editor', 'tasks.manage', [], 'scope']],
      ['select role_define_take($1, $2)', ['editor', 'tasks.manage']],
    ];
    const contexts = [
      handMade(admin, 'roles.assign', ['roles.assign']),
      handMade(admin, undefined, []),
      handMade(admin, 'roles.define', ['roles.define'], { conditions: ['reason'] }),
    ];
    for (const context of contexts) {
      for (const [text, values] of calls) {
        expect(await answerOf(context, text, values)).toMatchObject({ code: '42501' });
      }
    }
    expect(await adminRows('select 1 from role where key = $1', ['plain_role'])).toEqual([]);
  });

  test('in a plain roles.define context the same calls are taken', async () => {
    const context = handMade(admin, 'roles.define', ['roles.define']);
    expect(await answerOf(context, ADD, ['plain_role', 'Plain Role', ['org', 'season']])).toEqual({
      changed: 1,
    });
    expect(
      await answerOf(context, 'select role_define_grant($1, $2, $3::text[], $4)', [
        'plain_role',
        'tasks.manage',
        [],
        'scope',
      ]),
    ).toEqual({ changed: 1 });
    expect(
      await answerOf(context, 'select role_define_take($1, $2)', ['plain_role', 'tasks.manage']),
    ).toEqual({
      changed: 1,
    });
  });

  test('the permissions of the System Admin are changed by no one, in any context', async () => {
    const context = handMade(admin, 'roles.define', ['roles.define']);
    expect(
      await answerOf(context, 'select role_define_take($1, $2)', ['system_admin', 'roles.define']),
    ).toEqual({ code: '23514', constraint: 'role_define_fixed' });
    expect(
      await answerOf(context, 'select role_define_grant($1, $2, $3::text[], $4)', [
        'system_admin',
        'roles.define',
        [],
        'scope',
      ]),
    ).toEqual({ code: '23514', constraint: 'role_define_fixed' });
    expect(
      await adminValue<number>(
        `select count(*)::int as value from role_permission where role = 'system_admin'`,
      ),
    ).toBeGreaterThan(0);
  });

  test('an added role needs a name of 1 to 100 characters, a free key and scopes of org, season or region', async () => {
    const context = handMade(admin, 'roles.define', ['roles.define']);
    expect(await answerOf(context, ADD, ['named_empty', '', ['org']])).toMatchObject({
      code: '23514',
    });
    expect(await answerOf(context, ADD, ['named_long', 'a'.repeat(101), ['org']])).toMatchObject({
      code: '23514',
    });
    expect(await answerOf(context, ADD, ['treasurer', 'Treasurer', ['org']])).toMatchObject({
      code: '23505',
    });
    expect(await answerOf(context, ADD, ['no_scopes', 'No Scopes', []])).toEqual({
      code: '23514',
      constraint: 'role_define_scopes',
    });
    expect(await answerOf(context, ADD, ['team_scope', 'Team Scope', ['team']])).toEqual({
      code: '23514',
      constraint: 'role_define_scopes',
    });
    expect(await answerOf(context, ADD, ['hundred', 'a'.repeat(100), ['region']])).toEqual({
      changed: 1,
    });
  });
});

describe('what the code over the tables refuses', () => {
  let director: Actor;
  let coordinatorActor: Actor;
  let coordinator: string;
  let source: string;

  beforeAll(async () => {
    const directorId = await addPerson('Dora');
    await give({ person: directorId, role: 'director' });
    coordinator = await addPerson('Coral');
    source = await give({ person: coordinator, role: 'coordinator', endsIn: '60 days' });
    const loaded = await loadActor(pool, directorId, { secondFactor: true });
    const loadedCoordinator = await loadActor(pool, coordinator, { secondFactor: true });
    if (loaded === undefined || loadedCoordinator === undefined) throw new Error('no actor');
    director = loaded;
    coordinatorActor = loadedCoordinator;
  }, LONG_TIMEOUT);

  async function refusal(promise: Promise<unknown>): Promise<unknown> {
    try {
      await promise;
    } catch (error) {
      return error;
    }
    throw new Error('The call was not refused');
  }

  test('a delegate who already holds the role is refused as already-held, as far as the delegator sees', async () => {
    const to = await addPerson('Held');
    const ask = {
      source,
      to,
      permission: null,
      startsAt: null,
      endsAt: null,
      secondFactor: true,
    };
    expect(await delegate(pool, coordinatorActor, ask)).toMatchObject({ active: true });
    const second = await refusal(delegate(pool, coordinatorActor, ask));
    expect(second).toBeInstanceOf(DelegationError);
    expect((second as DelegationError).reason).toBe('already-held');
  });

  // docs/hardening.md, review H6, second round: the guard of 0076 refuses the row, and `delegate` names it.
  test('a delegate who is suspended is refused as suspended, and nothing is written', async () => {
    const to = await addPerson('Sela');
    const by = await addPerson('Ari');
    await asAdmin(async (client) => {
      await client.query('begin');
      // The guard of `person` lets a suspension be written under `system.manage` alone (0032).
      await client.query(
        `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
                set_config('platform.permissions', 'system.manage', true)`,
        [by],
      );
      await client.query(
        'update person set suspended_at = now(), suspended_by = $2 where id = $1',
        [to, by],
      );
      await client.query('commit');
    });
    const error = await refusal(
      delegate(pool, coordinatorActor, {
        source,
        to,
        permission: null,
        startsAt: null,
        endsAt: null,
        secondFactor: true,
      }),
    );
    expect(error).toBeInstanceOf(DelegationError);
    expect((error as DelegationError).reason).toBe('suspended');
    expect(await adminRows('select id from role_assignment where person_id = $1', [to])).toEqual(
      [],
    );
  });

  test('a delegate who holds one permission is refused that permission and taken for another', async () => {
    const to = await addPerson('HeldOne');
    const ask = { source, to, startsAt: null, endsAt: null, secondFactor: true };
    await delegate(pool, coordinatorActor, { ...ask, permission: 'money.view' });
    const again = await refusal(
      delegate(pool, coordinatorActor, { ...ask, permission: 'money.view' }),
    );
    expect((again as DelegationError).reason).toBe('already-held');
    expect(
      await delegate(pool, coordinatorActor, { ...ask, permission: 'tasks.manage' }),
    ).toMatchObject({
      active: true,
    });
  });

  test('grantRole ignores a one-permission row of the person when it asks whether the role is held', async () => {
    const person = await addPerson('Partial');
    await give({
      person,
      role: 'coordinator',
      source,
      permission: 'money.view',
      grantedBy: coordinator,
    });
    const granted = await grantRole(pool, director, {
      role: 'coordinator',
      scope: { type: 'org' },
      to: person,
      secondFactor: true,
    });
    expect(granted.active).toBe(true);
    const second = await refusal(
      grantRole(pool, director, {
        role: 'coordinator',
        scope: { type: 'org' },
        to: person,
        secondFactor: true,
      }),
    );
    expect((second as RoleError).reason).toBe('already-held');
  });

  test("a granter cannot change a delegation's end", async () => {
    const to = await addPerson('Ended');
    const { id, endsAt } = await delegate(pool, coordinatorActor, {
      source,
      to,
      permission: null,
      startsAt: null,
      endsAt: null,
      secondFactor: true,
    });
    const error = await refusal(
      changeAssignmentEnd(pool, director, { id, endsAt: new Date(Date.now() + 86_400_000) }),
    );
    expect(error).toBeInstanceOf(RoleError);
    expect((error as RoleError).reason).toBe('end');
    // The control: the same call on an assignment that is no delegation is taken.
    const plain = await adminValue<string>(
      `insert into role_assignment (person_id, role, scope_type, granted_by)
       values ($1, 'editor', 'org', $2) returning id::text as value`,
      [await addPerson('Plain'), coordinator],
    );
    await changeAssignmentEnd(pool, director, {
      id: plain,
      endsAt: new Date(Date.now() + 86_400_000),
    });
    expect(endsAt).not.toBeNull();
  });

  test('addRole refuses an actor who does not hold roles.define', async () => {
    const error = await refusal(addRole(pool, director, { name: 'Prayer Team', scopes: ['org'] }));
    expect(error).toBeInstanceOf(DefinitionError);
    expect((error as DefinitionError).reason).toBe('no-permission');
  });
});

describe("one season's digest choice (notification_season_pref)", () => {
  let season: string;
  let other: string;
  let ana: string;
  let bela: string;
  let seasonRow: string;

  async function addSeason(slug: string): Promise<string> {
    return adminValue<string>(
      `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                           starts_on, ends_on)
       values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', 'preparation',
               current_date - 10, current_date + 10, current_date + 60, current_date + 70)
       returning id::text as value`,
      [slug],
    );
  }

  async function addReader(givenName: string): Promise<string> {
    const person = await addPerson(givenName);
    await give({ person, role: 'coordinator' });
    await asAdmin((client) =>
      client.query(
        `insert into person_contact (person_id, email, verified_at) values ($1, $2, now())`,
        [person, `${givenName.toLowerCase()}@example.org`],
      ),
    );
    return person;
  }

  beforeAll(async () => {
    season = await addSeason('example-pref-one');
    other = await addSeason('example-pref-two');
    ana = await addReader('Ana');
    bela = await addReader('Bela');
    seasonRow = season;
  }, LONG_TIMEOUT);

  const PREF = `insert into notification_season_pref (person_id, season_id, kind, enabled)
                values ($1, $2, 'application_digest', false)`;

  test("a person writes and reads their own choice, and no one else's", async () => {
    expect(await answerOf(own(ana), PREF, [ana, seasonRow])).toEqual({ changed: 1 });
    expect(await answerOf(own(ana), PREF, [bela, seasonRow])).toMatchObject({ code: '42501' });
    await asAdmin((client) => client.query(PREF, [bela, other]));
    const seen = await asApp(own(ana), (client) =>
      client.query<{ person: string }>(
        'select person_id::text as person from notification_season_pref',
      ),
    );
    expect(seen.rows.map((row) => row.person)).toEqual([ana]);
    expect(
      await answerOf(
        own(ana),
        'update notification_season_pref set enabled = true where person_id = $1',
        [bela],
      ),
    ).toEqual({ changed: 0 });
    expect(
      await answerOf(
        own(ana),
        'update notification_season_pref set enabled = true where person_id = $1',
        [ana],
      ),
    ).toEqual({ changed: 1 });
    await asAdmin((client) =>
      client.query('update notification_season_pref set enabled = false where person_id = $1', [
        ana,
      ]),
    );
  });

  test('the worker reads the choices under the digest context and under no other', async () => {
    const countUnder = async (context: Context): Promise<number> =>
      withContext(workerPool, context, async (client) => {
        const result = await client.query('select 1 from notification_season_pref');
        return result.rowCount ?? 0;
      });
    expect(await countUnder({ system: 'digest' })).toBe(2);
    expect(await countUnder({ system: 'contact-alert' })).toBe(0);
    expect(
      await withClient(database.urls.worker, async (client) => {
        const result = await client.query('select 1 from notification_season_pref');
        return result.rowCount ?? 0;
      }),
    ).toBe(0);
  });

  test('readersOf leaves out a person whose digest of that season is off, and only for that season', async () => {
    const readers = async (id: string): Promise<string[]> =>
      withContext(workerPool, { system: 'digest' }, async (client) =>
        (await readersOf(client, id)).map((each) => each.person),
      );
    const first = await readers(season);
    expect(first).toContain(bela);
    expect(first).not.toContain(ana);
    // The controls: the other season's digest of Ana is on, and Bela's is off there.
    const second = await readers(other);
    expect(second).toContain(ana);
    expect(second).not.toContain(bela);
  });
});
