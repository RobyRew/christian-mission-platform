/**
 * The rules the builders of P2-01 named for the people directory, the merge of people, the suspension of an
 * account, the claim of an imported record and the list of churches (docs/hardening.md, "P2-01"), each asked of
 * the database as `app_rw` in a context made by hand, beside the same statement by someone the rule allows.
 * The seed gives the seasons summer-camps-2027 (open) and summer-camps-2025 (archived). Names and addresses
 * are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { isPeopleError } from '../../apply/src/people/errors.ts';
import { mergeChurch, renameChurch } from '../../apply/src/people/churches.ts';
import { mergePerson } from '../../apply/src/people/merge.ts';
import { setSuspension } from '../../apply/src/people/suspend.ts';
import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 90_000;

let database: MigratedDatabase;
let app: pg.Pool;
let counter = 0;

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

/** A context of `person` made for `permission`, held for the organisation. */
function staff(person: string, permission: string): Context {
  return {
    actor: {
      person,
      purpose: permission,
      permissions: [permission],
      regions: [],
      seasons: [],
      teams: [],
    },
  };
}

/** A context of `person` made for `permission` in the seasons named, held for none of the organisation. */
function inSeasons(person: string, permission: string, seasons: string[]): Context {
  return {
    actor: { person, purpose: permission, permissions: [], regions: [], seasons, teams: [] },
  };
}

async function asApp<T>(context: Context, text: string, values: unknown[] = []): Promise<T[]> {
  return withContext(
    app,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

/** What a statement answered: its rows written, or the SQLSTATE and constraint it was refused with. */
type Answer = { rows: number } | { code: string | undefined; constraint: string | undefined };

/** A statement of `app_rw` in `context`; what it answered, kept (the control) or rolled back. */
async function tryAsApp(context: Context, text: string, values: unknown[] = []): Promise<Answer> {
  try {
    const result = await withContext(app, context, (client) => client.query(text, values));
    return { rows: result.rowCount ?? 0 };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

async function addPerson(
  source: 'self' | 'imported' | 'staff',
  accountSub: string | null = null,
): Promise<string> {
  counter += 1;
  return adminValue<string>(
    `insert into person (given_name, family_name, source, account_sub)
     values ($1, 'Example', $2, $3) returning id::text as value`,
    [`Person${counter}`, source, accountSub],
  );
}

async function addContact(person: string, email: string, verified = false): Promise<void> {
  await adminRows(
    `insert into person_contact (person_id, email, verified_at)
     values ($1, $2, case when $3::boolean then now() end)`,
    [person, email, verified],
  );
}

async function addParticipation(person: string, season: string): Promise<void> {
  await adminRows(
    `insert into participation (person_id, season_id, church) values ($1, $2, 'Example Church')`,
    [person, season],
  );
}

async function addApplication(person: string, season: string, sent: boolean): Promise<string> {
  return adminValue<string>(
    `insert into application (season_id, person_id, status, form_definition_id, core, submitted_at,
                              idempotency_key)
     select $1, $2, case when $3::boolean then 'submitted' else 'draft' end, f.id, '{}',
            case when $3::boolean then now() end, case when $3::boolean then gen_random_uuid() end
       from form_definition f where f.season_id = $1 and f.kind = 'application'
      order by f.version desc limit 1
     returning id::text as value`,
    [season, person, sent],
  );
}

/** A person with an account whom the directory holds, so that a context made for system.manage reaches them. */
async function addHolder(prefix: string): Promise<string> {
  const person = await addPerson('self', `${prefix}-${counter + 1}`);
  await addParticipation(person, archived);
  return person;
}

async function mergedInto(person: string): Promise<string | null> {
  return adminValue<string | null>(`select merged_into::text as value from person where id = $1`, [
    person,
  ]);
}

let actor: string;
let open: string;
let archived: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  actor = await addPerson('staff');
  open = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2027'`,
  );
  archived = await adminValue<string>(
    `select id::text as value from season where slug = 'summer-camps-2025' and state = 'archived'`,
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// The directory: who reads it, and whom it holds.
// ---------------------------------------------------------------------------------------------------------

describe('the directory is read under applications.read, applications.decide or system.manage, for the organisation, and holds the people of person_in_directory', () => {
  let imported: string;
  let entered: string;
  let sentApplication: string;
  let granted: string;
  let taking: string;
  let draftOnly: string;
  let accountOnly: string;
  let everyone: string[];

  beforeAll(async () => {
    imported = await addPerson('imported');
    entered = await addPerson('staff');
    sentApplication = await addPerson('self');
    await addApplication(sentApplication, open, true);
    granted = await addPerson('self');
    await adminRows(
      `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'coordinator', 'org', true)`,
      [granted],
    );
    taking = await addPerson('self');
    await addParticipation(taking, archived);
    draftOnly = await addPerson('self');
    await addApplication(draftOnly, open, false);
    accountOnly = await addPerson('self', 'example-account-only');
    everyone = [imported, entered, sentApplication, granted, taking, draftOnly, accountOnly];
    for (const person of everyone) await addContact(person, `p${person}@example.org`);
  }, LONG_TIMEOUT);

  async function seen(context: Context): Promise<string[]> {
    const rows = await asApp<{ id: string }>(
      context,
      `select id::text as id from person where id = any ($1::uuid[]) order by id`,
      [everyone],
    );
    return rows.map((row) => row.id).sort();
  }

  async function contactsSeen(context: Context): Promise<string[]> {
    const rows = await asApp<{ id: string }>(
      context,
      `select person_id::text as id from person_contact where person_id = any ($1::uuid[])`,
      [everyone],
    );
    return rows.map((row) => row.id).sort();
  }

  const members = (): string[] => [imported, entered, sentApplication, granted, taking].sort();

  test.each(['applications.read', 'applications.decide', 'system.manage'])(
    'a context made for %s reads the imported, staff, sent, granted and taking people, and not the others',
    async (permission) => {
      expect(await seen(staff(actor, permission))).toEqual(members());
      expect(await contactsSeen(staff(actor, permission))).toEqual(members());
    },
  );

  test('a context made for another permission, and one made for a season, reads none of them', async () => {
    expect(await seen(staff(actor, 'seasons.manage'))).toEqual([]);
    expect(await contactsSeen(staff(actor, 'seasons.manage'))).toEqual([]);
    // The season's own policy opens an applicant of that season; the directory opens no one else.
    const season = inSeasons(actor, 'applications.read', [open]);
    expect((await seen(season)).filter((id) => id !== sentApplication)).toEqual([]);
    expect((await contactsSeen(season)).filter((id) => id !== sentApplication)).toEqual([]);
  });

  test('a person with only a draft or only an account is not opened by an org-level context, and is once the draft is sent', async () => {
    const context = staff(actor, 'applications.read');
    const found = await seen(context);
    expect(found).not.toContain(draftOnly);
    expect(found).not.toContain(accountOnly);
    await adminRows(
      `update application set status = 'submitted', submitted_at = now(), idempotency_key = gen_random_uuid(),
            version = version + 1
        where person_id = $1`,
      [draftOnly],
    );
    expect(await seen(context)).toContain(draftOnly);
    // The person with an account only is still their own.
    expect(await seen(context)).not.toContain(accountOnly);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A merge.
// ---------------------------------------------------------------------------------------------------------

describe('a merge is refused unless the source may be merged and the target stands', () => {
  const decide = (): Context => staff(actor, 'applications.decide');
  const merge = (source: string, target: string): Promise<Answer> =>
    tryAsApp(decide(), `update person set merged_into = $2, merged_at = now() where id = $1`, [
      source,
      target,
    ]);

  test('person_mergeable is false for a person with an account, an application or a role, and one merged; true for another', async () => {
    const plain = await addPerson('imported');
    const withAccount = await addPerson('imported', 'example-merge-account');
    const withApplication = await addPerson('imported');
    // A draft also gives the applicant an automatic role; with the trigger of that role off, the application alone is
    // what this person holds.
    await withClient(database.urls.admin, async (client) => {
      await client.query('begin');
      await client.query(`alter table application disable trigger application_applicant_role`);
      await client.query(
        `insert into application (season_id, person_id, form_definition_id, core)
         select $1, $2, f.id, '{}' from form_definition f where f.season_id = $1 and f.kind = 'application'
          limit 1`,
        [open, withApplication],
      );
      await client.query(
        `alter table application enable always trigger application_applicant_role`,
      );
      await client.query('commit');
    });
    expect(
      await adminValue<string>(
        `select count(*)::text as value from role_assignment where person_id = $1`,
        [withApplication],
      ),
    ).toBe('0');
    const withRole = await addPerson('staff');
    await adminRows(
      `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'coordinator', 'org', true)`,
      [withRole],
    );
    const folded = await addPerson('imported');
    await adminRows(`update person set merged_into = $2, merged_at = now() where id = $1`, [
      folded,
      plain,
    ]);
    const answers: Record<string, boolean> = {};
    for (const [name, person] of Object.entries({
      plain,
      withAccount,
      withApplication,
      withRole,
      folded,
    })) {
      answers[name] = await adminValue<boolean>(`select person_mergeable($1::uuid) as value`, [
        person,
      ]);
    }
    expect(answers).toEqual({
      plain: true,
      withAccount: false,
      withApplication: false,
      withRole: false,
      folded: false,
    });
  });

  test('a source with an application or a role is refused with 23514 person_merge, and one without is merged', async () => {
    const target = await addPerson('imported');
    const withApplication = await addPerson('imported');
    await addApplication(withApplication, open, false);
    const withRole = await addPerson('imported');
    await adminRows(
      `insert into role_assignment (person_id, role, scope_type, active) values ($1, 'coordinator', 'org', true)`,
      [withRole],
    );
    const plain = await addPerson('imported');
    for (const source of [withApplication, withRole]) {
      expect(await merge(source, target)).toEqual({ code: '23514', constraint: 'person_merge' });
      expect(await mergedInto(source)).toBeNull();
    }
    expect(await merge(plain, target)).toEqual({ rows: 1 });
    expect(await mergedInto(plain)).toBe(target);
  });

  test('a source with an account is not merged', async () => {
    const target = await addPerson('imported');
    const withAccount = await addPerson('imported', 'example-merge-account-2');
    const answer = await merge(withAccount, target);
    expect('rows' in answer ? answer.rows : 0).toBe(0);
    expect(await mergedInto(withAccount)).toBeNull();
  });

  test('a source already merged is refused another target, and a target that is merged is refused', async () => {
    const first = await addPerson('imported');
    const second = await addPerson('imported');
    const source = await addPerson('imported');
    expect(await merge(source, first)).toEqual({ rows: 1 });
    expect(await merge(source, second)).toEqual({ code: '23514', constraint: 'person_merge' });
    expect(await mergedInto(source)).toBe(first);

    const lone = await addPerson('imported');
    const gone = await addPerson('imported');
    await adminRows(`update person set merged_into = $2, merged_at = now() where id = $1`, [
      gone,
      second,
    ]);
    expect(await merge(lone, gone)).toEqual({ code: '23514', constraint: 'person_merge' });
    expect(await mergedInto(lone)).toBeNull();
    expect(await merge(lone, second)).toEqual({ rows: 1 });
  });

  test('a merge is refused to a context made for applications.read, and people merged into the source follow it', async () => {
    const target = await addPerson('imported');
    const source = await addPerson('imported');
    const earlier = await addPerson('imported');
    const other = await addPerson('imported');
    const refused = await tryAsApp(
      staff(actor, 'applications.read'),
      `update person set merged_into = $2, merged_at = now() where id = $1`,
      [source, target],
    );
    expect('rows' in refused ? refused.rows : 1).toBe(0);
    expect(await mergedInto(source)).toBeNull();

    expect(await merge(earlier, source)).toEqual({ rows: 1 });
    expect(await merge(source, target)).toEqual({ rows: 1 });
    // The one merged into the source holds a place only towards the source's target.
    expect(
      await tryAsApp(decide(), `update person set merged_into = $2 where id = $1`, [
        earlier,
        other,
      ]),
    ).toEqual({ code: '23514', constraint: 'person_merge' });
    expect(
      await tryAsApp(decide(), `update person set merged_into = $2 where id = $1`, [
        earlier,
        target,
      ]),
    ).toEqual({ rows: 1 });
    expect(await mergedInto(earlier)).toBe(target);
  });
});

describe('mergePerson moves participations to the target, drops one for a season it has, and moves the people merged before', () => {
  test('moves the one of a season the target lacks, drops the other, and re-points the earlier merged record', async () => {
    const target = await addPerson('imported');
    const source = await addPerson('imported');
    const earlier = await addPerson('imported');
    await addParticipation(target, archived);
    await addParticipation(source, archived);
    await addParticipation(source, open);

    const context = staff(actor, 'applications.decide');
    await withContext(app, context, (client) =>
      mergePerson(client, { person: earlier, into: source }),
    );
    const result = await withContext(app, context, (client) =>
      mergePerson(client, { person: source, into: target }),
    );

    expect(result).toEqual({ moved: 1, dropped: 1, alumni: 0 });
    const held = await adminRows<{ season_id: string }>(
      `select season_id::text from participation where person_id = $1 order by season_id`,
      [target],
    );
    expect(held.map((row) => row.season_id).sort()).toEqual([archived, open].sort());
    expect(
      await adminValue<string>(
        `select count(*)::text as value from participation where person_id = $1`,
        [source],
      ),
    ).toBe('0');
    expect(await mergedInto(earlier)).toBe(target);
    expect(await mergedInto(source)).toBe(target);
  });

  test('refuses a source with an application as a merge', async () => {
    const target = await addPerson('imported');
    const source = await addPerson('imported');
    await addApplication(source, open, true);
    const failure = await withContext(app, staff(actor, 'applications.decide'), (client) =>
      mergePerson(client, { person: source, into: target }),
    ).catch((error: unknown) => error);
    expect(isPeopleError(failure, 'merge')).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A suspension.
// ---------------------------------------------------------------------------------------------------------

describe('a suspension is made under system.manage, never of one own account, naming who set it', () => {
  async function suspended(person: string): Promise<boolean> {
    return adminValue<boolean>(
      `select suspended_at is not null as value from person where id = $1`,
      [person],
    );
  }

  test('a context made for applications.decide suspends nobody; one made for system.manage suspends a person with an account', async () => {
    const holder = await addHolder('example-suspend');
    const set = `update person set suspended_at = now(), suspended_by = $2 where id = $1`;
    const decided = await tryAsApp(staff(actor, 'applications.decide'), set, [holder, actor]);
    expect('rows' in decided ? decided.rows : 1).toBe(0);
    expect(await suspended(holder)).toBe(false);

    expect(await tryAsApp(staff(actor, 'system.manage'), set, [holder, actor])).toEqual({
      rows: 1,
    });
    expect(await suspended(holder)).toBe(true);
    expect(
      await adminValue<string>(`select suspended_by::text as value from person where id = $1`, [
        holder,
      ]),
    ).toBe(actor);
  });

  test('the person made the actor of the context cannot suspend their own account', async () => {
    const own = await addHolder('example-own');
    const set = `update person set suspended_at = now(), suspended_by = $1 where id = $1`;
    const answer = await tryAsApp(staff(own, 'system.manage'), set, [own]);
    expect('rows' in answer ? answer.rows : 1).toBe(0);
    expect(await suspended(own)).toBe(false);
  });

  test('suspended_by names the context person: another name is refused with 23514 person_suspended', async () => {
    const holder = await addHolder('example-by');
    const someoneElse = await addPerson('staff');
    const set = `update person set suspended_at = now(), suspended_by = $2 where id = $1`;
    expect(await tryAsApp(staff(actor, 'system.manage'), set, [holder, someoneElse])).toEqual({
      code: '23514',
      constraint: 'person_suspended',
    });
    expect(await suspended(holder)).toBe(false);
    expect(await tryAsApp(staff(actor, 'system.manage'), set, [holder, actor])).toEqual({
      rows: 1,
    });
  });

  test('setSuspension refuses oneself and a state already so, and gives the account', async () => {
    const holder = await addHolder('example-set');
    const context = staff(actor, 'system.manage');
    const reason = (work: () => Promise<unknown>): Promise<string> =>
      work().then(
        () => 'none',
        (error: unknown) => (isPeopleError(error) ? error.reason : 'other'),
      );
    const run = (person: string, who: string, flag: boolean): Promise<{ sub: string | null }> =>
      withContext(app, context, (client) =>
        setSuspension(client, { person, actor: who, suspended: flag }),
      );
    expect(await reason(() => run(actor, actor, true))).toBe('own');
    expect(await reason(() => run(holder, actor, false))).toBe('state');
    const done = await run(holder, actor, true);
    expect(done.sub).toMatch(/^example-set-/);
    expect(await suspended(holder)).toBe(true);
    expect(await reason(() => run(holder, actor, true))).toBe('state');
    await run(holder, actor, false);
    expect(await suspended(holder)).toBe(false);
  });

  test('setSuspension suspends a person without an account and lifts it, with the same record and no account to give', async () => {
    const bare = await addPerson('imported');
    const run = (flag: boolean): Promise<{ sub: string | null }> =>
      withContext(app, staff(actor, 'system.manage'), (client) =>
        setSuspension(client, { person: bare, actor, suspended: flag }),
      );
    expect(await run(true)).toEqual({ sub: null });
    expect(await suspended(bare)).toBe(true);
    expect(await run(false)).toEqual({ sub: null });
    expect(await suspended(bare)).toBe(false);
    expect(
      await adminRows(
        `select action, actor_person::text as actor, fields from audit_event
          where entity = 'person' and entity_id = $1 order by id`,
        [bare],
      ),
    ).toEqual([
      { action: 'person.suspend', actor, fields: ['suspended_at', 'suspended_by'] },
      { action: 'person.reinstate', actor, fields: ['suspended_at', 'suspended_by'] },
    ]);
  });

  test('a suspended record without an account is not folded into another person', async () => {
    const target = await addPerson('imported');
    const source = await addPerson('imported');
    await adminRows(`update person set suspended_at = now(), suspended_by = $2 where id = $1`, [
      source,
      actor,
    ]);
    const merge = (): Promise<unknown> =>
      withContext(app, staff(actor, 'applications.decide'), (client) =>
        mergePerson(client, { person: source, into: target }),
      ).catch((error: unknown) => error);
    expect(isPeopleError(await merge(), 'merge')).toBe(true);
    // Past the function's own check, the database refuses it.
    expect(
      await tryAsApp(
        staff(actor, 'applications.decide'),
        'update person set merged_into = $2, merged_at = now() where id = $1',
        [source, target],
      ),
    ).toEqual({ code: '23514', constraint: 'person_merge' });
    await adminRows(`update person set suspended_at = null, suspended_by = null where id = $1`, [
      source,
    ]);
    expect(await merge()).toMatchObject({ moved: 0 });
  });
});

describe('a suspended account has no person, and claim_person refuses it with 42501', () => {
  test('person_of_account gives the person of an account that stands and none once it is suspended', async () => {
    const sub = `example-lookup-${counter}`;
    const holder = await addPerson('self', sub);
    const lookup = async (): Promise<string | null> =>
      withClient(
        database.urls.app,
        async (client) =>
          (
            await client.query<{ found: string | null }>(
              'select person_of_account($1::text) as found',
              [sub],
            )
          ).rows[0]?.found ?? null,
      );
    expect(await lookup()).toBe(holder);
    await adminRows(`update person set suspended_at = now(), suspended_by = $2 where id = $1`, [
      holder,
      actor,
    ]);
    expect(await lookup()).toBeNull();
  });

  test('claim_person raises 42501 for a suspended account and gives the person of one that stands', async () => {
    const sub = `example-claim-${counter}`;
    const holder = await addPerson('self', sub);
    await addContact(holder, `claim${counter}@example.org`, true);
    const claim = async (): Promise<string | null | { code: string | undefined }> =>
      withClient(database.urls.app, async (client) => {
        try {
          const { rows } = await client.query<{ id: string | null }>(
            `select claim_person($1, $2, 'Example', 'Example', 'en')::text as id`,
            [sub, `claim${counter}@example.org`],
          );
          return rows[0]?.id ?? null;
        } catch (error) {
          return { code: (error as { code?: string }).code };
        }
      });
    expect(await claim()).toBe(holder);
    await adminRows(`update person set suspended_at = now(), suspended_by = $2 where id = $1`, [
      holder,
      actor,
    ]);
    expect(await claim()).toEqual({ code: '42501' });
  });
});

// ---------------------------------------------------------------------------------------------------------
// The claim of a merged record.
// ---------------------------------------------------------------------------------------------------------

describe('claim_person and a merged record', () => {
  async function claim(sub: string, email: string, names: boolean): Promise<string | null> {
    return withClient(database.urls.app, async (client) => {
      const { rows } = await client.query<{ id: string | null }>(
        `select claim_person($1, $2, $3, $4, 'en')::text as id`,
        [sub, email, names ? 'Example' : null, names ? 'Example' : null],
      );
      return rows[0]?.id ?? null;
    });
  }

  test('an address of a merged record links the imported person it was merged into', async () => {
    const target = await addPerson('imported');
    const folded = await addPerson('imported');
    const email = `merged${counter}@example.org`;
    await addContact(folded, email);
    await adminRows(`update person set merged_into = $2, merged_at = now() where id = $1`, [
      folded,
      target,
    ]);
    const sub = `example-merged-${counter}`;
    expect(await claim(sub, email, false)).toBe(target);
    expect(
      await adminValue<string | null>(`select account_sub as value from person where id = $1`, [
        target,
      ]),
    ).toBe(sub);
    expect(
      await adminValue<string | null>(`select account_sub as value from person where id = $1`, [
        folded,
      ]),
    ).toBeNull();
  });

  test('when the person it was merged into has an account, nobody is linked', async () => {
    const holderSub = `example-holder-${counter}`;
    const target = await addPerson('imported', holderSub);
    const folded = await addPerson('imported');
    const email = `held${counter}@example.org`;
    await addContact(folded, email);
    await adminRows(`update person set merged_into = $2, merged_at = now() where id = $1`, [
      folded,
      target,
    ]);
    const sub = `example-other-${counter}`;
    expect(await claim(sub, email, false)).toBeNull();
    expect(
      await adminValue<string | null>(`select account_sub as value from person where id = $1`, [
        target,
      ]),
    ).toBe(holderSub);
    expect(
      await adminValue<string>(
        `select count(*)::text as value from person where account_sub = $1`,
        [sub],
      ),
    ).toBe('0');
    const made = await claim(sub, email, true);
    expect(made).not.toBeNull();
    expect(made).not.toBe(target);
    expect(made).not.toBe(folded);
  });
});

// ---------------------------------------------------------------------------------------------------------
// returnee.
// ---------------------------------------------------------------------------------------------------------

describe('returnee is true for a participation in another season', () => {
  async function returnee(person: string): Promise<boolean> {
    await addApplication(person, open, false);
    return adminValue<boolean>(
      `select returnee as value from application where person_id = $1 and season_id = $2`,
      [person, open],
    );
  }

  test('a participation of the archived season gives true; one of the same season and none give false', async () => {
    const before = await addPerson('self');
    await addParticipation(before, archived);
    const same = await addPerson('self');
    await addParticipation(same, open);
    const none = await addPerson('self');
    expect(await returnee(before)).toBe(true);
    expect(await returnee(same)).toBe(false);
    expect(await returnee(none)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The churches.
// ---------------------------------------------------------------------------------------------------------

describe('the churches are written under seasons.manage or system.manage, and a folded name is unique across churches and aliases', () => {
  async function addChurchAs(context: Context, name: string): Promise<Answer> {
    return tryAsApp(context, `insert into church (name) values ($1)`, [name]);
  }

  test('a context made for seasons.manage or system.manage writes a church; one made for applications.read is refused with 42501', async () => {
    const reader = await addChurchAs(staff(actor, 'applications.read'), 'Church Reader Example');
    expect(reader).toEqual({ code: '42501', constraint: undefined });
    expect(await addChurchAs(staff(actor, 'seasons.manage'), 'Church Season Example')).toEqual({
      rows: 1,
    });
    expect(await addChurchAs(staff(actor, 'system.manage'), 'Church System Example')).toEqual({
      rows: 1,
    });
  });

  test('a name that is an alias is refused for a church, and one that is a church for an alias, with church_name_taken', async () => {
    const context = staff(actor, 'seasons.manage');
    const first = await adminValue<string>(
      `insert into church (name) values ('Biserica Alfa Example') returning id::text as value`,
    );
    await adminRows(
      `insert into church_alias (church_id, name) values ($1, 'Biserica Beta Example')`,
      [first],
    );
    expect(await addChurchAs(context, 'BISERICA  beta example')).toEqual({
      code: '23505',
      constraint: 'church_name_taken',
    });
    expect(
      await tryAsApp(context, `insert into church_alias (church_id, name) values ($1, $2)`, [
        first,
        'biserica alfa  EXAMPLE',
      ]),
    ).toEqual({ code: '23505', constraint: 'church_name_taken' });
    expect(await addChurchAs(context, 'Biserica Gamma Example')).toEqual({ rows: 1 });
  });
});

describe('the merge of a church moves its aliases, deletes it, names it as an alias, raises the version of the target; a rename of an old version is stale', () => {
  test('mergeChurch and renameChurch', async () => {
    const context = staff(actor, 'seasons.manage');
    const source = await adminValue<string>(
      `insert into church (name) values ('Church Source Example') returning id::text as value`,
    );
    const target = await adminValue<string>(
      `insert into church (name) values ('Church Target Example') returning id::text as value`,
    );
    await adminRows(
      `insert into church_alias (church_id, name) values ($1, 'Church Old Example')`,
      [source],
    );
    const version = await adminValue<number>(`select version as value from church where id = $1`, [
      target,
    ]);

    await withContext(app, context, (client) =>
      mergeChurch(client, { church: source, into: target }),
    );

    expect(
      await adminValue<string>(`select count(*)::text as value from church where id = $1`, [
        source,
      ]),
    ).toBe('0');
    const aliases = await adminRows<{ name: string }>(
      `select name from church_alias where church_id = $1 order by name`,
      [target],
    );
    expect(aliases.map((row) => row.name)).toEqual(['Church Old Example', 'Church Source Example']);
    expect(
      await adminValue<number>(`select version as value from church where id = $1`, [target]),
    ).toBe(version + 1);

    const stale = await withContext(app, context, (client) =>
      renameChurch(client, { church: target, version, name: 'Church Renamed Example' }),
    ).catch((error: unknown) => error);
    expect(isPeopleError(stale, 'stale')).toBe(true);
    await withContext(app, context, (client) =>
      renameChurch(client, {
        church: target,
        version: version + 1,
        name: 'Church Renamed Example',
      }),
    );
    expect(
      await adminValue<string>(`select name as value from church where id = $1`, [target]),
    ).toBe('Church Renamed Example');
  });
});
