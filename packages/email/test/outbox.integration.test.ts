/**
 * The outbox against a database (docs/slices/P0-08.md, acceptance tests 16 to 19 and 32): who may queue a
 * message and as whom, what each role and each context may read and change, how a final state empties the
 * content, and the suppression list's rights. The lane is tested beside the worker.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';

import { EmailError } from '../src/errors.ts';
import { type QueuedMessage } from '../src/message.ts';
import { enqueue } from '../src/outbox.ts';
import { renderDefault } from '../src/templates/render.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';
const ANA = '5eed0008-0000-4000-8000-000000000001';

let database: MigratedDatabase | undefined;
let workerPool: pg.Pool | undefined;
let appPool: pg.Pool | undefined;

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function worker(): pg.Pool {
  if (workerPool === undefined) throw new Error('The worker pool is missing.');
  return workerPool;
}

function app(): pg.Pool {
  if (appPool === undefined) throw new Error('The application pool is missing.');
  return appPool;
}

beforeAll(async () => {
  database = await migratedDatabase();
  workerPool = new pg.Pool({ connectionString: database.urls.worker, max: 4 });
  appPool = new pg.Pool({ connectionString: database.urls.app, max: 4 });
  await admin(
    `insert into person (id, given_name, family_name, source) values ($1, 'Ana', 'Example', 'self')`,
    [ANA],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await workerPool?.end();
  await appPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin('delete from email_outbox');
  await admin('delete from email_suppression');
});

async function admin(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(db().urls.admin, (client) => client.query(text, values));
}

function actorContext(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string } | undefined)?.code;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

function message(overrides: Partial<QueuedMessage> = {}): QueuedMessage {
  return {
    priority: 'transactional',
    kind: 'test',
    recipient: 'reader@example.org',
    locale: 'en',
    subject: 'A subject',
    text: 'A text part.',
    html: '<p>A text part.</p>',
    ...overrides,
  };
}

interface OutboxRow {
  id: string;
  state: string;
  priority: number;
  recipient: string;
  subject: string | null;
  body_text: string | null;
  body_html: string | null;
  queued_by_person: string | null;
  queued_by_system: string | null;
  provider_id: string | null;
  sent_at: Date | null;
}

async function rowById(id: string): Promise<OutboxRow> {
  const result = await admin('select * from email_outbox where id = $1', [id]);
  const row = result.rows[0] as OutboxRow | undefined;
  if (row === undefined) throw new Error(`no outbox row ${id}`);
  return row;
}

let counter = 0;

// A row written through the superuser, which row security does not bind.
async function seed(
  fields: { state?: string; providerId?: string; recipient?: string } = {},
): Promise<string> {
  counter += 1;
  const id = `5eed0008-1000-4000-8000-${String(counter).padStart(12, '0')}`;
  const state = fields.state ?? 'queued';
  const final = state !== 'queued' && state !== 'sending';
  await admin(
    `insert into email_outbox
       (id, priority, kind, state, recipient, locale, subject, body_text, body_html, provider_id, sent_at, locked_until)
     values ($1, 0, 'test', $2, $3, 'en', $4, $5, $6, $7, $8, $9)`,
    [
      id,
      state,
      fields.recipient ?? 'reader@example.org',
      final ? null : 'A subject',
      final ? null : 'A text part.',
      final ? null : '<p>A text part.</p>',
      fields.providerId ?? null,
      state === 'sent' || state === 'complained' ? new Date('2026-12-01T09:00:00Z') : null,
      state === 'sending' ? new Date('2026-12-01T11:00:00Z') : null,
    ],
  );
  return id;
}

describe('enqueue and who queued the message', () => {
  test('as app_rw with an actor it writes a queued row that names the actor and no system', async () => {
    const id = await withContext(app(), actorContext(ANA), (client) => enqueue(client, message()));
    const row = await rowById(id);
    expect(row.state).toBe('queued');
    expect(row.queued_by_person).toBe(ANA);
    expect(row.queued_by_system).toBeNull();
    expect(row.priority).toBe(0);
    expect(row.recipient).toBe('reader@example.org');
    expect(row.subject).toBe('A subject');
    expect(row.body_text).toBe('A text part.');
    expect(row.body_html).toBe('<p>A text part.</p>');
  });

  test('as worker_rw under the digest context the row names digest and no person', async () => {
    const id = await withContext(worker(), { system: 'digest' }, (client) =>
      enqueue(client, message({ priority: 'digest' })),
    );
    const row = await rowById(id);
    expect(row.queued_by_system).toBe('digest');
    expect(row.queued_by_person).toBeNull();
    expect(row.priority).toBe(1);
  });

  test('the id it returns is the id of the row', async () => {
    const first = await withContext(app(), actorContext(ANA), (client) =>
      enqueue(client, message()),
    );
    const second = await withContext(app(), actorContext(ANA), (client) =>
      enqueue(client, message()),
    );
    expect(first).not.toBe(second);
    const count = await admin('select count(*)::int as n from email_outbox');
    expect((count.rows[0] as { n: number }).n).toBe(2);
  });

  test('outside any context the database refuses the row', async () => {
    const error = await rejection(enqueue(app(), message()));
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
    const count = await admin('select count(*)::int as n from email_outbox');
    expect((count.rows[0] as { n: number }).n).toBe(0);
  });

  test('as worker_rw outside any context the database refuses the row', async () => {
    const error = await rejection(enqueue(worker(), message()));
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test.each(['mail-delivery', 'mail-webhook'])(
    'under the %s context the database refuses the row',
    async (system) => {
      const error = await rejection(
        withContext(worker(), { system }, (client) => enqueue(client, message())),
      );
      expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
      const count = await admin('select count(*)::int as n from email_outbox');
      expect((count.rows[0] as { n: number }).n).toBe(0);
    },
  );
});

describe('a message to a C3 address (docs/slices/P1-14.md, the review ruling 6)', () => {
  test("enqueue refuses a guardian's message from renderDefault and writes no row", async () => {
    const guardian = renderDefault(
      'guardian.consent_request',
      'en',
      {
        guardianName: 'Guardian Example',
        applicantName: 'Applicant Example',
        season: 'Example Season',
        organisation: 'Example Mission',
      },
      {
        orgName: 'Example Mission',
        allowedOrigins: ['https://app.example.org'],
        appOrigin: 'https://app.example.org',
      },
    );
    const error = await rejection(
      withContext(app(), actorContext(ANA), (client) =>
        enqueue(client, { ...guardian, recipient: 'guardian@example.org' }),
      ),
    );
    expect(error).toBeInstanceOf(EmailError);
    expect(error).toMatchObject({ code: 'invalid', field: 'recipient' });
    const count = await admin('select count(*)::int as n from email_outbox');
    expect(count.rows).toEqual([{ n: 0 }]);
  });
});

describe('what each role and context may do with the outbox', () => {
  const INSERT_BY_COLUMN = (column: string): string =>
    `insert into email_outbox (id, priority, kind, recipient, locale, subject, body_text, body_html, ${column})
     values (gen_random_uuid(), 0, 'test', 'reader@example.org', 'en', 's', 't', 'h', $1)`;

  test('as app_rw an insert that names queued_by_person is refused', async () => {
    const error = await rejection(
      withContext(app(), actorContext(ANA), (client) =>
        client.query(INSERT_BY_COLUMN('queued_by_person'), [ANA]),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('as app_rw an insert that names queued_by_system is refused', async () => {
    const error = await rejection(
      withContext(app(), actorContext(ANA), (client) =>
        client.query(INSERT_BY_COLUMN('queued_by_system'), ['digest']),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('as worker_rw an insert that names queued_by_system is refused too', async () => {
    const error = await rejection(
      withContext(worker(), { system: 'digest' }, (client) =>
        client.query(INSERT_BY_COLUMN('queued_by_system'), ['digest']),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('as app_rw a select of the outbox is refused', async () => {
    await seed();
    const error = await rejection(
      withContext(app(), actorContext(ANA), (client) =>
        client.query('select id from email_outbox'),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('as app_rw an update of the outbox is refused', async () => {
    const id = await seed();
    const error = await rejection(
      withContext(app(), actorContext(ANA), (client) =>
        client.query(`update email_outbox set state = 'sent' where id = $1`, [id]),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
    expect((await rowById(id)).state).toBe('queued');
  });

  test('as worker_rw with no context a select returns no row', async () => {
    await seed();
    await seed({ state: 'sent', providerId: 'p-1@example.org' });
    const result = await worker().query('select id from email_outbox');
    expect(result.rows).toEqual([]);
  });

  test('as worker_rw under digest a select returns no row', async () => {
    await seed();
    await seed({ state: 'sent', providerId: 'p-1@example.org' });
    const result = await withContext(worker(), { system: 'digest' }, (client) =>
      client.query('select id from email_outbox'),
    );
    expect((result as pg.QueryResult).rows).toEqual([]);
  });

  test('as worker_rw under mail-delivery a select returns every row', async () => {
    const queued = await seed();
    const sent = await seed({ state: 'sent', providerId: 'p-1@example.org' });
    const result = await withContext(worker(), { system: 'mail-delivery' }, (client) =>
      client.query<{ id: string }>('select id from email_outbox'),
    );
    expect(result.rows.map((row) => row.id).sort()).toEqual([queued, sent].sort());
  });

  test('as worker_rw under mail-webhook a select returns only the rows with a provider id', async () => {
    await seed();
    const sent = await seed({ state: 'sent', providerId: 'p-1@example.org' });
    const result = await withContext(worker(), { system: 'mail-webhook' }, (client) =>
      client.query<{ id: string }>('select id from email_outbox'),
    );
    expect(result.rows.map((row) => row.id)).toEqual([sent]);
  });
});

describe('what bounce handling may change', () => {
  test('under mail-webhook an update of a queued row changes nothing', async () => {
    const id = await seed();
    const result = (await withContext(worker(), { system: 'mail-webhook' }, (client) =>
      client.query(`update email_outbox set state = 'bounced' where id = $1`, [id]),
    )) as pg.QueryResult;
    expect(result.rowCount).toBe(0);
    expect((await rowById(id)).state).toBe('queued');
  });

  test('under mail-webhook an update of a sent row to queued is refused', async () => {
    const id = await seed({ state: 'sent', providerId: 'p-2@example.org' });
    const error = await rejection(
      withContext(worker(), { system: 'mail-webhook' }, (client) =>
        client.query(`update email_outbox set state = 'queued', sent_at = null where id = $1`, [
          id,
        ]),
      ),
    );
    // Row security refuses it (ruling 3 of the review): the table's check on content would refuse the
    // same row too, with 23514, and is not what this test is about.
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
    expect((await rowById(id)).state).toBe('sent');
  });

  test('under mail-webhook a change to a sent row that leaves it sent is refused', async () => {
    const id = await seed({ state: 'sent', providerId: 'p-3@example.org' });
    const error = await rejection(
      withContext(worker(), { system: 'mail-webhook' }, (client) =>
        client.query(`update email_outbox set last_error = 'other' where id = $1`, [id]),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('under mail-webhook an update of a sent row to bounced is made', async () => {
    const id = await seed({ state: 'sent', providerId: 'p-4@example.org' });
    const result = (await withContext(worker(), { system: 'mail-webhook' }, (client) =>
      client.query(`update email_outbox set state = 'bounced' where id = $1`, [id]),
    )) as pg.QueryResult;
    expect(result.rowCount).toBe(1);
    expect((await rowById(id)).state).toBe('bounced');
  });
});

describe('content and the person behind a row', () => {
  test('an update by the lane that moves a row to sent leaves subject and bodies null', async () => {
    const id = await seed();
    expect((await rowById(id)).subject).toBe('A subject');
    await withContext(worker(), { system: 'mail-delivery' }, (client) =>
      client.query(
        `update email_outbox set state = 'sent', provider_id = $2, sent_at = $3 where id = $1`,
        [id, `${id}@example.org`, new Date('2026-12-01T10:00:00Z')],
      ),
    );
    const row = await rowById(id);
    expect(row.state).toBe('sent');
    expect(row.subject).toBeNull();
    expect(row.body_text).toBeNull();
    expect(row.body_html).toBeNull();
    expect(row.recipient).toBe('reader@example.org');
    expect(row.provider_id).toBe(`${id}@example.org`);
  });

  test('a row that stays queued keeps its content through an update of the lane', async () => {
    const id = await seed();
    await withContext(worker(), { system: 'mail-delivery' }, (client) =>
      client.query(`update email_outbox set attempts = 1, last_error = 'timeout' where id = $1`, [
        id,
      ]),
    );
    const row = await rowById(id);
    expect(row.state).toBe('queued');
    expect(row.subject).toBe('A subject');
  });

  test('the lane has no right to write the content columns', async () => {
    const id = await seed();
    const error = await rejection(
      withContext(worker(), { system: 'mail-delivery' }, (client) =>
        client.query(`update email_outbox set subject = 'other' where id = $1`, [id]),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('a person deleted through the superuser leaves the rows they queued with neither queued_by column', async () => {
    const mara = '5eed0008-0000-4000-8000-000000000002';
    await admin(
      `insert into person (id, given_name, family_name, source) values ($1, 'Mara', 'Example', 'self')`,
      [mara],
    );
    const id = await withContext(app(), actorContext(mara), (client) => enqueue(client, message()));
    expect((await rowById(id)).queued_by_person).toBe(mara);
    await admin('delete from person where id = $1', [mara]);
    const row = await rowById(id);
    expect(row.queued_by_person).toBeNull();
    expect(row.queued_by_system).toBeNull();
  });
});

describe('email_suppression', () => {
  const INSERT = `insert into email_suppression (address, reason, source) values ('gone@example.org', 'hard_bounce', 'webhook')`;

  test('as worker_rw an insert with no context is refused', async () => {
    const error = await rejection(worker().query(INSERT));
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test.each(['digest', 'mail-delivery'])(
    'as worker_rw an insert under %s is refused',
    async (system) => {
      const error = await rejection(
        withContext(worker(), { system }, (client) => client.query(INSERT)),
      );
      expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
      const count = await admin('select count(*)::int as n from email_suppression');
      expect((count.rows[0] as { n: number }).n).toBe(0);
    },
  );

  test('as worker_rw an insert under mail-webhook is made', async () => {
    await withContext(worker(), { system: 'mail-webhook' }, (client) => client.query(INSERT));
    const rows = await admin('select address, reason, source from email_suppression');
    expect(rows.rows).toEqual([
      { address: 'gone@example.org', reason: 'hard_bounce', source: 'webhook' },
    ]);
  });

  test('as worker_rw a select under mail-delivery returns the rows and under digest none', async () => {
    await admin(
      `insert into email_suppression (address, reason, source) values ('gone@example.org', 'complaint', 'smtp')`,
    );
    const lane = (await withContext(worker(), { system: 'mail-delivery' }, (client) =>
      client.query('select address from email_suppression'),
    )) as pg.QueryResult;
    expect(lane.rows).toEqual([{ address: 'gone@example.org' }]);
    const digest = (await withContext(worker(), { system: 'digest' }, (client) =>
      client.query('select address from email_suppression'),
    )) as pg.QueryResult;
    expect(digest.rows).toEqual([]);
  });

  test('as app_rw a select is refused', async () => {
    const error = await rejection(
      withContext(app(), actorContext(ANA), (client) =>
        client.query('select address from email_suppression'),
      ),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test('as app_rw an insert is refused', async () => {
    const error = await rejection(
      withContext(app(), actorContext(ANA), (client) => client.query(INSERT)),
    );
    expect(codeOf(error)).toBe(INSUFFICIENT_PRIVILEGE);
  });
});
