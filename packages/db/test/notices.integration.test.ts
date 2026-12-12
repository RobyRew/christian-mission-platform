/**
 * What the two staff notices read and keep (docs/slices/P1-14.md, decisions 17 to 23, acceptance test 37 and
 * the contract of parts 2a and 2b, 11; migrations/0029_notices.sql), asked of the tables directly as the
 * worker's role: `digest` reads an application by its season, status and time of sending; `contact-alert`
 * reads a message by its addressee and its times; neither reads the other's table, anything else of a row or
 * any table of class C3; and `digest_run` takes a slot once.
 *
 * Every row is invented and written through the superuser.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { TABLE_CLASSES } from '../src/classes.ts';
import { withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const DENIED = '42501';
const CHECK = '23514';
const UNIQUE = '23505';

/** The columns each context may read (decisions 22 and 23; the contract's 11 adds the mark of spam). */
const APPLICATION_COLUMNS = ['season_id', 'status', 'submitted_at'];
const MESSAGE_COLUMNS = ['addressed_person', 'addressed_role', 'created_at', 'id', 'spam_at'];

const STAFF = randomUUID();
const APPLICANT = randomUUID();
const SEASON = randomUUID();
const FORM = randomUUID();
const MESSAGE = randomUUID();

let database: MigratedDatabase;

async function admin<T = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

beforeAll(async () => {
  database = await migratedDatabase();
  await admin(
    `insert into person (id, given_name, family_name, source)
     values ($1, 'Staff', 'Example', 'staff'), ($2, 'Applicant', 'Example', 'self')`,
    [STAFF, APPLICANT],
  );
  await admin(
    `insert into season (id, slug, name, time_zone)
     values ($1, 'lantern-camps', '{"en": "Lantern Camps"}', 'Europe/Bucharest')`,
    [SEASON],
  );
  await admin(
    `insert into form_definition
       (id, season_id, kind, version, status, schema, created_by, published_at, published_by)
     values ($1, $2, 'application', 1, 'published', '{"questions": []}', $3, now(), $3)`,
    [FORM, SEASON, STAFF],
  );
  await admin(
    `insert into application
       (season_id, person_id, form_definition_id, core, status, submitted_at, idempotency_key)
     values ($1, $2, $3, '{"city": "Example City"}', 'submitted', '2026-12-01T08:00Z', gen_random_uuid())`,
    [SEASON, APPLICANT, FORM],
  );
  await admin(
    `insert into contact_message
       (id, submission_id, kind, route, addressed_role, locale, name, email, body)
     values ($1, gen_random_uuid(), 'message', 'general', 'coordinator', 'en', 'Visitor Example',
             'visitor@example.org', 'An invented message to the team.')`,
    [MESSAGE],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** Runs one statement as the worker's role, inside the system context given or in none. */
async function asWorker<T = Record<string, unknown>>(
  system: string | undefined,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withClient(database.urls.worker, async (client) => {
    if (system === undefined) return (await client.query(text, values)).rows as T[];
    return withContext(
      client,
      { system },
      async (inside) => (await inside.query(text, values)).rows as T[],
    );
  });
}

/** The code a statement of the worker is refused with, or how many rows it gave. */
async function outcome(
  system: string | undefined,
  text: string,
  values: unknown[] = [],
): Promise<string | number> {
  return asWorker(system, text, values).then(
    (given) => given.length,
    (error: unknown) => (error as { code?: string }).code ?? 'no code',
  );
}

/** Every column of a table, as the catalogue lists them. */
async function columnsOf(table: string): Promise<string[]> {
  const found = await admin<{ name: string }>(
    `select column_name as name from information_schema.columns
      where table_schema = 'public' and table_name = $1 order by column_name`,
    [table],
  );
  return found.map((column) => column.name);
}

describe.each([
  {
    table: 'application',
    context: 'digest',
    others: ['contact-alert', 'reminders', 'retention', 'season-advance', undefined],
    allowed: APPLICATION_COLUMNS,
  },
  {
    table: 'contact_message',
    context: 'contact-alert',
    others: ['digest', 'reminders', 'retention', 'mail-delivery', undefined],
    allowed: MESSAGE_COLUMNS,
  },
])('what the worker reads of $table', ({ table, context, others, allowed }) => {
  test(`under ${context} it reads the named columns of every row`, async () => {
    expect(await outcome(context, `select ${allowed.join(', ')} from ${table}`)).toBe(1);
  });

  test(`under ${context} every other column is refused`, async () => {
    const columns = await columnsOf(table);
    expect(columns.filter((column) => allowed.includes(column)).sort()).toEqual(
      [...allowed].sort(),
    );
    const read: string[] = [];
    for (const column of columns) {
      const answer = await outcome(context, `select ${column} from ${table}`);
      if (answer !== DENIED) read.push(column);
    }
    expect(read.sort()).toEqual([...allowed].sort());
    expect(await outcome(context, `select * from ${table}`)).toBe(DENIED);
  });

  test('under any other context, or none, no row answers', async () => {
    for (const other of others) {
      expect([other, await outcome(other, `select ${allowed.join(', ')} from ${table}`)]).toEqual([
        other,
        0,
      ]);
    }
  });

  test(`under ${context} nothing of it is written`, async () => {
    const [first = ''] = allowed;
    for (const statement of [
      `update ${table} set ${first} = ${first}`,
      `update ${table} set version = version + 1`,
      `delete from ${table}`,
      `insert into ${table} default values`,
    ]) {
      expect([statement, await outcome(context, statement)]).toEqual([statement, DENIED]);
    }
  });
});

describe('the sensitive tables', () => {
  const sensitive = Object.entries(TABLE_CLASSES)
    .filter(([, tableClass]) => tableClass === 'C3')
    .map(([table]) => table);

  test('neither context reads a table of class C3, not even how many rows it has', async () => {
    // The classes name four today; a list that came back empty would make the loop say nothing.
    expect(sensitive.length).toBeGreaterThanOrEqual(4);
    for (const context of ['digest', 'contact-alert']) {
      for (const table of sensitive) {
        expect([context, table, await outcome(context, `select count(*) from ${table}`)]).toEqual([
          context,
          table,
          DENIED,
        ]);
      }
    }
  });

  test("neither context reads an application's other records, a proposal or a reply", async () => {
    for (const context of ['digest', 'contact-alert']) {
      for (const table of [
        'consent',
        'application_event',
        'dependent',
        'location_proposal',
        'contact_reply',
      ]) {
        expect([context, table, await outcome(context, `select count(*) from ${table}`)]).toEqual([
          context,
          table,
          DENIED,
        ]);
      }
    }
  });
});

describe('digest_run', () => {
  const SLOT = '2026-12-01T06:00:00.000Z';
  const START = '2026-11-30T06:00:00.000Z';
  const INSERT = 'insert into digest_run (slot, window_start, window_end) values ($1, $2, $3)';

  beforeEach(async () => {
    await admin('delete from digest_run');
  });

  test('the worker writes a slot with its window and reads it back', async () => {
    await asWorker('digest', INSERT, [SLOT, START, SLOT]);

    const [row, ...more] = await asWorker<{ slot: Date; window_start: Date; window_end: Date }>(
      'digest',
      'select slot, window_start, window_end from digest_run',
    );
    expect(more).toEqual([]);
    expect(row?.slot.toISOString()).toBe(SLOT);
    expect(row?.window_start.toISOString()).toBe(START);
    expect(row?.window_end.toISOString()).toBe(SLOT);
  });

  test('a slot is written once', async () => {
    expect(await outcome('digest', INSERT, [SLOT, START, SLOT])).toBe(0);
    expect(await outcome('digest', INSERT, [SLOT, START, SLOT])).toBe(UNIQUE);
  });

  test('a window that is empty or runs backwards is refused', async () => {
    expect(await outcome('digest', INSERT, [SLOT, SLOT, SLOT])).toBe(CHECK);
    expect(await outcome('digest', INSERT, [SLOT, SLOT, START])).toBe(CHECK);
  });

  test('the worker changes and removes no run, and does not say when one was written', async () => {
    await asWorker('digest', INSERT, [SLOT, START, SLOT]);
    for (const statement of [
      `update digest_run set window_end = window_end + interval '1 day'`,
      'delete from digest_run',
      `insert into digest_run (slot, window_start, window_end, created_at)
       values ('2026-12-02T06:00Z', '2026-12-01T06:00Z', '2026-12-02T06:00Z', now())`,
    ]) {
      expect([statement, await outcome('digest', statement)]).toEqual([statement, DENIED]);
    }
  });

  test('the site and the application read nothing of it', async () => {
    for (const role of ['web', 'app'] as const) {
      const code = await withClient(database.urls[role], (client) =>
        client.query('select slot from digest_run'),
      ).then(
        () => 'accepted',
        (error: unknown) => (error as { code?: string }).code,
      );
      expect([role, code]).toEqual([role, DENIED]);
    }
  });
});
