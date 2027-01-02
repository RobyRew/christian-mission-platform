/**
 * The worker's erasure lane (docs/hardening.md, "Hardening review H1", P4-06.1): the people's erasures and
 * the seasons' deletions run in a transaction each, so a season's deletion that fails holds back no person's
 * erasure, and its failure is written with the job's id, the part and the database's code alone.
 *
 * Every row is invented and written through the superuser: a person whose erasure is decided, and a season
 * ended five years ago, exported, whose deletion is decided. What makes the season's deletion fail is a
 * trigger of the test on `season_erasure`, so that the handler meets a refusal whatever its reason; the test
 * then drops it, and the next run carries the deletion out.
 *
 * The public copies of the photograph an erasure deletes (docs/hardening.md, "Hardening review H7") are files in a
 * directory of the test. A store that fails is a directory that is not there at that moment.
 */
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLogger } from '@platform/core/log';
import { createPool, withClient } from '@platform/db/client';
import { directoryStore } from '@platform/media/store';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../../packages/db/test/support/database.ts';
import { run as runWorker } from '../run.ts';
import { erasureHandler } from './retention.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let worker: pg.Pool;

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

/**
 * Runs the lane once as the worker's role, with no store but those given; gives the lines it wrote and what it
 * threw, if anything.
 */
async function runLane(
  jobId: string,
  stores: { privateDir?: string; publicDir?: string } = {},
): Promise<{ lines: Record<string, unknown>[]; thrown: { code?: string } | undefined }> {
  const lines: Record<string, unknown>[] = [];
  const log = createLogger({
    service: 'worker',
    write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
  });
  const client = await worker.connect();
  let thrown: { code?: string } | undefined;
  try {
    await erasureHandler(stores.privateDir, stores.publicDir).handle(
      { id: jobId, payload: {}, attempt: 1 },
      { client, context: { system: 'retention' }, log },
    );
  } catch (error) {
    thrown = error as { code?: string };
  } finally {
    client.release();
  }
  return { lines, thrown };
}

async function stateOf(table: 'erasure' | 'season_erasure', id: string): Promise<string> {
  return adminValue<string>(`select state as value from ${table} where id = $1`, [id]);
}

let personErasure: string;
let seasonErasure: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  worker = createPool(database.urls.worker, 2);

  const actor = await adminValue<string>(
    `insert into person (given_name, family_name, source) values ('Ilie', 'Example', 'staff')
     returning id::text as value`,
  );
  const erased = await adminValue<string>(
    `insert into person (given_name, family_name, source) values ('Mara', 'Example', 'imported')
     returning id::text as value`,
  );
  personErasure = await adminValue<string>(
    `insert into erasure (person_id, decided_by) values ($1, $2) returning id::text as value`,
    [erased, actor],
  );

  const season = await adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ('example-erasure-lane', jsonb_build_object('en', 'Example Season'), 'mission',
             'Europe/Bucharest', 'archived', current_date - 2000, current_date - 1900, current_date - 1850,
             current_date - 1840)
     returning id::text as value`,
  );
  await adminRows(
    `insert into season_export (season_id, made_by, expires_at, file, entries)
     values ($1, $2, now() + interval '7 days', decode(repeat('00', 22), 'hex'), 1)`,
    [season, actor],
  );
  seasonErasure = await adminValue<string>(
    `insert into season_erasure (season_id, decided_by) values ($1, $2) returning id::text as value`,
    [season, actor],
  );

  await adminRows(`
    create function test_season_erasure_refused() returns trigger language plpgsql as $$
    begin
      raise exception 'Refused by the test' using errcode = '23514', constraint = 'test_refusal';
    end
    $$`);
  await adminRows(`
    create trigger test_season_erasure_refused before update on season_erasure
      for each row execute function test_season_erasure_refused()`);
}, LONG_TIMEOUT);

afterAll(async () => {
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('the erasure lane runs people and seasons in a transaction each (P4-06.1)', () => {
  test('a season deletion that fails leaves the person erasure carried out, and is logged by id and code', async () => {
    const jobId = '5eed0640-0001-4000-8000-000000000001';
    const { lines, thrown } = await runLane(jobId);

    expect(await stateOf('erasure', personErasure)).toBe('done');
    expect(await stateOf('season_erasure', seasonErasure)).toBe('scheduled');

    const failed = lines.filter((line) => line['msg'] === 'erasure part failed');
    expect(failed).toHaveLength(1);
    expect(Object.keys(failed[0] ?? {}).sort()).toEqual(
      ['code', 'id', 'level', 'msg', 'part', 'service', 'time'].sort(),
    );
    expect(failed[0]).toMatchObject({
      level: 'warn',
      service: 'worker',
      msg: 'erasure part failed',
      id: jobId,
      part: 'seasons',
      code: '23514',
    });
    expect(lines.find((line) => line['msg'] === 'erasures carried out')).toMatchObject({
      erasures: 1,
      seasons: 0,
    });
    // The run is recorded as failed, as before; the next run is its retry.
    expect(thrown?.code).toBe('23514');
  });

  test('the next run carries the season deletion out once nothing refuses it', async () => {
    await adminRows('drop trigger test_season_erasure_refused on season_erasure');
    const { lines, thrown } = await runLane('5eed0640-0001-4000-8000-000000000002');

    expect(thrown).toBeUndefined();
    expect(await stateOf('season_erasure', seasonErasure)).toBe('done');
    expect(lines.find((line) => line['msg'] === 'erasures carried out')).toMatchObject({
      erasures: 0,
      seasons: 1,
    });
  });
});

describe('the erasure lane removes what was held of a form for the second step (P1-22, 3.1)', () => {
  /** A form held `minutes` ago, by its mark. */
  async function held(minutes: number): Promise<string> {
    return adminValue<string>(
      `insert into held_form (mark, holder_mark, sealed, created_at, expires_at)
       values (sha256(gen_random_uuid()::text::bytea), sha256('example'), decode(repeat('6c', 40), 'hex'),
               now() - make_interval(mins => $1), now() - make_interval(mins => $1) + interval '15 minutes')
       returning id::text as value`,
      [minutes],
    );
  }
  async function isThere(id: string): Promise<boolean> {
    return adminValue<boolean>('select exists (select 1 from held_form where id = $1) as value', [
      id,
    ]);
  }

  test('those past their 15 minutes go and are logged by their number, the others stay', async () => {
    const late = await held(16);
    const fresh = await held(1);
    const { lines, thrown } = await runLane('5eed0640-0001-4000-8000-000000000003');

    expect(thrown).toBeUndefined();
    expect([await isThere(late), await isThere(fresh)]).toEqual([false, true]);
    const removed = lines.filter((line) => line['msg'] === 'held forms removed');
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ level: 'info', service: 'worker', forms: 1 });
  });

  test('a run that finds none says nothing of them', async () => {
    const { lines } = await runLane('5eed0640-0001-4000-8000-000000000004');
    expect(lines.some((line) => line['msg'] === 'held forms removed')).toBe(false);
  });
});

describe('the erasure lane deletes the public copies of a published photograph (H7)', () => {
  const BYTES = new Uint8Array([1, 2, 3]);
  let root: string;
  let privateDir: string;
  let publicDir: string;
  let jobs = 0;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'erasure-lane-'));
    privateDir = join(root, 'private');
    publicDir = join(root, 'public');
    await mkdir(privateDir);
    await mkdir(publicDir);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await adminRows('delete from erased_public_file');
  });

  const run = (
    stores: { privateDir?: string; publicDir?: string } = { privateDir, publicDir },
  ): ReturnType<typeof runLane> => {
    jobs += 1;
    return runLane(`5eed0640-0002-4000-8000-${String(jobs).padStart(12, '0')}`, stores);
  };

  const nameOf = (format: 'avif' | 'webp'): string =>
    `${randomBytes(16).toString('hex')}.${format}`;

  const isPublic = async (name: string): Promise<boolean> =>
    (await directoryStore(publicDir).get(name)) !== null;

  const waiting = (): Promise<number> =>
    adminValue<number>('select count(*)::integer as value from erased_public_file');

  /** A published image of these copies, with its files in both stores. */
  async function addImage(names: readonly string[]): Promise<string> {
    const variants = names.map((name, index) => ({
      format: name.split('.')[1] ?? '',
      width: 320 + index,
      height: 200,
      bytes: BYTES.length,
      public_name: name,
    }));
    const asset = await adminValue<string>(
      `insert into media_asset (kind, content_type, hash, byte_size, width, height, state, variants, processed_at,
                                visibility, published_at)
       values ('image', 'image/webp', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), 3, 640, 400, 'ready',
               $1::jsonb, now(), 'public', now())
       returning id::text as value`,
      [JSON.stringify(variants)],
    );
    await directoryStore(privateDir).put(`${asset}/original`, BYTES, 'image/webp');
    for (const { format, width, public_name: name } of variants) {
      const type = `image/${format}`;
      await directoryStore(privateDir).put(`${asset}/${String(width)}.${format}`, BYTES, type);
      await directoryStore(publicDir).put(name, BYTES, type);
    }
    return asset;
  }

  /**
   * A published testimonial of a season that ended 30 months ago, with this photograph, and the act of staff that
   * deletes it: the erasure of its author, or the deletion of its season.
   */
  async function addErasure(of: 'person' | 'season', asset: string): Promise<string> {
    const person = (given: string): Promise<string> =>
      adminValue<string>(
        `insert into person (given_name, family_name, source) values ($1, 'Example', 'imported')
         returning id::text as value`,
        [given],
      );
    const author = await person('Dina');
    const actor = await person('Ilie');
    const season = await adminValue<string>(
      `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                           starts_on, ends_on)
       values ('example-' || gen_random_uuid(), jsonb_build_object('en', 'Example Season'), 'mission',
               'Europe/Bucharest', 'archived', current_date - 1100, current_date - 1000, current_date - 930,
               current_date - 920)
       returning id::text as value`,
    );
    await adminRows(
      `insert into testimonial (author_id, season_id, name, quote, original_locale, status, published_at,
                                photo_asset_id, consent_given_by, consent_means, consent_recorded_by,
                                consent_recorded_at)
       values ($1, $2, 'Example', '{"en": "Thank you"}', 'en', 'published', now(), $3, 'self', 'online', $1, now())`,
      [author, season, asset],
    );
    if (of === 'person') {
      return adminValue<string>(
        `insert into erasure (person_id, decided_by) values ($1, $2) returning id::text as value`,
        [author, actor],
      );
    }
    await adminRows(
      `insert into season_export (season_id, made_by, expires_at, file, entries)
       values ($1, $2, now() + interval '7 days', decode(repeat('00', 22), 'hex'), 1)`,
      [season, actor],
    );
    return adminValue<string>(
      `insert into season_erasure (season_id, decided_by) values ($1, $2) returning id::text as value`,
      [season, actor],
    );
  }

  const isErased = async (of: 'person' | 'season', erasure: string): Promise<boolean> =>
    (await stateOf(of === 'person' ? 'erasure' : 'season_erasure', erasure)) === 'done';

  test.each(['person', 'season'] as const)(
    'with the %s go the copies nothing else names, and one a published asset names too stays',
    async (of) => {
      const [own, other, shared] = [nameOf('webp'), nameOf('avif'), nameOf('webp')];
      const erased = await addImage([own, other, shared]);
      const kept = await addImage([shared]);
      const erasure = await addErasure(of, erased);

      const { lines, thrown } = await run();

      expect(thrown).toBeUndefined();
      expect(await isErased(of, erasure)).toBe(true);
      expect(await directoryStore(privateDir).get(`${erased}/original`)).toBeNull();
      expect([await isPublic(own), await isPublic(other), await isPublic(shared)]).toEqual([
        false,
        false,
        true,
      ]);
      expect(await directoryStore(privateDir).get(`${kept}/original`)).not.toBeNull();
      expect(await waiting()).toBe(0);
      expect(lines.find((line) => line['msg'] === 'erasures carried out')).toMatchObject({
        files: 4,
        filesKept: 0,
        publicFiles: 2,
        publicFilesKept: 0,
      });
    },
    LONG_TIMEOUT,
  );

  test.each(['person', 'season'] as const)(
    'with the store away when the %s goes, the run is recorded as failed and the next one deletes them',
    async (of) => {
      const names = [nameOf('webp'), nameOf('avif')];
      const erasure = await addErasure(of, await addImage(names));
      const away = `${publicDir}-away`;
      await rename(publicDir, away);

      const failed = await run();

      expect(await isErased(of, erasure)).toBe(true);
      expect(failed.thrown).toBeDefined();
      expect(failed.lines.find((line) => line['msg'] === 'erasure part failed')).toMatchObject({
        part: 'public files',
        code: null,
      });
      expect(failed.lines.find((line) => line['msg'] === 'erasures carried out')).toMatchObject({
        publicFiles: 0,
        publicFilesKept: 2,
      });
      // No line names a copy: its name is the address of the photograph.
      for (const name of names) expect(JSON.stringify(failed.lines)).not.toContain(name);
      expect(await waiting()).toBe(2);

      await rename(away, publicDir);
      expect(await isPublic(names[0] ?? '')).toBe(true);
      const again = await run();

      expect(again.thrown).toBeUndefined();
      for (const name of names) expect(await isPublic(name)).toBe(false);
      expect(await waiting()).toBe(0);
      expect(
        again.lines.find((line) => line['msg'] === 'erased public files removed'),
      ).toMatchObject({ files: 2, kept: 0 });
    },
    LONG_TIMEOUT,
  );

  test(
    'one the store does not delete holds back no other',
    async () => {
      const [stuck, other] = [nameOf('webp'), nameOf('avif')];
      await addErasure('season', await addImage([stuck, other]));
      // What stands at its name is a directory, which the store does not delete as a file.
      await rm(join(publicDir, stuck));
      await mkdir(join(publicDir, stuck));

      const failed = await run();

      expect(failed.thrown).toBeDefined();
      expect(await isPublic(other)).toBe(false);
      expect(await adminRows('select name from erased_public_file')).toEqual([{ name: stuck }]);

      await rm(join(publicDir, stuck), { recursive: true });
      await directoryStore(publicDir).put(stuck, BYTES, 'image/webp');
      expect((await run()).thrown).toBeUndefined();
      expect(await isPublic(stuck)).toBe(false);
    },
    LONG_TIMEOUT,
  );

  test(
    'without a public directory they wait, the line says how many, and a run that has it deletes them',
    async () => {
      const name = nameOf('webp');
      await addErasure('season', await addImage([name]));

      const without = await run({ privateDir });

      expect(without.thrown).toBeUndefined();
      expect(without.lines.find((line) => line['msg'] === 'erasures carried out')).toMatchObject({
        publicFiles: 0,
        publicFilesKept: 1,
      });
      expect(await isPublic(name)).toBe(true);

      await run();
      expect(await isPublic(name)).toBe(false);
      // A run that finds none says nothing of them.
      expect((await run()).lines).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'the worker, started with the database and the two directories alone, deletes them',
    async () => {
      const name = nameOf('webp');
      const erasure = await addErasure('season', await addImage([name]));
      const signals = new EventEmitter();
      const exit = runWorker({
        env: {
          DATABASE_WORKER_URL: database.urls.worker,
          FILES_PRIVATE_DIR: privateDir,
          FILES_PUBLIC_DIR: publicDir,
          QUEUE_POLL_SECONDS: '1',
        },
        write: () => undefined,
        signals,
      });
      try {
        await vi.waitFor(
          async () => {
            expect(await isErased('season', erasure)).toBe(true);
            expect(await waiting()).toBe(0);
          },
          { timeout: 20_000, interval: 100 },
        );
      } finally {
        signals.emit('SIGTERM');
        await exit;
      }
      expect(await isPublic(name)).toBe(false);
    },
    LONG_TIMEOUT,
  );
});
