/**
 * The job of every minute that tells people their team is ready (docs/slices/P1-24.md, section 5), run through the
 * worker's loop on the worker's role over the seed: a season whose teams are open, and one member of it who was
 * placed and not yet told. What the database decides is asked in packages/db/test/rules-p1-24.integration.test.ts.
 */
import { createLogger } from '@platform/core/log';
import { createPool, withClient } from '@platform/db/client';
import { withContext } from '@platform/db/context';
import { enqueue, TEAM_OPENINGS_JOB } from '@platform/db/queue';
import { seed } from '@platform/db/seed';
import type pg from 'pg';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../../packages/db/test/support/database.ts';
import { SCHEDULES } from '../queue/kinds.ts';
import { startQueue } from '../queue/loop.ts';
import { TEAM_OPENINGS_SCHEDULE, teamOpeningsHandler } from './team-openings.ts';

const LONG_TIMEOUT = 90_000;

let database: MigratedDatabase;
let worker: pg.Pool;
let written: string[] = [];

async function rows<T>(text: string): Promise<T[]> {
  return withClient(database.urls.admin, async (client) => (await client.query(text)).rows as T[]);
}

/** Queues the job once, as its schedule does, and runs the loop until nothing is due. */
async function run(key: string): Promise<string[]> {
  written = [];
  await withContext(worker, { system: 'team-opening' }, (client) =>
    enqueue(client, TEAM_OPENINGS_JOB, {}, { dedupeKey: key }),
  );
  const queue = startQueue({
    pool: worker,
    handlers: [
      teamOpeningsHandler({
        orgName: 'Example Mission',
        allowedOrigins: ['https://app.example.org'],
        appOrigin: 'https://app.example.org',
      }),
    ],
    schedules: [],
    pollSeconds: 1,
    log: createLogger({ service: 'worker', write: (line) => written.push(line) }),
  });
  await queue.idle();
  await queue.stop();
  return (await rows<{ state: string }>('select state from job')).map((job) => job.state);
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  worker = createPool(database.urls.worker, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

test('it runs every minute', () => {
  expect(TEAM_OPENINGS_SCHEDULE.everySeconds).toBe(60);
  expect(SCHEDULES).toContain(TEAM_OPENINGS_SCHEDULE);
});

test(
  'it writes to whoever was not told, once, and its log names nobody and no team',
  async () => {
    const [member] = await rows<{ given_name: string; team: string }>(
      `select p.given_name, t.name as team
         from team_member m join person p on p.id = m.person_id join team t on t.id = m.team_id
        where m.notified_at is null`,
    );
    if (member === undefined) throw new Error('The seed has no team member not yet told');
    expect(await run('first')).toEqual(['done']);
    const told = written.filter((line) => line.includes('teams told'));
    expect(told).toHaveLength(1);
    expect(JSON.parse(told[0] ?? '')).toMatchObject({ told: 1, emailed: 1 });
    const first = written;
    expect(await run('second')).toEqual(['done', 'done']);
    expect(written.filter((line) => line.includes('teams told'))).toEqual([]);
    for (const line of [...first, ...written]) {
      expect(line).not.toContain(member.given_name);
      expect(line).not.toContain(member.team);
    }
    const emails = await rows<{ kind: string }>(
      `select kind from email_outbox where kind like 'team.%'`,
    );
    expect(emails).toEqual([{ kind: 'team.ready' }]);
  },
  LONG_TIMEOUT,
);
