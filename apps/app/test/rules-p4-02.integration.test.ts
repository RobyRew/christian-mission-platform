/**
 * Rules of P4-02 (docs/hardening.md, "The rules their builders named", "P4-02 — data lifecycle") that live
 * in the code of `app` and of the worker over a database: the refusals of `makeExport` and `decideErasure`,
 * `performErasure` and `savePeriods` of the lifecycle's actions, the route guard of `/admin/lifecycle`, the
 * download of a person's own export, and the files the worker's handlers free. The seed gives Ana, a System
 * Admin who holds the lifecycle's permissions for the organisation, and Nadia, a team leader who holds
 * neither. Every other row is invented and written as the superuser.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@platform/core/log';
import { ORGANISATION } from '@platform/core/access/scopes';
import { createPool, withClient } from '@platform/db/client';
import { loadActor } from '@platform/db/actor';
import { decideErasure } from '@platform/db/lifecycle/erasure';
import { isLifecycleError } from '@platform/db/lifecycle/errors';
import { makeExport } from '@platform/db/lifecycle/export';
import { directoryStore } from '@platform/media/store';
import type { Actor } from '@platform/core/access/authorize';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { erasureHandler } from '../../worker/src/lifecycle/retention.ts';
import { performErasure, savePeriods } from '../src/components/lifecycle/actions.ts';
import { GET as downloadOwnExport } from '../src/pages/account/data/[export].ts';
import { type Guard, routeOf } from '../src/routes.ts';
import { asStaff } from '../src/staff.ts';

const LONG_TIMEOUT = 180_000;
const SUMMER_CAMPS = '5eed0002-0000-4000-8000-000000000001';
const NADIA = '5eed0203-0001-4000-8000-000000000001';
const FILE = `decode(repeat('00', 22), 'hex')`;

let database: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;
let ana: Actor;
let nadia: Actor;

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

let counter = 0;

async function addPerson(
  source: 'self' | 'imported' | 'staff' = 'imported',
  account: string | null = null,
): Promise<string> {
  counter += 1;
  return adminValue<string>(
    `insert into person (given_name, family_name, source, account_sub)
     values ($1, 'Example', $2, $3) returning id::text as value`,
    [`Person${counter}`, source, account],
  );
}

async function addRequest(person: string, kind: 'export' | 'erasure'): Promise<string> {
  return adminValue<string>(
    `insert into data_request (person_id, kind) values ($1, $2) returning id::text as value`,
    [person, kind],
  );
}

/** The code a lifecycle refusal carries, 'none' when the work finished, 'other' for any other failure. */
async function refusalOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'none';
  } catch (error) {
    return isLifecycleError(error) ? error.code : 'other';
  }
}

function form(fields: Record<string, string>): URLSearchParams {
  return new URLSearchParams(fields);
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  worker = createPool(database.urls.worker, 2);
  const anaId = SEED_PEOPLE.find((person) => person.accountSub === 'user-ana')?.id;
  if (anaId === undefined) throw new Error('The seed holds no Ana');
  const loadedAna = await loadActor(app, anaId, { secondFactor: true });
  const loadedNadia = await loadActor(app, NADIA, { secondFactor: true });
  if (loadedAna === undefined || loadedNadia === undefined)
    throw new Error('An actor of the seed is missing');
  ana = loadedAna;
  nadia = loadedNadia;
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('P4-02: the route guard of the lifecycle', () => {
  test('/admin/lifecycle holds seasons.delete_data for the organisation, whatever the address names', () => {
    for (const method of ['GET', 'POST']) {
      const taken = (
        routeOf('/admin/lifecycle')?.methods as Record<string, Guard | undefined> | undefined
      )?.[method];
      if (taken?.kind !== 'permission')
        throw new Error(`/admin/lifecycle ${method} holds no permission guard.`);
      expect(taken.permission).toBe('seasons.delete_data');
      expect(taken.anywhere === true).toBe(false);
      const named: Record<string, string | undefined>[] = [
        {},
        { season: '5ca1e000-0000-4000-8000-00000000000a' },
        { person: 'x' },
      ];
      for (const params of named) {
        expect(taken.target(params)).toEqual(ORGANISATION);
      }
    }
  });
});

describe('P4-02: makeExport refuses mismatch, erased and too_large, and records an export and a change', () => {
  test('a request of another person or of another kind is a mismatch; the right one makes the export and its records', async () => {
    const subject = await addPerson();
    const other = await addPerson();
    const mine = await addRequest(subject, 'export');
    const theirs = await addRequest(other, 'export');
    const erase = await addRequest(subject, 'erasure');
    const options = { readFile: () => Promise.resolve(null), readme: () => 'An invented readme.' };
    const make = (request: string) =>
      asStaff(app, ana, 'exports.people', (client) =>
        makeExport(client, ana.person, { person: subject, request }, options),
      );
    expect(await refusalOf(make(theirs))).toBe('mismatch');
    expect(await refusalOf(make(erase))).toBe('mismatch');
    expect(
      await adminValue<number>(
        'select count(*)::integer as value from data_export where person_id = $1',
        [subject],
      ),
    ).toBe(0);

    const made = await make(mine);
    expect(made).toMatchObject({ person: subject, request: mine });
    expect(made.entries).toBeGreaterThan(0);
    expect(
      await adminValue<number>(
        `select count(*)::integer as value from data_access_event
          where kind = 'export' and subject = 'person' and filter ->> 'person_id' = $1`,
        [subject],
      ),
    ).toBe(1);
    expect(
      await adminValue<number>(
        `select count(*)::integer as value from audit_event
          where action = 'data_export.make' and entity = 'data_export' and entity_id = $1`,
        [made.id],
      ),
    ).toBe(1);
  });

  test('a person whose erasure is done is refused as erased', async () => {
    const gone = await addPerson();
    await adminRows(
      `insert into erasure (person_id, decided_by, state, done_at) values ($1, $2, 'done', now())`,
      [gone, ana.person],
    );
    const options = { readFile: () => Promise.resolve(null), readme: () => 'An invented readme.' };
    expect(
      await refusalOf(
        asStaff(app, ana, 'exports.people', (client) =>
          makeExport(client, ana.person, { person: gone }, options),
        ),
      ),
    ).toBe('erased');
  });

  test(
    'a file past the size a row holds is refused as too_large and nothing is stored',
    async () => {
      const subject = await addPerson();
      // Random text does not deflate below its entropy: 76 million base64 characters pack to about 57 MB.
      const heavy = randomBytes(57_000_000).toString('base64');
      const make = (readme: () => string) =>
        asStaff(app, ana, 'exports.people', (client) =>
          makeExport(
            client,
            ana.person,
            { person: subject },
            { readFile: () => Promise.resolve(null), readme },
          ),
        );
      expect(await refusalOf(make(() => heavy))).toBe('too_large');
      expect(
        await adminValue<number>(
          'select count(*)::integer as value from data_export where person_id = $1',
          [subject],
        ),
      ).toBe(0);
      expect(await refusalOf(make(() => 'An invented readme.'))).toBe('none');
    },
    LONG_TIMEOUT,
  );
});

describe('P4-02: decideErasure refuses exists, mismatch, not_found and own, and performErasure refuses unconfirmed', () => {
  test('the box must say yes; without it nothing is decided and no session is dropped', async () => {
    const person = await addPerson('imported', 'sub-unconfirmed-example');
    const revoked: string[] = [];
    const revoke = (account: string): Promise<void> => {
      revoked.push(account);
      return Promise.resolve();
    };
    expect(await refusalOf(performErasure(app, ana, { person, form: form({}), revoke }))).toBe(
      'unconfirmed',
    );
    expect(
      await refusalOf(performErasure(app, ana, { person, form: form({ confirm: 'no' }), revoke })),
    ).toBe('unconfirmed');
    expect(
      await adminValue<number>(
        'select count(*)::integer as value from erasure where person_id = $1',
        [person],
      ),
    ).toBe(0);
    expect(revoked).toEqual([]);

    const erased = await performErasure(app, ana, {
      person,
      form: form({ confirm: 'yes' }),
      revoke,
    });
    expect(erased).toMatchObject({ person, state: 'scheduled' });
    expect(revoked).toEqual(['sub-unconfirmed-example']);
    // A second decision for the same person is refused and drops nothing.
    expect(
      await refusalOf(performErasure(app, ana, { person, form: form({ confirm: 'yes' }), revoke })),
    ).toBe('exists');
    expect(revoked).toEqual(['sub-unconfirmed-example']);
  });

  test('decideErasure gives the account to revoke, and refuses the actor’s own id, a stranger and a request that is not this person’s to erase', async () => {
    const person = await addPerson('imported', 'sub-decided-example');
    const other = await addPerson();
    const decide = (input: { person: unknown; request?: unknown }) =>
      asStaff(app, ana, 'seasons.delete_data', (client) =>
        decideErasure(client, ana.person, input),
      );
    expect(await refusalOf(decide({ person: ana.person }))).toBe('own');
    expect(await refusalOf(decide({ person: '5ca1e000-0000-4000-8000-0000000000ff' }))).toBe(
      'not_found',
    );
    expect(
      await refusalOf(decide({ person, request: '5ca1e000-0000-4000-8000-0000000000fe' })),
    ).toBe('not_found');
    const exportRequest = await addRequest(person, 'export');
    const othersRequest = await addRequest(other, 'erasure');
    expect(await refusalOf(decide({ person, request: exportRequest }))).toBe('mismatch');
    expect(await refusalOf(decide({ person, request: othersRequest }))).toBe('mismatch');
    expect(
      await adminValue<number>(
        'select count(*)::integer as value from erasure where person_id = $1',
        [person],
      ),
    ).toBe(0);

    const mine = await addRequest(person, 'erasure');
    const decided = await decide({ person, request: mine });
    expect(decided.account).toBe('sub-decided-example');
    expect(decided.erasure).toMatchObject({ person, request: mine, state: 'scheduled' });
    expect(await refusalOf(decide({ person }))).toBe('exists');
    // Someone who does not hold the permission decides nothing.
    const third = await addPerson();
    expect(
      await refusalOf(
        asStaff(app, nadia, 'seasons.delete_data', (client) =>
          decideErasure(client, nadia.person, { person: third }),
        ),
      ),
    ).not.toBe('none');
    expect(
      await adminValue<number>(
        'select count(*)::integer as value from erasure where person_id = $1',
        [third],
      ),
    ).toBe(0);
  });
});

describe('P4-02: savePeriods sets only the changed periods, all in one transaction', () => {
  const held = () =>
    adminRows<{ rule: string; days: number }>(
      'select rule, days from retention_period order by rule',
    );

  test('one refusal changes none; a valid form sets the changed ones and skips the unchanged', async () => {
    const before = await held();
    expect(before).toEqual([
      { rule: 'export_file', days: 7 },
      { rule: 'sensitive_not_taken', days: 90 },
      { rule: 'unsent_draft', days: 90 },
    ]);
    // The first period is valid and the last is out of its bounds.
    expect(
      await refusalOf(
        savePeriods(app, ana, form({ 'days-unsent_draft': '30', 'days-export_file': '99' })),
      ),
    ).toBe('bounds');
    expect(await held()).toEqual(before);

    const changed = await savePeriods(
      app,
      ana,
      form({
        'days-unsent_draft': '30',
        'days-sensitive_not_taken': '90',
        'days-export_file': '3',
      }),
    );
    expect(changed.map((period) => [period.rule, period.days])).toEqual([
      ['unsent_draft', 30],
      ['export_file', 3],
    ]);
    expect(await held()).toEqual([
      { rule: 'export_file', days: 3 },
      { rule: 'sensitive_not_taken', days: 90 },
      { rule: 'unsent_draft', days: 30 },
    ]);
    await savePeriods(app, ana, form({ 'days-unsent_draft': '90', 'days-export_file': '7' }));
    expect(await held()).toEqual(before);
  });
});

describe('P4-02: /account/data/[export] gives 404 for another person’s export or an expired one', () => {
  async function download(person: string | undefined, id: string): Promise<Response> {
    const locals = {
      access: { person },
      services: () => ({ pool: app }),
      requestId: 'example-request',
    };
    return downloadOwnExport({ params: { export: id }, locals } as unknown as Parameters<
      typeof downloadOwnExport
    >[0]);
  }

  test('the person gets the export that answers their request; the same id asked by another, or once expired, is 404', async () => {
    const owner = await addPerson('self', 'sub-owner-example');
    const stranger = await addPerson('self', 'sub-stranger-example');
    const request = await addRequest(owner, 'export');
    const kept = await adminValue<string>(
      `insert into data_export (person_id, request_id, made_by, expires_at, file, entries)
       values ($1, $2, $3, now() + interval '1 day', ${FILE}, 1) returning id::text as value`,
      [owner, request, ana.person],
    );
    const expired = await adminValue<string>(
      `insert into data_export (person_id, request_id, made_by, expires_at, file, entries)
       values ($1, $2, $3, now() - interval '1 hour', ${FILE}, 1) returning id::text as value`,
      [owner, request, ana.person],
    );
    const ok = await download(owner, kept);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Content-Type')).toBe('application/zip');
    expect((await download(stranger, kept)).status).toBe(404);
    expect((await download(owner, expired)).status).toBe(404);
    expect((await download(undefined, kept)).status).toBe(404);
  });
});

describe('P4-02: the worker removes freed files only with a private store, and logs how many it kept', () => {
  /** A person with a scheduled erasure and a testimonial whose photo is freed with it; gives the asset. */
  async function addErasureWithPhoto(): Promise<string> {
    const person = await addPerson();
    const asset = await adminValue<string>(
      `insert into media_asset (kind, content_type, hash, byte_size, state)
       values ('pdf', 'application/pdf', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 10, 'ready')
       returning id::text as value`,
    );
    await adminRows(
      `insert into testimonial (author_id, season_id, name, quote, original_locale, status, photo_asset_id,
                                consent_given_by, consent_means, consent_recorded_by, consent_recorded_at)
       values ($1, $2, 'Example', '{"en": "Thank you"}', 'en', 'pending', $3, 'self', 'online', $1, now())`,
      [person, SUMMER_CAMPS, asset],
    );
    await adminRows('insert into erasure (person_id, decided_by) values ($1, $2)', [
      person,
      ana.person,
    ]);
    return asset;
  }

  async function runLane(
    directory: string | undefined,
  ): Promise<Record<string, unknown> | undefined> {
    const lines: Record<string, unknown>[] = [];
    const log = createLogger({
      service: 'worker',
      write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
    });
    const client = await worker.connect();
    try {
      await erasureHandler(directory).handle(
        { id: '5eed0640-0002-4000-8000-000000000001', payload: {}, attempt: 1 },
        { client, context: { system: 'retention' }, log },
      );
    } finally {
      client.release();
    }
    return lines.find((line) => line['msg'] === 'erasures carried out');
  }

  test(
    'without a private directory the file stays and the line counts it as kept',
    async () => {
      const asset = await addErasureWithPhoto();
      const line = await runLane(undefined);
      expect(line).toMatchObject({ files: 0, filesKept: 1 });
      expect(Number(line?.['erasures'])).toBeGreaterThanOrEqual(1);
      expect(
        await adminValue<number>(
          'select count(*)::integer as value from media_asset where id = $1',
          [asset],
        ),
      ).toBe(0);
    },
    LONG_TIMEOUT,
  );

  test(
    'with a private directory the file goes from the store and none is counted as kept',
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'rules-p4-02-store-'));
      try {
        const asset = await addErasureWithPhoto();
        const store = directoryStore(directory);
        await store.put(`${asset}/original`, new Uint8Array([1, 2, 3]), 'application/pdf');
        expect(await store.get(`${asset}/original`)).not.toBeNull();
        const line = await runLane(directory);
        expect(line).toMatchObject({ files: 1, filesKept: 0 });
        expect(await store.get(`${asset}/original`)).toBeNull();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    LONG_TIMEOUT,
  );
});
