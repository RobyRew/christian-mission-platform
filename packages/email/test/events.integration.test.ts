/**
 * Bounce and complaint handling against a database (docs/slices/P0-08.md, acceptance test 31):
 * `applyMailEvent` writes the suppression list and marks the sent row a provider names.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { withClient } from '@platform/db/client';

import { applyMailEvent } from '../src/events.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase | undefined;
let workerPool: pg.Pool | undefined;

function db(): MigratedDatabase {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

function worker(): pg.Pool {
  if (workerPool === undefined) throw new Error('The worker pool is missing.');
  return workerPool;
}

beforeAll(async () => {
  database = await migratedDatabase();
  workerPool = new pg.Pool({ connectionString: database.urls.worker, max: 4 });
}, LONG_TIMEOUT);

afterAll(async () => {
  await workerPool?.end();
  await database?.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin('delete from email_outbox');
  await admin('delete from email_suppression');
});

async function admin(text: string, values: unknown[] = []): Promise<pg.QueryResult> {
  return withClient(db().urls.admin, (client) => client.query(text, values));
}

let counter = 0;

// A sent row for `recipient` that the provider knows by `providerId`.
async function sentRow(recipient: string, providerId: string): Promise<string> {
  counter += 1;
  const id = `5eed0009-1000-4000-8000-${String(counter).padStart(12, '0')}`;
  await admin(
    `insert into email_outbox (id, priority, kind, state, recipient, locale, provider_id, sent_at)
     values ($1, 0, 'test', 'sent', $2, 'en', $3, '2026-12-01T09:00:00Z')`,
    [id, recipient, providerId],
  );
  return id;
}

async function stateOf(id: string): Promise<string> {
  const result = await admin('select state from email_outbox where id = $1', [id]);
  return (result.rows[0] as { state: string }).state;
}

interface Suppression {
  address: string;
  reason: string;
  source: string;
}

async function suppressions(): Promise<Suppression[]> {
  const result = await admin(
    'select address, reason, source from email_suppression order by address',
  );
  return result.rows as Suppression[];
}

describe('applyMailEvent', () => {
  test('a hard bounce with a provider id suppresses the address and marks the sent row bounced', async () => {
    const id = await sentRow('gone@example.org', '<a1@example.org>');
    await applyMailEvent(worker(), {
      kind: 'bounce',
      bounce: 'hard',
      address: 'gone@example.org',
      providerId: '<a1@example.org>',
      source: 'webhook',
    });
    expect(await suppressions()).toEqual([
      { address: 'gone@example.org', reason: 'hard_bounce', source: 'webhook' },
    ]);
    expect(await stateOf(id)).toBe('bounced');
  });

  test('a complaint suppresses the address with complaint and marks the sent row complained', async () => {
    const id = await sentRow('annoyed@example.org', '<a2@example.org>');
    await applyMailEvent(worker(), {
      kind: 'complaint',
      address: 'annoyed@example.org',
      providerId: '<a2@example.org>',
      source: 'webhook',
    });
    expect(await suppressions()).toEqual([
      { address: 'annoyed@example.org', reason: 'complaint', source: 'webhook' },
    ]);
    expect(await stateOf(id)).toBe('complained');
  });

  test('a hard bounce seen by the lane is kept with the source smtp', async () => {
    await applyMailEvent(worker(), {
      kind: 'bounce',
      bounce: 'hard',
      address: 'refused@example.org',
      source: 'smtp',
    });
    expect(await suppressions()).toEqual([
      { address: 'refused@example.org', reason: 'hard_bounce', source: 'smtp' },
    ]);
  });

  test('a soft bounce writes nothing', async () => {
    const id = await sentRow('full@example.org', '<a3@example.org>');
    await applyMailEvent(worker(), {
      kind: 'bounce',
      bounce: 'soft',
      address: 'full@example.org',
      providerId: '<a3@example.org>',
      source: 'webhook',
    });
    expect(await suppressions()).toEqual([]);
    expect(await stateOf(id)).toBe('sent');
  });

  test('an unknown provider id suppresses the address and changes no row', async () => {
    const id = await sentRow('other@example.org', '<a4@example.org>');
    await applyMailEvent(worker(), {
      kind: 'bounce',
      bounce: 'hard',
      address: 'stranger@example.org',
      providerId: '<unknown@example.org>',
      source: 'webhook',
    });
    expect(await suppressions()).toEqual([
      { address: 'stranger@example.org', reason: 'hard_bounce', source: 'webhook' },
    ]);
    expect(await stateOf(id)).toBe('sent');
  });

  test('a second event for a suppressed address leaves the first reason', async () => {
    await applyMailEvent(worker(), {
      kind: 'bounce',
      bounce: 'hard',
      address: 'twice@example.org',
      source: 'smtp',
    });
    await applyMailEvent(worker(), {
      kind: 'complaint',
      address: 'twice@example.org',
      source: 'webhook',
    });
    expect(await suppressions()).toEqual([
      { address: 'twice@example.org', reason: 'hard_bounce', source: 'smtp' },
    ]);
  });

  test('an event for a row that is not sent leaves that row as it is', async () => {
    counter += 1;
    const id = `5eed0009-2000-4000-8000-${String(counter).padStart(12, '0')}`;
    await admin(
      `insert into email_outbox (id, priority, kind, state, recipient, locale, subject, body_text, body_html)
       values ($1, 0, 'test', 'queued', 'waiting@example.org', 'en', 's', 't', 'h')`,
      [id],
    );
    await applyMailEvent(worker(), {
      kind: 'bounce',
      bounce: 'hard',
      address: 'waiting@example.org',
      providerId: '<nobody@example.org>',
      source: 'webhook',
    });
    expect(await stateOf(id)).toBe('queued');
  });
});
