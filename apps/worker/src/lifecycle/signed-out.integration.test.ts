/**
 * The daily job and the moments accounts were signed out on every device (docs/hardening.md, "Hardening review H7";
 * 0111_signed_out_everywhere.sql): the worker removes those past their 30 days and says how many. Every mark is
 * invented.
 */
import { createLogger } from '@platform/core/log';
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../../packages/db/test/support/database.ts';
import { retentionHandler } from './retention.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let worker: pg.Pool;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  worker = createPool(database.urls.worker, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

/** Runs the daily job once as the worker's role and gives the lines it wrote. */
async function runDaily(): Promise<Record<string, unknown>[]> {
  const lines: Record<string, unknown>[] = [];
  const log = createLogger({
    service: 'worker',
    write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
  });
  const client = await worker.connect();
  try {
    await retentionHandler(undefined).handle(
      { id: '5eed0711-0001-4000-8000-000000000001', payload: {}, attempt: 1 },
      { client, context: { system: 'retention' }, log },
    );
  } finally {
    client.release();
  }
  return lines;
}

test(
  'the moments past their time go and are counted, the others stay, and a run that finds none says nothing of them',
  async () => {
    await withClient(database.urls.admin, (client) =>
      client.query(
        `insert into signed_out_everywhere (account, at, kept_until)
         values (sha256('late'), now() - interval '31 days', now() - interval '1 day'),
                (sha256('fresh'), now() - interval '29 days', now() + interval '1 day')`,
      ),
    );

    const removed = (await runDaily()).filter((line) => line['msg'] === 'sign-outs removed');
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ level: 'info', service: 'worker', moments: 1 });
    const left = await withClient(database.urls.admin, (client) =>
      client.query(`select account = sha256('fresh') as fresh from signed_out_everywhere`),
    );
    expect(left.rows).toEqual([{ fresh: true }]);

    const again = await runDaily();
    expect(again.map((line) => line['msg'])).toEqual(['retention applied']);
  },
  LONG_TIMEOUT,
);
