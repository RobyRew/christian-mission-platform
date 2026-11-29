/**
 * A person's choice of notices and their address against a database (docs/slices/P1-14.md, acceptance
 * tests 20 and 21): `notification_pref` read and changed through `notificationsOf` and `setNotification`
 * under the person's own context, read by `worker_rw` under the two notice contexts only; `person_contact`
 * read by its person and by the two notice contexts, unique among verified addresses. The database is this
 * file's own; people and addresses are written through the superuser.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';

import { notificationsOf, setNotification } from '../src/notifications.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 60_000;
const UNIQUE_VIOLATION = '23505';

const FIRST = '5eed0014-0000-4000-8000-000000000201';
const SECOND = '5eed0014-0000-4000-8000-000000000202';
const THIRD = '5eed0014-0000-4000-8000-000000000203';

let database: MigratedDatabase | undefined;
let appPool: pg.Pool | undefined;
let workerPool: pg.Pool | undefined;

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function app(): pg.Pool {
  if (appPool === undefined) throw new Error('The application pool is missing.');
  return appPool;
}

function worker(): pg.Pool {
  if (workerPool === undefined) throw new Error('The worker pool is missing.');
  return workerPool;
}

async function admin(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(db().urls.admin, (client) => client.query(text, values));
}

beforeAll(async () => {
  database = await migratedDatabase();
  appPool = new pg.Pool({ connectionString: database.urls.app, max: 4 });
  workerPool = new pg.Pool({ connectionString: database.urls.worker, max: 4 });
  await admin(
    `insert into person (id, given_name, family_name, source) values
       ($1, 'First', 'Example', 'staff'),
       ($2, 'Second', 'Example', 'staff'),
       ($3, 'Third', 'Example', 'staff')`,
    [FIRST, SECOND, THIRD],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await appPool?.end();
  await workerPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin('delete from notification_pref');
  await admin('delete from person_contact');
});

function ownContext(person: string): Context {
  return { actor: { person, permissions: [], regions: [], seasons: [], teams: [] } };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

/** Waits for a promise that may be refused: what counts is what the table holds afterwards. */
async function settle(promise: Promise<unknown>): Promise<void> {
  await promise.catch(() => undefined);
}

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string } | undefined)?.code;
}

interface PrefRow {
  person_id: string;
  kind: string;
  enabled: boolean;
}

async function storedPrefs(): Promise<PrefRow[]> {
  const result = await admin(
    'select person_id, kind, enabled from notification_pref order by person_id, kind',
  );
  return result.rows as PrefRow[];
}

describe('notification_pref (acceptance 20)', () => {
  test('absent rows read as on', async () => {
    expect(await storedPrefs()).toEqual([]);
    const prefs = await withContext(app(), ownContext(FIRST), (client) =>
      notificationsOf(client, FIRST),
    );
    expect(prefs).toEqual({ application_digest: true, contact_alert: true });
  });

  test('a person switches a notice off and on again through setNotification', async () => {
    await withContext(app(), ownContext(FIRST), (client) =>
      setNotification(client, FIRST, 'contact_alert', false),
    );
    expect(await storedPrefs()).toEqual([
      { person_id: FIRST, kind: 'contact_alert', enabled: false },
    ]);
    const off = await withContext(app(), ownContext(FIRST), (client) =>
      notificationsOf(client, FIRST),
    );
    expect(off).toEqual({ application_digest: true, contact_alert: false });

    await withContext(app(), ownContext(FIRST), (client) =>
      setNotification(client, FIRST, 'contact_alert', true),
    );
    await withContext(app(), ownContext(FIRST), (client) =>
      setNotification(client, FIRST, 'application_digest', false),
    );
    const changed = await withContext(app(), ownContext(FIRST), (client) =>
      notificationsOf(client, FIRST),
    );
    expect(changed).toEqual({ application_digest: false, contact_alert: true });
    expect(await storedPrefs()).toEqual([
      { person_id: FIRST, kind: 'application_digest', enabled: false },
      { person_id: FIRST, kind: 'contact_alert', enabled: true },
    ]);
  });

  test('a person reads their own row and no one else’s', async () => {
    await admin(
      `insert into notification_pref (person_id, kind, enabled) values
         ($1, 'contact_alert', false), ($2, 'application_digest', false)`,
      [FIRST, SECOND],
    );
    const visible = await withContext(app(), ownContext(FIRST), (client) =>
      client.query<{ person_id: string }>('select person_id from notification_pref'),
    );
    expect(visible.rows).toEqual([{ person_id: FIRST }]);
    // The second person's switch is off; read under the first person's context it cannot show as off.
    const others = await withContext(app(), ownContext(FIRST), (client) =>
      notificationsOf(client, SECOND),
    ).then(
      (prefs) => prefs.application_digest,
      () => 'refused',
    );
    expect(others).not.toBe(false);
  });

  test('a person cannot change another person’s rows', async () => {
    await admin(
      `insert into notification_pref (person_id, kind, enabled) values ($1, 'contact_alert', true)`,
      [SECOND],
    );
    await settle(
      withContext(app(), ownContext(FIRST), (client) =>
        setNotification(client, SECOND, 'contact_alert', false),
      ),
    );
    await settle(
      withContext(app(), ownContext(FIRST), (client) =>
        setNotification(client, SECOND, 'application_digest', false),
      ),
    );
    expect(await storedPrefs()).toEqual([
      { person_id: SECOND, kind: 'contact_alert', enabled: true },
    ]);
  });

  test('outside any context setNotification writes nothing', async () => {
    await settle(setNotification(app(), FIRST, 'contact_alert', false));
    expect(await storedPrefs()).toEqual([]);
  });

  test.each(['digest', 'contact-alert'])('worker_rw reads every row under %s', async (system) => {
    await admin(
      `insert into notification_pref (person_id, kind, enabled) values
         ($1, 'contact_alert', false), ($2, 'application_digest', false), ($3, 'contact_alert', true)`,
      [FIRST, SECOND, THIRD],
    );
    const result = await withContext(worker(), { system }, (client) =>
      client.query<{ person_id: string }>('select person_id from notification_pref'),
    );
    expect(result.rows.map((row) => row.person_id).sort()).toEqual([FIRST, SECOND, THIRD].sort());
  });

  test.each(['reminders', 'mail-delivery', 'retention'])(
    'worker_rw reads no row under %s',
    async (system) => {
      await admin(
        `insert into notification_pref (person_id, kind, enabled) values ($1, 'contact_alert', false)`,
        [FIRST],
      );
      const result = await withContext(worker(), { system }, (client) =>
        client.query('select person_id from notification_pref'),
      );
      expect(result.rows).toEqual([]);
    },
  );

  test('worker_rw reads no row with no context', async () => {
    await admin(
      `insert into notification_pref (person_id, kind, enabled) values ($1, 'contact_alert', false)`,
      [FIRST],
    );
    const result = await worker().query('select person_id from notification_pref');
    expect(result.rows).toEqual([]);
  });

  test('worker_rw cannot write a row under digest', async () => {
    const error = await rejection(
      withContext(worker(), { system: 'digest' }, (client) =>
        client.query(
          `insert into notification_pref (person_id, kind, enabled) values ($1, 'contact_alert', false)`,
          [FIRST],
        ),
      ),
    );
    expect(codeOf(error)).toBe('42501');
    expect(await storedPrefs()).toEqual([]);
  });
});

describe('person_contact (acceptance 21)', () => {
  const VERIFIED_AT = new Date('2026-11-01T09:00:00Z');

  async function writeContacts(): Promise<void> {
    await admin(
      `insert into person_contact (person_id, email, verified_at) values
         ($1, 'first@example.org', $3), ($2, 'second@example.org', $3)`,
      [FIRST, SECOND, VERIFIED_AT],
    );
  }

  test('a person reads their own row and no other', async () => {
    await writeContacts();
    const result = await withContext(app(), ownContext(FIRST), (client) =>
      client.query<{ person_id: string; email: string }>(
        'select person_id, email from person_contact',
      ),
    );
    expect(result.rows).toEqual([{ person_id: FIRST, email: 'first@example.org' }]);
  });

  test('a person with no row reads none', async () => {
    await writeContacts();
    const result = await withContext(app(), ownContext(THIRD), (client) =>
      client.query('select person_id from person_contact'),
    );
    expect(result.rows).toEqual([]);
  });

  test.each(['digest', 'contact-alert'])('worker_rw reads every row under %s', async (system) => {
    await writeContacts();
    const result = await withContext(worker(), { system }, (client) =>
      client.query<{ person_id: string }>('select person_id from person_contact'),
    );
    expect(result.rows.map((row) => row.person_id).sort()).toEqual([FIRST, SECOND].sort());
  });

  test.each(['reminders', 'mail-delivery', 'guardian-consent'])(
    'worker_rw reads no row under %s',
    async (system) => {
      await writeContacts();
      const result = await withContext(worker(), { system }, (client) =>
        client.query('select person_id from person_contact'),
      );
      expect(result.rows).toEqual([]);
    },
  );

  test('worker_rw reads no row with no context', async () => {
    await writeContacts();
    const result = await worker().query('select person_id from person_contact');
    expect(result.rows).toEqual([]);
  });

  test('app_rw cannot write a row, even its own', async () => {
    const error = await rejection(
      withContext(app(), ownContext(FIRST), (client) =>
        client.query(
          `insert into person_contact (person_id, email) values ($1, 'first@example.org')`,
          [FIRST],
        ),
      ),
    );
    expect(codeOf(error)).toBe('42501');
  });

  test('two verified rows with one address are refused', async () => {
    await admin(
      `insert into person_contact (person_id, email, verified_at) values ($1, 'shared@example.org', $2)`,
      [FIRST, VERIFIED_AT],
    );
    const error = await rejection(
      admin(
        `insert into person_contact (person_id, email, verified_at) values ($1, 'shared@example.org', $2)`,
        [SECOND, VERIFIED_AT],
      ),
    );
    expect(codeOf(error)).toBe(UNIQUE_VIOLATION);
  });

  test('two unverified rows with one address are taken, and one verified beside them', async () => {
    await admin(
      `insert into person_contact (person_id, email, verified_at) values
         ($1, 'typed@example.org', null), ($2, 'typed@example.org', null)`,
      [FIRST, SECOND],
    );
    await admin(
      `insert into person_contact (person_id, email, verified_at) values ($1, 'typed@example.org', $2)`,
      [THIRD, VERIFIED_AT],
    );
    const result = await admin(
      `select count(*)::int as n from person_contact where email = 'typed@example.org'`,
    );
    expect((result.rows[0] as { n: number }).n).toBe(3);
  });
});
