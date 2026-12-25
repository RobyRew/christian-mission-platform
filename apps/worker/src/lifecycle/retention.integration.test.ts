/**
 * The worker's erasure lane (docs/hardening.md, "Hardening review H1", P4-06.1): the people's erasures and
 * the seasons' deletions run in a transaction each, so a season's deletion that fails holds back no person's
 * erasure, and its failure is written with the job's id, the part and the database's code alone.
 *
 * Every row is invented and written through the superuser: a person whose erasure is decided, and a season
 * ended five years ago, exported, whose deletion is decided. What makes the season's deletion fail is a
 * trigger of the test on `season_erasure`, so that the handler meets a refusal whatever its reason; the test
 * then drops it, and the next run carries the deletion out.
 */
import { createLogger } from '@platform/core/log';
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../../packages/db/test/support/database.ts';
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

/** Runs the lane once as the worker's role; gives the lines it wrote and what it threw, if anything. */
async function runLane(
  jobId: string,
): Promise<{ lines: Record<string, unknown>[]; thrown: { code?: string } | undefined }> {
  const lines: Record<string, unknown>[] = [];
  const log = createLogger({
    service: 'worker',
    write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
  });
  const client = await worker.connect();
  let thrown: { code?: string } | undefined;
  try {
    await erasureHandler(undefined).handle(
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
