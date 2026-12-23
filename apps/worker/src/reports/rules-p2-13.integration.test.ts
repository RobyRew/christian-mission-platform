/**
 * Rules of P2-13 (docs/hardening.md, "The rules their builders named") for the three jobs of the reports: the
 * health email goes to daily readers every slot and to weekly readers on Mondays in UTC, the statistics email
 * only on Mondays, and the probe marks a certificate by trust and days left and removes the probes past 40
 * days, and a backup's past two years but for the last good one. Rows are invented and written through the superuser; the handlers run on the
 * worker's role under `digest`, as the loop runs them. The handshake of a certificate is a stand-in.
 */
import { EventEmitter } from 'node:events';

import { createLogger } from '@platform/core/log';
import { createPool, type PoolClient, withClient } from '@platform/db/client';
import { type Context, withContext } from '@platform/db/context';
import {
  enqueue,
  HEALTH_REPORT_JOB,
  type JobKind,
  STATISTICS_REPORT_JOB,
} from '@platform/db/queue';
import type { TemplateSettings } from '@platform/email/settings';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../../packages/db/test/support/database.ts';
import { healthHandler } from './health.ts';
import { CERTIFICATE_DAYS, probeCertificate, probeHandler } from './probe.ts';
import { weeklyHandler } from './weekly.ts';

const certificate = vi.hoisted(() => ({
  authorized: true,
  validTo: new Date(0),
}));

vi.mock('node:tls', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    connect: () => {
      const socket = Object.assign(new EventEmitter(), {
        authorized: certificate.authorized,
        getPeerCertificate: () => ({ valid_to: certificate.validTo.toUTCString() }),
        destroy: () => undefined,
      });
      queueMicrotask(() => socket.emit('secureConnect'));
      return socket;
    },
  };
});

const LONG_TIMEOUT = 60_000;
const DAY = 86_400_000;
const DIGEST: Context = { system: 'digest' };
const SETTINGS: TemplateSettings = {
  orgName: 'Example Mission',
  allowedOrigins: ['https://app.example.org'],
  appOrigin: 'https://app.example.org',
};
/** No origin to ask, so that the probe job reaches no network. */
const NO_ORIGINS: TemplateSettings = { ...SETTINGS, allowedOrigins: [] };
const LOG = createLogger({ service: 'worker', write: () => undefined });

/** A Monday and the day after it, each the slot of a daily job at its hour. */
const MONDAY = new Date('2027-03-01T00:00:00.000Z');
const TUESDAY = new Date('2027-03-02T00:00:00.000Z');

const person = (number: number): string =>
  `5eed1304-0001-4000-8000-${String(number).padStart(12, '0')}`;

let database: MigratedDatabase;
let worker: pg.Pool;

async function admin<T extends object = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  worker = createPool(database.urls.worker, 2);
  const readers: [number, string, string, Record<string, string>][] = [
    [1, 'daily', 'system_admin', {}],
    [2, 'weekly', 'system_admin', { health: 'weekly' }],
    [3, 'director', 'director', { statistics: 'weekly' }],
  ];
  for (const [number, name, role, prefs] of readers) {
    await admin(
      `insert into person (id, given_name, family_name, locale, source) values ($1, $2, 'Example', 'en', 'staff')`,
      [person(number), name],
    );
    await admin(
      `insert into person_contact (person_id, email, verified_at) values ($1, $2, now())`,
      [person(number), `${name}@example.org`],
    );
    await admin(
      `insert into role_assignment (person_id, role, scope_type, starts_at, active)
       values ($1, $2, 'org', now() - interval '30 days', true)`,
      [person(number), role],
    );
    for (const [report, cadence] of Object.entries(prefs)) {
      await admin(`insert into report_pref (person_id, report, cadence) values ($1, $2, $3)`, [
        person(number),
        report,
        cadence,
      ]);
    }
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  await admin('delete from email_outbox');
  await admin('delete from job');
});

/** Queues a job of `kind` for `slot` as its schedule does, and runs `work` in a transaction under `digest`. */
async function runSlot(
  job: JobKind<Record<string, never>>,
  slot: Date,
  handle: (
    job: { id: string; payload: Record<string, never>; attempt: number },
    client: PoolClient,
  ) => Promise<void>,
): Promise<void> {
  const queued = await withContext(worker, DIGEST, (client) =>
    enqueue(client, job, {}, { dedupeKey: `${job.kind}:${slot.toISOString()}` }),
  );
  const client = await worker.connect();
  try {
    await withContext(client, DIGEST, () =>
      handle({ id: queued.id, payload: {}, attempt: 1 }, client),
    );
  } finally {
    client.release();
  }
}

async function sentTo(kind: string): Promise<string[]> {
  const rows = await admin<{ recipient: string }>(
    `select recipient from email_outbox where kind = $1 order by recipient`,
    [kind],
  );
  return rows.map((row) => row.recipient);
}

describe('the health job', () => {
  const handler = healthHandler(SETTINGS);
  const run = (slot: Date): Promise<void> =>
    runSlot(HEALTH_REPORT_JOB, slot, (job, client) =>
      handler.handle(job, { client, context: DIGEST, log: LOG }),
    );

  test('sends to the weekly readers as well on a Monday', async () => {
    await run(MONDAY);
    expect(await sentTo('notice.health_report')).toEqual([
      'daily@example.org',
      'weekly@example.org',
    ]);
  });

  test('sends to the daily readers alone on any other day', async () => {
    await run(TUESDAY);
    expect(await sentTo('notice.health_report')).toEqual(['daily@example.org']);
  });
});

describe('the statistics job', () => {
  const handler = weeklyHandler(SETTINGS);
  const run = (slot: Date): Promise<void> =>
    runSlot(STATISTICS_REPORT_JOB, slot, (job, client) =>
      handler.handle(job, { client, context: DIGEST, log: LOG }),
    );

  test('sends on a Monday', async () => {
    await run(MONDAY);
    expect(await sentTo('notice.statistics_report')).toEqual(['director@example.org']);
  });

  test('sends nothing on any other day', async () => {
    for (const day of [1, 2, 3, 4, 5, 6]) {
      await run(new Date(TUESDAY.getTime() + (day - 1) * DAY));
    }
    expect(await sentTo('notice.statistics_report')).toEqual([]);
  });
});

describe('the probe', () => {
  const NOW = new Date('2027-03-01T12:00:00.000Z');
  const secure = (days: number, authorized: boolean): Promise<unknown> => {
    certificate.authorized = authorized;
    certificate.validTo = new Date(NOW.getTime() + days * DAY);
    return probeCertificate('https://app.example.org', NOW);
  };

  test('marks a certificate ok when trusted with at least 14 days left', async () => {
    expect(CERTIFICATE_DAYS).toBe(14);
    expect(await secure(14, true)).toMatchObject({ ok: true, value: 14 });
    expect(await secure(90, true)).toMatchObject({ ok: true, value: 90 });
  });

  test('marks a certificate not ok with 13 days left, or when it is not trusted', async () => {
    expect(await secure(13.5, true)).toMatchObject({ ok: false, value: 13 });
    expect(await secure(90, false)).toMatchObject({ ok: false, value: 90 });
  });

  test('looks at no certificate of an origin that is not https', async () => {
    expect(await probeCertificate('http://app.example.org', NOW)).toBeUndefined();
  });

  test('removes the probes past 40 days and the ends of copies past two years, but the last good copy', async () => {
    await admin('delete from system_probe');
    await admin(
      `insert into system_probe (kind, target, ok, value, observed_at) values
         ('uptime', 'old.example.org', true, 5, now() - interval '41 days'),
         ('certificate', 'old.example.org', true, 30, now() - interval '41 days'),
         ('uptime', 'new.example.org', true, 5, now() - interval '39 days'),
         ('backup', 'last-good', true, 1000, now() - interval '900 days'),
         ('backup', 'older-good', true, 1000, now() - interval '901 days'),
         ('backup', 'old-failed', false, null, now() - interval '800 days'),
         ('backup', 'new-failed', false, null, now() - interval '700 days')`,
    );
    const handler = probeHandler(NO_ORIGINS);
    const client = await worker.connect();
    try {
      await handler.handle(
        { id: '1', payload: {}, attempt: 1 },
        { client, context: DIGEST, log: LOG },
      );
    } finally {
      client.release();
    }
    const kept = await admin<{ kind: string; target: string }>(
      'select kind, target from system_probe order by kind, target',
    );
    expect(kept).toEqual([
      { kind: 'backup', target: 'last-good' },
      { kind: 'backup', target: 'new-failed' },
      { kind: 'uptime', target: 'new.example.org' },
    ]);
  });
});
