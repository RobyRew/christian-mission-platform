/**
 * Rules of P4-02 (docs/hardening.md, "The rules their builders named", "P4-02 — data lifecycle") that the
 * database holds, each as a test of 0055_data_lifecycle.sql and the migrations that redefine its parts
 * (0063, 0065, 0067, 0071, 0109): who may make, read and remove an export; the guards of exports and erasures; the
 * periods; what the staff contexts see; what the owner's functions do outside the job; the daily rules of
 * `retention_apply`; the release of assets. Rows are written as the superuser; staff questions are asked as
 * `app_rw` in a context made by hand, the job's as `worker_rw` in the system context `retention`. Names and
 * addresses are invented. A refusal is always asked beside the same statement by someone the rule allows.
 */
import { randomBytes } from 'node:crypto';

import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { HOLDING_GROUPS } from '../src/lifecycle/subject.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;

const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const NADIA_DRAFT = '5eed0307-0004-4000-8000-000000000010';
const NADIA = '5eed0203-0001-4000-8000-000000000001';

const FILE = `decode(repeat('00', 22), 'hex')`;
const RETENTION: Context = { system: 'retention' };

let database: MigratedDatabase;
let app: pg.Pool;
let web: pg.Pool;
let worker: pg.Pool;
let admin: pg.Pool;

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

/** A person's own context: no purpose, no permission. */
function own(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

type Answer = { changed: number } | { code: string | undefined; constraint: string | undefined };

/** What the database answered to a statement run on `pool` in `context`. */
async function answerOn(
  pool: pg.Pool,
  context: Context,
  text: string,
  values: unknown[] = [],
): Promise<Answer> {
  try {
    const result = await withContext(pool, context, (client) => client.query(text, values));
    return { changed: result.rowCount ?? 0 };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

const asAppAnswer = (context: Context, text: string, values: unknown[] = []) =>
  answerOn(app, context, text, values);

async function rowsOn<T>(
  pool: pg.Pool,
  context: Context,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withContext(
    pool,
    context,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

const asApp = <T>(context: Context, text: string, values: unknown[] = []) =>
  rowsOn<T>(app, context, text, values);

/** The superuser's statement outside every context. */
async function bare(text: string, values: unknown[] = []): Promise<Answer> {
  try {
    const result = await withClient(database.urls.admin, (client) => client.query(text, values));
    return { changed: result.rowCount ?? 0 };
  } catch (error) {
    const { code, constraint } = error as { code?: string; constraint?: string };
    return { code, constraint };
  }
}

let counter = 0;

async function addPerson(
  name: string,
  source: 'self' | 'imported' | 'staff' = 'staff',
  account?: string,
): Promise<string> {
  counter += 1;
  return adminValue<string>(
    `insert into person (given_name, family_name, source, account_sub)
     values ($1, 'Example', $2, $3) returning id::text as value`,
    [`${name}${counter}`, source, account ?? null],
  );
}

async function addRequest(
  person: string,
  kind: 'export' | 'erasure' | 'correction',
): Promise<string> {
  return adminValue<string>(
    `insert into data_request (person_id, kind, words)
     values ($1, $2, case when $2 = 'correction' then 'My city is wrong.' end) returning id::text as value`,
    [person, kind],
  );
}

/** An export written outside every context: who made it and when it ends are given. */
async function addExport(
  person: string,
  madeBy: string,
  request: string | null,
  ends = "now() + interval '1 day'",
): Promise<string> {
  return adminValue<string>(
    `insert into data_export (person_id, request_id, made_by, expires_at, file, entries)
     values ($1, $2, $3, ${ends}, ${FILE}, 1) returning id::text as value`,
    [person, request, madeBy],
  );
}

async function addContact(person: string, email: string): Promise<void> {
  await adminRows(
    `insert into person_contact (person_id, email, verified_at) values ($1, $2, now())`,
    [person, email],
  );
}

async function addMessage(email: string): Promise<string> {
  return adminValue<string>(
    `insert into contact_message (submission_id, kind, route, addressed_role, locale, name, email, body)
     values (gen_random_uuid(), 'message', 'general', 'coordinator', 'en', 'Example Sender', $1,
             'An invented message for the test.')
     returning id::text as value`,
    [email],
  );
}

async function retentionApply(): Promise<{ rule: string; removed: number; files: string[] }[]> {
  return rowsOn(worker, RETENTION, 'select rule, removed, files from retention_apply()');
}

let boss: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 2);
  web = createPool(database.urls.web, 2);
  worker = createPool(database.urls.worker, 2);
  admin = createPool(database.urls.admin, 2);
  boss = await addPerson('Boss');
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await web.end();
  await worker.end();
  await admin.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('P4-02: an export of one’s own data and an erasure of oneself are refused', () => {
  test('the policies refuse the insert for the actor’s own id and take it for another person', async () => {
    const me = await addPerson('Me');
    const other = await addPerson('Other');
    const makeExport = `insert into data_export (person_id, file, entries) values ($1, ${FILE}, 1)`;
    const decide = 'insert into erasure (person_id) values ($1)';
    expect(await asAppAnswer(staff(me, 'exports.people'), makeExport, [me])).toMatchObject({
      code: '42501',
    });
    expect(await asAppAnswer(staff(me, 'seasons.delete_data'), decide, [me])).toMatchObject({
      code: '42501',
    });
    expect(await asAppAnswer(staff(me, 'exports.people'), makeExport, [other])).toEqual({
      changed: 1,
    });
    expect(await asAppAnswer(staff(me, 'seasons.delete_data'), decide, [other])).toEqual({
      changed: 1,
    });
  });

  test('the checks data_export_not_own and erasure_not_own refuse a row of one person made and decided by themself', async () => {
    const me = await addPerson('Me');
    const other = await addPerson('Other');
    const insertExport = (by: string) =>
      bare(
        `insert into data_export (person_id, made_by, expires_at, file, entries)
         values ($1, $2, now() + interval '1 day', ${FILE}, 1)`,
        [me, by],
      );
    expect(await insertExport(me)).toMatchObject({
      code: '23514',
      constraint: 'data_export_not_own',
    });
    expect(await insertExport(other)).toEqual({ changed: 1 });
    const insertErasure = (by: string) =>
      bare('insert into erasure (person_id, decided_by) values ($1, $2) on conflict do nothing', [
        me,
        by,
      ]);
    expect(await insertErasure(me)).toMatchObject({ code: '23514', constraint: 'erasure_not_own' });
    expect(await insertErasure(other)).toEqual({ changed: 1 });
  });
});

describe('P4-02: only lifecycle_exports() makes or reads staff exports; a person reads only the export that answers their request', () => {
  test('exports.people for the organisation reads and makes; every other context reads none and makes none', async () => {
    const subject = await addPerson('Subject');
    const other = await addPerson('Other');
    const request = await addRequest(subject, 'export');
    const plain = await addExport(subject, boss, null);
    const answering = await addExport(subject, boss, request);
    const read = 'select id::text as id from data_export where person_id = $1 order by id';
    const both = [plain, answering].sort();

    const staffRows = await asApp<{ id: string }>(staff(boss, 'exports.people'), read, [subject]);
    expect(staffRows.map((row) => row.id)).toEqual(both);
    for (const context of [
      staff(boss, 'seasons.delete_data'),
      staff(boss, 'applications.read'),
      { system: 'reminders' } as Context,
      staff(subject, 'checklists.use'),
    ]) {
      expect(await asApp(context, read, [subject])).toEqual([]);
    }
    // A person reads the export that answers their own request, and none other; no one else reads it.
    expect(
      (await asApp<{ id: string }>(own(subject), read, [subject])).map((row) => row.id),
    ).toEqual([answering]);
    expect(await asApp(own(other), read, [subject])).toEqual([]);
    // Staff make an export of another person under the permission only.
    const make = `insert into data_export (person_id, file, entries) values ($1, ${FILE}, 1)`;
    expect(await asAppAnswer(staff(boss, 'seasons.delete_data'), make, [subject])).toMatchObject({
      code: '42501',
    });
    expect(await asAppAnswer(own(boss), make, [subject])).toMatchObject({ code: '42501' });
    expect(await asAppAnswer(staff(boss, 'exports.people'), make, [subject])).toEqual({
      changed: 1,
    });
  });
});

describe('P4-02: data_export_guard', () => {
  test('made_by and expires_at come from the context and from the export_file period', async () => {
    const subject = await addPerson('Subject');
    const make = `insert into data_export (person_id, file, entries) values ($1, ${FILE}, 1) returning id::text as id`;
    const first = (await asApp<{ id: string }>(staff(boss, 'exports.people'), make, [subject]))[0];
    if (first === undefined) throw new Error('No export');
    const kept = (id: string) =>
      adminRows<{ made_by: string; matches: boolean }>(
        `select made_by::text as made_by,
                expires_at = created_at + make_interval(days => (select days from retention_period where rule = 'export_file'))
                  as matches
           from data_export where id = $1`,
        [id],
      );
    expect(await kept(first.id)).toEqual([{ made_by: boss, matches: true }]);
    // The period is a setting: another value gives another end.
    await asApp(
      staff(boss, 'seasons.delete_data'),
      `select * from retention_period_set('export_file', 3)`,
    );
    const second = (await asApp<{ id: string }>(staff(boss, 'exports.people'), make, [subject]))[0];
    if (second === undefined) throw new Error('No export');
    expect(await kept(second.id)).toEqual([{ made_by: boss, matches: true }]);
    expect(
      await adminValue<number>(
        `select (extract(epoch from expires_at - created_at) / 86400)::integer as value from data_export where id = $1`,
        [second.id],
      ),
    ).toBe(3);
    await asApp(
      staff(boss, 'seasons.delete_data'),
      `select * from retention_period_set('export_file', 7)`,
    );
  });

  test('no update; a delete only under retention; a request must be the same person’s request to export', async () => {
    const subject = await addPerson('Subject');
    const other = await addPerson('Other');
    const mine = await addRequest(subject, 'export');
    const theirs = await addRequest(other, 'export');
    const erase = await addRequest(subject, 'erasure');
    const make = `insert into data_export (person_id, request_id, file, entries) values ($1, $2, ${FILE}, 1)`;
    const context = staff(boss, 'exports.people');
    expect(await asAppAnswer(context, make, [subject, theirs])).toMatchObject({
      code: '23514',
      constraint: 'data_export_request',
    });
    expect(await asAppAnswer(context, make, [subject, erase])).toMatchObject({
      code: '23514',
      constraint: 'data_export_request',
    });
    expect(await asAppAnswer(context, make, [subject, mine])).toEqual({ changed: 1 });

    const id = await addExport(subject, boss, null);
    expect(await bare('update data_export set entries = 2 where id = $1', [id])).toMatchObject({
      code: '23514',
      constraint: 'data_export_guard',
    });
    expect(
      await answerOn(admin, RETENTION, 'update data_export set entries = 2 where id = $1', [id]),
    ).toMatchObject({
      code: '23514',
      constraint: 'data_export_guard',
    });
    expect(await bare('delete from data_export where id = $1', [id])).toMatchObject({
      code: '23514',
      constraint: 'data_export_guard',
    });
    expect(
      await answerOn(admin, context, 'delete from data_export where id = $1', [id]),
    ).toMatchObject({
      code: '23514',
      constraint: 'data_export_guard',
    });
    expect(await answerOn(admin, RETENTION, 'delete from data_export where id = $1', [id])).toEqual(
      { changed: 1 },
    );
  });
});

describe('P4-02: erasure_guard', () => {
  test('an erasure is decided as scheduled only, once per person', async () => {
    const one = await addPerson('One');
    const decideDone = `insert into erasure (person_id, state, done_at) values ($1, 'done', now())`;
    expect(
      await answerOn(admin, staff(boss, 'seasons.delete_data'), decideDone, [one]),
    ).toMatchObject({
      code: '23514',
      constraint: 'erasure_guard',
    });
    expect(
      await asAppAnswer(
        staff(boss, 'seasons.delete_data'),
        'insert into erasure (person_id) values ($1)',
        [one],
      ),
    ).toEqual({ changed: 1 });
    expect(
      await bare('insert into erasure (person_id, decided_by) values ($1, $2)', [one, boss]),
    ).toMatchObject({
      code: '23505',
      constraint: 'erasure_one',
    });
    expect(
      await adminValue<number>(
        'select count(*)::integer as value from erasure where person_id = $1',
        [one],
      ),
    ).toBe(1);
  });

  test('only retention moves scheduled to done, once; it is never deleted', async () => {
    const one = await addPerson('One');
    await bare('insert into erasure (person_id, decided_by) values ($1, $2)', [one, boss]);
    const done = `update erasure set state = 'done', done_at = now() where person_id = $1`;
    expect(await bare(done, [one])).toMatchObject({ code: '23514', constraint: 'erasure_guard' });
    expect(await answerOn(admin, staff(boss, 'seasons.delete_data'), done, [one])).toMatchObject({
      code: '23514',
      constraint: 'erasure_guard',
    });
    // Another person for the control: the same move under retention is taken, a second move is not.
    expect(await answerOn(admin, RETENTION, done, [one])).toEqual({ changed: 1 });
    expect(await answerOn(admin, RETENTION, done, [one])).toMatchObject({
      code: '23514',
      constraint: 'erasure_guard',
    });
    expect(
      await answerOn(
        admin,
        RETENTION,
        `update erasure set state = 'scheduled', done_at = null where person_id = $1`,
        [one],
      ),
    ).toMatchObject({ code: '23514', constraint: 'erasure_guard' });
    for (const context of [RETENTION, staff(boss, 'seasons.delete_data')]) {
      expect(
        await answerOn(admin, context, 'delete from erasure where person_id = $1', [one]),
      ).toMatchObject({
        code: '23514',
        constraint: 'erasure_guard',
      });
    }
    expect(await bare('delete from erasure where person_id = $1', [one])).toMatchObject({
      code: '23514',
    });

    const two = await addPerson('Two');
    const three = await addPerson('Three');
    await bare('insert into erasure (person_id, decided_by) values ($1, $2)', [two, boss]);
    expect(
      await answerOn(
        admin,
        RETENTION,
        `update erasure set state = 'done', done_at = now(), person_id = $2 where person_id = $1`,
        [two, three],
      ),
    ).toMatchObject({ code: '23514', constraint: 'erasure_guard' });
  });
});

describe('P4-02: retention_period_set', () => {
  const set = (days: number, rule = 'unsent_draft') =>
    `select * from retention_period_set('${rule}', ${days})`;
  const held = (rule: string) =>
    adminValue<number>('select days as value from retention_period where rule = $1', [rule]);

  test('changes nothing outside seasons.delete_data held for the organisation', async () => {
    const holder = staff(boss, 'seasons.delete_data');
    const forOther: Context = {
      actor: {
        person: boss,
        purpose: 'exports.people',
        permissions: ['seasons.delete_data', 'exports.people'],
        regions: [],
        seasons: [],
        teams: [],
      },
    };
    const notHeld: Context = {
      actor: {
        person: boss,
        purpose: 'seasons.delete_data',
        permissions: [],
        regions: [],
        seasons: [],
        teams: [],
      },
    };
    for (const context of [
      staff(boss, 'exports.people'),
      forOther,
      notHeld,
      own(boss),
      { system: 'retention' } as Context,
    ]) {
      expect(await asApp(context, set(30))).toEqual([]);
      expect(await held('unsent_draft')).toBe(90);
    }
    expect(await asApp(holder, set(30))).toMatchObject([{ rule: 'unsent_draft', days: 30 }]);
    expect(await held('unsent_draft')).toBe(30);
    await asApp(holder, set(90));
  });

  test('the table check holds the bounds 1..90 and 1..7', async () => {
    const holder = staff(boss, 'seasons.delete_data');
    const refused = { code: '23514', constraint: 'retention_period_bounds' };
    for (const [rule, days] of [
      ['unsent_draft', 91],
      ['unsent_draft', 0],
      ['sensitive_not_taken', 91],
      ['export_file', 8],
      ['export_file', 0],
    ] as const) {
      expect(await asAppAnswer(holder, set(days, rule))).toMatchObject(refused);
    }
    for (const [rule, days] of [
      ['unsent_draft', 90],
      ['sensitive_not_taken', 1],
      ['export_file', 7],
      ['export_file', 1],
    ] as const) {
      expect(await asAppAnswer(holder, set(days, rule))).toEqual({ changed: 1 });
    }
    await asApp(holder, set(7, 'export_file'));
    await asApp(holder, set(90, 'sensitive_not_taken'));
  });
});

describe('P4-02: lifecycle_holdings and lifecycle_export', () => {
  test('give nothing in any other context and nothing for one’s own id', async () => {
    const subject = await addPerson('Subject');
    await addContact(subject, 'subject-holdings@example.org');
    const holdings = 'select entity from lifecycle_holdings($1)';
    const exported = 'select entity from lifecycle_export($1)';
    for (const text of [holdings, exported]) {
      expect((await asApp(staff(boss, 'exports.people'), text, [subject])).length).toBeGreaterThan(
        0,
      );
      for (const context of [
        staff(boss, 'applications.read'),
        staff(boss, 'seasons.manage'),
        own(boss),
        own(subject),
        { system: 'reminders' } as Context,
      ]) {
        expect(await asApp(context, text, [subject])).toEqual([]);
      }
      // One's own id, under the permission that opens everyone else's.
      expect(await asApp(staff(subject, 'exports.people'), text, [subject])).toEqual([]);
    }
    expect(
      (await asApp(staff(boss, 'seasons.delete_data'), holdings, [subject])).length,
    ).toBeGreaterThan(0);
    expect(await asApp(staff(subject, 'seasons.delete_data'), holdings, [subject])).toEqual([]);
    // `lifecycle_export` is for exports.people alone.
    expect(await asApp(staff(boss, 'seasons.delete_data'), exported, [subject])).toEqual([]);
  });
});

describe('P4-02: the lifecycle staff contexts read a person only if lifecycle_person_shown opens them', () => {
  test('the directory, a request, an export or an erasure opens a person; an account alone does not', async () => {
    const directory = await addPerson('Directory');
    const closed = await addPerson('Closed', 'self', 'sub-closed-example');
    const asked = await addPerson('Asked', 'self', 'sub-asked-example');
    const exported = await addPerson('Exported', 'self', 'sub-exported-example');
    const erased = await addPerson('Erased', 'self', 'sub-erased-example');
    await addRequest(asked, 'export');
    await addExport(exported, boss, null);
    await bare('insert into erasure (person_id, decided_by) values ($1, $2)', [erased, boss]);
    const read = 'select id::text as id from person where id = any ($1::uuid[]) order by id';
    const people = [directory, closed, asked, exported, erased];
    const shown = [directory, asked, exported, erased].sort();
    for (const permission of ['exports.people', 'seasons.delete_data']) {
      const rows = await asApp<{ id: string }>(staff(boss, permission), read, [people]);
      expect(rows.map((row) => row.id)).toEqual(shown);
    }
  });
});

describe('P4-02: every service may run lifecycle_reads() and lifecycle_removes()', () => {
  test('the two read the context alone, and web_ro passes the policies of a view of the owner’s that name them', async () => {
    const ask = 'select lifecycle_reads() as reads, lifecycle_removes() as removes';
    expect(await rowsOn(app, staff(boss, 'exports.people'), ask)).toEqual([
      { reads: true, removes: false },
    ]);
    expect(await rowsOn(app, staff(boss, 'seasons.delete_data'), ask)).toEqual([
      { reads: true, removes: false },
    ]);
    expect(await rowsOn(app, own(boss), ask)).toEqual([{ reads: false, removes: false }]);
    expect(await rowsOn(worker, RETENTION, ask)).toEqual([{ reads: true, removes: true }]);
    expect(await rowsOn(worker, { system: 'reminders' }, ask)).toEqual([
      { reads: false, removes: false },
    ]);
    expect(await rowsOn(web, { system: 'retention' }, ask)).toEqual([
      { reads: false, removes: false },
    ]);
    // The public site's view of the owner's testimonials is read by web_ro, whose rows pass the policies.
    expect(
      await answerOn(web, { system: 'reminders' }, 'select id from testimonial_public'),
    ).not.toHaveProperty('code');
  });
});

describe('P4-02: the four *_guard_remove triggers let only the retention context delete', () => {
  test('a survey response, a published testimonial, a reply and a location proposal stay for other contexts and go for retention', async () => {
    const message = await addMessage('guards@example.org');
    const reply = await adminValue<string>(
      `insert into contact_reply (message_id, author, body, outbox_id)
       values ($1, $2, 'An invented reply.', gen_random_uuid()) returning id::text as value`,
      [message, boss],
    );
    const proposalMessage = await adminValue<string>(
      `insert into contact_message (submission_id, kind, route, addressed_role, locale, name, email, body)
       values (gen_random_uuid(), 'location', 'location', 'coordinator', 'en', 'Example Sender', 'guards2@example.org', null) returning id::text as value`,
    );
    await adminRows(
      `insert into location_proposal (message_id, country, place, site, aim, reason)
       values ($1, 'RO', 'Example Place', 'school', 'An invented aim for the test.', 'An invented reason for the test.')`,
      [proposalMessage],
    );
    const author = await addPerson('Author');
    const testimonial = await adminValue<string>(
      `insert into testimonial (author_id, season_id, name, quote, original_locale, status, published_at,
                                consent_given_by, consent_means, consent_recorded_by, consent_recorded_at)
       values ($1, $2, 'Example', '{"en": "Thank you"}', 'en', 'published', now(), 'self', 'online', $1, now())
       returning id::text as value`,
      [author, SUMMER_CAMPS],
    );
    const cases = [
      { table: 'survey_response', key: 'id', id: NADIA_DRAFT },
      { table: 'testimonial', key: 'id', id: testimonial },
      { table: 'contact_reply', key: 'id', id: reply },
      { table: 'location_proposal', key: 'message_id', id: proposalMessage },
    ];
    for (const { table, key, id } of cases) {
      const remove = `delete from ${table} where ${key} = $1`;
      const count = () =>
        adminValue<number>(`select count(*)::integer as value from ${table} where ${key} = $1`, [
          id,
        ]);
      expect(await count(), table).toBe(1);
      for (const context of [
        staff(boss, 'seasons.delete_data'),
        { system: 'reminders' } as Context,
        own(NADIA),
      ]) {
        expect(await answerOn(admin, context, remove, [id]), table).toMatchObject({
          code: '23514',
        });
      }
      expect(await bare(remove, [id]), table).toMatchObject({ code: '23514' });
      expect(await count(), table).toBe(1);
      expect(await answerOn(admin, RETENTION, remove, [id]), table).toEqual({ changed: 1 });
      expect(await count(), table).toBe(0);
    }
  });
});

describe('P4-02: lifecycle_free_assets', () => {
  test('removes only assets no other row names, and gives the keys of the original and of each variant', async () => {
    const asset = (variants: string) =>
      adminValue<string>(
        `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at)
         values ('image', 'image/webp', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 100, 640, 400, 'ready',
                 $1::jsonb, now())
         returning id::text as value`,
        [variants],
      );
    const variants = JSON.stringify([
      { format: 'webp', width: 320, height: 200, bytes: 500 },
      { format: 'avif', width: 640, height: 400, bytes: 700 },
    ]);
    const free = await asset(variants);
    const named = await asset(variants);
    const author = await addPerson('Author');
    await adminRows(
      `insert into testimonial (author_id, season_id, name, quote, original_locale, status, photo_asset_id,
                                consent_given_by, consent_means, consent_recorded_by, consent_recorded_at)
       values ($1, $2, 'Example', '{"en": "Thank you"}', 'en', 'pending', $3, 'self', 'online', $1, now())`,
      [author, SUMMER_CAMPS, named],
    );

    const keys = await adminValue<string[]>('select lifecycle_free_assets($1::uuid[]) as value', [
      [free, named, null],
    ]);
    expect([...keys].sort()).toEqual(
      [`${free}/320.webp`, `${free}/640.avif`, `${free}/original`].sort(),
    );
    const left = await adminRows<{ id: string }>(
      'select id::text as id from media_asset where id = any ($1::uuid[])',
      [[free, named]],
    );
    expect(left).toEqual([{ id: named }]);
  });
});

// docs/hardening.md, "Hardening review H7", erasure of public copies.
describe('H7: the public copies of an asset that lifecycle_free_assets deletes', () => {
  /** A name as the public store gives it: 32 hexadecimal digits and the form of the file. */
  const nameOf = (format: string): string => `${randomBytes(16).toString('hex')}.${format}`;

  /** A published image whose variants have these names; the widths tell them apart. */
  const publishedImage = (names: readonly string[]): Promise<string> =>
    adminValue<string>(
      `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants,
                                processed_at, visibility, published_at)
       values ('image', 'image/webp', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 100, 640, 400,
               'ready', $1::jsonb, now(), 'public', now())
       returning id::text as value`,
      [
        JSON.stringify(
          names.map((name, index) => ({
            format: name.split('.')[1],
            width: 320 + index,
            height: 200,
            bytes: 500,
            public_name: name,
          })),
        ),
      ],
    );

  const free = (...assets: string[]): Promise<string[]> =>
    adminValue<string[]>('select lifecycle_free_assets($1::uuid[]) as value', [assets]);

  const waiting = (): Promise<{ id: string; name: string }[]> =>
    adminRows<{ id: string; name: string }>(
      'select id::text as id, name from erased_public_file order by name',
    );

  beforeEach(async () => {
    await adminRows('delete from erased_public_file');
  });

  test('are kept by their names, and not among the private keys; a private asset and one another row names leave none', async () => {
    const [webp, avif, pdf, held] = [nameOf('webp'), nameOf('avif'), nameOf('pdf'), nameOf('webp')];
    const image = await publishedImage([webp, avif]);
    const document = await adminValue<string>(
      `insert into media_asset (kind, content_type, hash, byte_size, state, public_name, visibility, published_at)
       values ('pdf', 'application/pdf', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 10, 'ready', $1,
               'public', now())
       returning id::text as value`,
      [pdf],
    );
    const secret = await adminValue<string>(
      `insert into media_asset (kind, content_type, hash, byte_size, state)
       values ('pdf', 'application/pdf', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 10, 'ready')
       returning id::text as value`,
    );
    const named = await publishedImage([held]);
    await adminRows(
      `insert into testimonial (author_id, season_id, name, quote, original_locale, status, photo_asset_id,
                                consent_given_by, consent_means, consent_recorded_by, consent_recorded_at)
       values ($1, $2, 'Example', '{"en": "Thank you"}', 'en', 'pending', $3, 'self', 'online', $1, now())`,
      [await addPerson('Author'), SUMMER_CAMPS, named],
    );

    const keys = await free(image, document, secret, named);

    expect([...keys].sort()).toEqual(
      [
        `${image}/original`,
        `${image}/320.webp`,
        `${image}/321.avif`,
        `${document}/original`,
        `${secret}/original`,
      ].sort(),
    );
    expect((await waiting()).map((copy) => copy.name)).toEqual([webp, avif, pdf].sort());
  });

  test('are given to the retention job with whether a published asset names them, and forgotten by it alone', async () => {
    const [own, shared] = [nameOf('webp'), nameOf('webp')];
    const gone = await publishedImage([own, shared]);
    await publishedImage([shared]);
    await free(gone);
    const ids = (await waiting()).map((copy) => copy.id);
    expect(ids).toHaveLength(2);

    const ask = 'select name, used from erased_public_files()';
    const forget = 'select erased_public_files_done($1::uuid[]) as forgotten';
    const reminders: Context = { system: 'reminders' };
    expect(await rowsOn(worker, reminders, ask)).toEqual([]);
    expect(await rowsOn(worker, reminders, forget, [ids])).toEqual([{ forgotten: 0 }]);
    expect(await waiting()).toHaveLength(2);

    const given = await rowsOn<{ name: string; used: boolean }>(worker, RETENTION, ask);
    expect(new Map(given.map((copy) => [copy.name, copy.used]))).toEqual(
      new Map([
        [own, false],
        [shared, true],
      ]),
    );
    expect(await rowsOn(worker, RETENTION, forget, [ids.slice(0, 1)])).toEqual([{ forgotten: 1 }]);
    expect((await waiting()).map((copy) => copy.id)).toEqual(ids.slice(1));
  });

  test('are reached by no service but the worker, and by it through the two functions alone', async () => {
    const denied = { code: '42501' };
    for (const text of [
      'select * from erased_public_files()',
      `select erased_public_files_done('{}'::uuid[])`,
    ]) {
      expect(await asAppAnswer(staff(boss, 'seasons.delete_data'), text), text).toMatchObject(
        denied,
      );
      expect(await answerOn(web, RETENTION, text), text).toMatchObject(denied);
      expect(await answerOn(worker, RETENTION, text), text).not.toHaveProperty('code');
    }
    for (const text of ['select name from erased_public_file', 'delete from erased_public_file']) {
      expect(await asAppAnswer(staff(boss, 'seasons.delete_data'), text), text).toMatchObject(
        denied,
      );
      expect(await answerOn(worker, RETENTION, text), text).toMatchObject(denied);
    }
  });
});

describe('P4-02: lifecycle_group maps every entity lifecycle_rows names', () => {
  test('each entity of the rows falls in a group the page lists', async () => {
    const rows = await adminValue<string>(
      `select pg_get_functiondef('lifecycle_rows(uuid)'::regprocedure) as value`,
    );
    const entities = [...rows.matchAll(/select '([a-z_0-9]+)',/g)].map((match) => match[1] ?? '');
    expect(entities.length).toBeGreaterThan(40);
    const given = await adminRows<{ holding: string }>(
      'select distinct lifecycle_group(e) as holding from unnest($1::text[]) as e',
      [entities],
    );
    expect(given.length).toBeGreaterThan(5);
    expect(entities.length).toBe(
      await adminValue<number>(
        'select count(lifecycle_group(e))::integer as value from unnest($1::text[]) as e',
        [entities],
      ),
    );
    expect(
      given
        .map((row) => row.holding)
        .filter((group) => !(HOLDING_GROUPS as readonly string[]).includes(group)),
    ).toEqual([]);
  });
});

describe('P4-02: erasure_carry_out and retention_apply do nothing outside the retention context', () => {
  let marked: string;
  let other: string;
  let draftOwner: string;
  let draft: string;

  beforeAll(async () => {
    // A person with an erasure scheduled and a contact; the job's control below carries it out.
    marked = await addPerson('Marked', 'self', 'sub-marked-example');
    await addContact(marked, 'marked@example.org');
    await addRequest(marked, 'erasure');
    await addRequest(marked, 'correction');
    other = await addRequest(await addPerson('Other'), 'erasure');
    await bare('insert into erasure (person_id, decided_by) values ($1, $2)', [marked, boss]);
    // An unsent draft of a season whose registration closed long ago.
    draftOwner = await addPerson('Drafter');
    const season = await addSeason('example-nothing-outside', { closes: -400, ends: -300 });
    draft = await addApplication(season, draftOwner, 'draft');
  }, LONG_TIMEOUT);

  test('without the context the owner’s functions give no row and change none', async () => {
    const runs = () => adminValue<number>('select count(*)::integer as value from retention_run');
    const before = await runs();
    for (const context of [
      { system: 'reminders' } as Context,
      own(boss),
      staff(boss, 'seasons.delete_data'),
    ]) {
      expect(await rowsOn(worker, context, 'select * from erasure_carry_out()')).toEqual([]);
      expect(await rowsOn(worker, context, 'select * from retention_apply()')).toEqual([]);
    }
    expect(await runs()).toBe(before);
    expect(
      await adminValue<string>('select state as value from erasure where person_id = $1', [marked]),
    ).toBe('scheduled');
    expect(
      await adminValue<number>(
        'select count(*)::integer as value from person_contact where person_id = $1',
        [marked],
      ),
    ).toBe(1);
    expect(
      await adminValue<number>('select count(*)::integer as value from application where id = $1', [
        draft,
      ]),
    ).toBe(1);
  });

  test('under retention the same calls carry the erasure out and remove the draft; the kept entities stay', async () => {
    const carried = await rowsOn<{ person: string }>(
      worker,
      RETENTION,
      'select person::text as person from erasure_carry_out()',
    );
    expect(carried.map((row) => row.person)).toContain(marked);
    expect(
      await adminValue<string>('select state as value from erasure where person_id = $1', [marked]),
    ).toBe('done');
    expect(
      await adminValue<number>(
        'select count(*)::integer as value from person_contact where person_id = $1',
        [marked],
      ),
    ).toBe(0);
    // What an erasure keeps: the person's row as a pseudonym without the account, the request and the erasure.
    expect(
      await adminRows(
        `select given_name, family_name, account_sub,
                (select count(*)::integer from data_request where person_id = $1) as requests,
                (select count(*)::integer from erasure where person_id = $1) as erasures
           from person where id = $1`,
        [marked],
      ),
    ).toEqual([
      { given_name: 'Erased', family_name: 'person', account_sub: null, requests: 2, erasures: 1 },
    ]);
    // The erasure answers whatever its person had asked for, in the name of whoever decided it, and is recorded so; a
    // request of somebody else stays (0105_history.sql).
    expect(
      await adminRows(
        `select r.kind, r.state, r.closed_by::text as by, r.closed_at is not null as dated, r.words,
                (select count(*)::integer from audit_event e
                  where e.action = 'data_request.close' and e.entity_id = r.id::text) as recorded
           from data_request r where r.person_id = $1 order by r.kind`,
        [marked],
      ),
    ).toEqual([
      { kind: 'correction', state: 'done', by: boss, dated: true, words: null, recorded: 1 },
      { kind: 'erasure', state: 'done', by: boss, dated: true, words: null, recorded: 1 },
    ]);
    expect(
      await adminValue<string>('select state as value from data_request where id = $1', [other]),
    ).toBe('open');
    const runs = await retentionApply();
    expect(runs.map((run) => run.rule)).toContain('unsent_draft');
    expect(
      await adminValue<number>('select count(*)::integer as value from application where id = $1', [
        draft,
      ]),
    ).toBe(0);
  });
});

/** A season of invented dates, `closes` and `ends` in days from today, with a published form. */
async function addSeason(
  slug: string,
  days: { closes: number; ends: number; archived?: boolean },
): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const season = (
      await client.query<{ id: string }>(
        `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                             starts_on, ends_on)
         values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', 'preparation',
                 current_date + $2::integer - 20, current_date + $2::integer, current_date + $3::integer - 5,
                 current_date + $3::integer)
         returning id::text as id`,
        [slug, days.closes, days.ends],
      )
    ).rows[0];
    if (season === undefined) throw new Error('No season');
    await client.query(
      `insert into form_definition (season_id, kind, version, status, schema, created_by, published_at, published_by)
       values ($1, 'application', 1, 'published', '{"questions":[]}', $2, now(), $2)`,
      [season.id, boss],
    );
    if (days.archived === true) {
      // Archived as `h4-retention` does: past season_guard, in a context of someone who manages seasons.
      await withContext(admin, staff(boss, 'seasons.manage'), async (inner) => {
        await inner.query('alter table season disable trigger season_guard');
        await inner.query(`update season set state = 'archived', featured = false where id = $1`, [
          season.id,
        ]);
        await inner.query('alter table season enable always trigger season_guard');
      });
    }
    return season.id;
  });
}

type Status = 'draft' | 'submitted' | 'accepted' | 'declined' | 'withdrawn';

/** An application of a new person; a sensitive part (a note) with it unless it is a draft that has none. */
async function addApplication(
  season: string,
  person: string,
  status: Status,
  note = false,
): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const application = (
      await client.query<{ id: string }>(
        `insert into application (season_id, person_id, status, form_definition_id, core, submitted_at, idempotency_key,
                                  withdrawn_at)
         select $1, $2, $3, f.id, '{}',
                case when $3 = 'draft' then null else now() end,
                case when $3 = 'draft' then null else gen_random_uuid() end,
                case when $3 = 'withdrawn' then now() end
           from form_definition f where f.season_id = $1
         returning id::text as id`,
        [season, person, status],
      )
    ).rows[0];
    if (application === undefined) throw new Error('No application');
    if (note) {
      const key = (
        await client.query<{ id: string }>(
          `with made as (
             insert into c3_key (id, kind, master_key_id, wrapped)
             select gen_random_uuid(), 'note', 'example-master', decode(repeat('00', 60), 'hex')
              where not exists (select from c3_key where kind = 'note' and retired_at is null)
             returning id)
           select id::text as id from made
           union all
           select id::text from c3_key where kind = 'note' and retired_at is null`,
        )
      ).rows[0];
      if (key === undefined) throw new Error('No key');
      await client.query(
        `insert into application_note (id, application_id, author, key_id, sealed)
         values (gen_random_uuid(), $1, $2, $3, decode(repeat('00', 40), 'hex'))`,
        [application.id, boss, key.id],
      );
    }
    return application.id;
  });
}

describe('P4-02: retention_apply removes by the rules of A-25', () => {
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    // Drafts: the day after `closes + 90` the draft goes; on that day and before it, it stays.
    const gone = await addSeason('example-ra-draft-gone', { closes: -91, ends: 100 });
    const edge = await addSeason('example-ra-draft-edge', { closes: -90, ends: 100 });
    const open = await addSeason('example-ra-draft-open', { closes: -10, ends: 100 });
    ids['draftGone'] = await addApplication(gone, await addPerson('DraftA'), 'draft');
    ids['draftEdge'] = await addApplication(edge, await addPerson('DraftB'), 'draft');
    ids['draftOpen'] = await addApplication(open, await addPerson('DraftC'), 'draft');
    ids['submittedGone'] = await addApplication(gone, await addPerson('SentA'), 'submitted', true);
    // Sensitive parts of the applications not taken: after `ends + 90`.
    const ended = await addSeason('example-ra-ended', { closes: -300, ends: -91 });
    const endedEdge = await addSeason('example-ra-ended-edge', { closes: -300, ends: -90 });
    ids['declinedGone'] = await addApplication(
      ended,
      await addPerson('DeclinedA'),
      'declined',
      true,
    );
    ids['withdrawnGone'] = await addApplication(
      ended,
      await addPerson('WithdrawnA'),
      'withdrawn',
      true,
    );
    ids['acceptedEnded'] = await addApplication(
      ended,
      await addPerson('AcceptedA'),
      'accepted',
      true,
    );
    ids['declinedEdge'] = await addApplication(
      endedEdge,
      await addPerson('DeclinedB'),
      'declined',
      true,
    );
    // An archived season: every application loses its sensitive parts.
    const archived = await addSeason('example-ra-archived', {
      closes: -30,
      ends: -20,
      archived: true,
    });
    ids['acceptedArchived'] = await addApplication(
      archived,
      await addPerson('AcceptedB'),
      'accepted',
      true,
    );
    const live = await addSeason('example-ra-live', { closes: -30, ends: 40 });
    ids['acceptedLive'] = await addApplication(
      live,
      await addPerson('AcceptedC'),
      'accepted',
      true,
    );
    // Exports go at expires_at.
    const subject = await addPerson('Subject');
    ids['exportDue'] = await addExport(subject, boss, null, "now() - interval '1 hour'");
    ids['exportKept'] = await addExport(subject, boss, null, "now() + interval '1 hour'");
    await retentionApply();
  }, LONG_TIMEOUT);

  const applications = (key: string) =>
    adminValue<number>('select count(*)::integer as value from application where id = $1', [
      ids[key],
    ]);
  const notes = (key: string) =>
    adminValue<number>(
      'select count(*)::integer as value from application_note where application_id = $1',
      [ids[key]],
    );

  test('drafts go only when registration_closes_on + days is before today', async () => {
    expect(await applications('draftGone')).toBe(0);
    expect(await applications('draftEdge')).toBe(1);
    expect(await applications('draftOpen')).toBe(1);
    // A sent application of the same season keeps itself and its note.
    expect(await applications('submittedGone')).toBe(1);
    expect(await notes('submittedGone')).toBe(1);
  });

  test('sensitive parts go only for declined and withdrawn applications after ends_on + days', async () => {
    expect(await notes('declinedGone')).toBe(0);
    expect(await notes('withdrawnGone')).toBe(0);
    expect(await applications('declinedGone')).toBe(1);
    expect(await notes('acceptedEnded')).toBe(1);
    expect(await notes('declinedEdge')).toBe(1);
  });

  test('every application of an archived season loses its sensitive parts and keeps itself', async () => {
    expect(await notes('acceptedArchived')).toBe(0);
    expect(await applications('acceptedArchived')).toBe(1);
    expect(await notes('acceptedLive')).toBe(1);
  });

  test('exports go at expires_at', async () => {
    expect(
      await adminValue<number>('select count(*)::integer as value from data_export where id = $1', [
        ids['exportDue'],
      ]),
    ).toBe(0);
    expect(
      await adminValue<number>('select count(*)::integer as value from data_export where id = $1', [
        ids['exportKept'],
      ]),
    ).toBe(1);
  });
});
