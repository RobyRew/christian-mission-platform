/**
 * P4-09, the pack of a season's receipt photographs as the season package asks and makes it
 * (packages/season/src/finance/packs.ts): `askPack` and its refusals, the job queued in the same transaction,
 * `beginPack`, `writePackZip` against a store that records when each file is read, and `packToDownload`.
 * Rows are written as the superuser; each call runs as the role that would make it. Names are invented.
 */
import { inflateRawSync } from 'node:zlib';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import type { BlobStore } from '../../media/src/store.ts';
import { FinanceError } from '../src/finance/errors.ts';
import {
  askPack,
  beginPack,
  type PackManifest,
  packKey,
  packToDownload,
  writePackZip,
} from '../src/finance/packs.ts';

const LONG_TIMEOUT = 120_000;

let database: MigratedDatabase;
let app: pg.Pool;
let worker: pg.Pool;

async function adminValue<T>(text: string, values: unknown[] = []): Promise<T> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ value: T }>(text, values);
    const [row] = rows;
    if (row === undefined) throw new Error('The statement the test relies on returned no row');
    return row.value;
  });
}

async function addPerson(givenName: string): Promise<string> {
  return adminValue<string>(
    `insert into person (given_name, family_name, source, locale)
     values ($1, 'Example', 'staff', 'en') returning id::text as value`,
    [givenName],
  );
}

async function addSeason(slug: string): Promise<string> {
  return adminValue<string>(
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, jsonb_build_object('en', 'Example Season'), 'mission', 'Europe/Bucharest', 'preparation',
             current_date - 10, current_date + 10, current_date + 60, current_date + 70)
     returning id::text as value`,
    [slug],
  );
}

/** A Treasurer of `season`, and the context of their request or job made for `exports.money`. */
async function treasurer(
  givenName: string,
  season: string,
): Promise<{ person: string; context: Context }> {
  const person = await addPerson(givenName);
  const granter = await addPerson(`${givenName}Granter`);
  await adminValue<string>(
    `insert into role_assignment (person_id, role, scope_type, season_id, granted_by)
     values ($1, 'treasurer', 'season', $2, $3) returning id::text as value`,
    [person, season, granter],
  );
  return { person, context: contextOf(person, [season]) };
}

function contextOf(person: string, seasons: string[], purpose = 'exports.money'): Context {
  return { actor: { person, purpose, permissions: [], regions: [], seasons, teams: [] } };
}

function manifestOf(names: string[], keys: (string | null)[]): PackManifest {
  return {
    entries: names.map((name, index) => ({ name, key: keys[index] ?? null })),
    index: {
      name: 'Receipts',
      columns: [{ header: 'file' }, { header: 'inZip' }],
      rows: names.map((name) => [{ type: 'text', value: name }, null]),
    },
    inZip: 1,
    yes: 'Yes',
    missing: 'Missing',
    separator: ';',
  };
}

const NAME = 'money-example.zip';

function ask(context: Context, season: string, manifest: PackManifest, name = NAME) {
  return withContext(app, context, (client) =>
    askPack(client, { season, filter: {}, name, manifest }),
  );
}

async function jobsOf(pack: string): Promise<{ payload: { pack: string; step: string } }[]> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ payload: { pack: string; step: string } }>(
      `select payload from job where kind = 'money-pack' and payload->>'pack' = $1 order by id`,
      [pack],
    );
    return rows;
  });
}

async function codeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'none';
  } catch (error) {
    return error instanceof FinanceError ? error.code : String(error);
  }
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 2);
  worker = createPool(database.urls.worker, 2);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await worker.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('askPack', () => {
  test(
    'refuses a bad name, a manifest whose entries and index rows differ, and a bad season; a good ask queues begin in its transaction and a second waiting ask is refused as waiting',
    async () => {
      const season = await addSeason('example-p409-ask');
      const { context } = await treasurer('Toma', season);
      const good = manifestOf(['a.jpg', 'b.jpg'], ['receipts/a', 'receipts/b']);

      for (const name of ['Money.zip', '../money.zip', 'money.txt', '.zip', 'money zip.zip']) {
        expect([name, await codeOf(ask(context, season, good, name))]).toEqual([name, 'invalid']);
      }
      const fewer = { ...good, index: { ...good.index, rows: good.index.rows.slice(1) } };
      expect(await codeOf(ask(context, season, fewer))).toBe('invalid');
      // A list of files the schema does not take: an entry with no name.
      const nameless = manifestOf([''], ['receipts/a']);
      expect(await codeOf(ask(context, season, nameless))).toBe('invalid');
      expect(await codeOf(ask(context, 'not-a-season', good))).toBe('not_found');
      // Nothing of the refused asks was written or queued.
      expect(
        await adminValue<number>(
          'select count(*)::integer as value from money_export_pack where season_id = $1',
          [season],
        ),
      ).toBe(0);

      // A good ask whose transaction is rolled back leaves neither the pack nor its job.
      const rolledBack = await withContext(app, context, async (client) => {
        const id = await askPack(client, { season, filter: {}, name: NAME, manifest: good });
        throw new Error(`undo ${id}`);
      }).catch((error: unknown) => (error instanceof Error ? error.message : ''));
      const undone = rolledBack.replace('undo ', '');
      expect(await jobsOf(undone)).toEqual([]);

      const id = await ask(context, season, good);
      expect(await jobsOf(id)).toEqual([{ payload: { pack: id, step: 'begin' } }]);
      // The second ask of the same person and season waits for the first.
      expect(await codeOf(ask(context, season, good))).toBe('waiting');
      // The control: another Treasurer asks the same season.
      const other = await treasurer('Dana', season);
      expect(await codeOf(ask(other.context, season, good))).toBe('none');
    },
    LONG_TIMEOUT,
  );
});

describe('beginPack', () => {
  test(
    'gives false and queues nothing for a pack not asked or making, and true with a make job otherwise',
    async () => {
      const season = await addSeason('example-p409-begin');
      const { person, context } = await treasurer('Toma', season);
      const ended = await adminValue<string>(
        `insert into money_export_pack (season_id, asked_by, expires_at, name, manifest, photos, state, started_at)
         values ($1, $2, now() + interval '7 days', $3, '{}', 0, 'failed', now()) returning id::text as value`,
        [season, person, NAME],
      );
      const waiting = await adminValue<string>(
        `insert into money_export_pack (season_id, asked_by, expires_at, name, manifest, photos)
         values ($1, $2, now() + interval '7 days', $3, '{}', 0) returning id::text as value`,
        [season, person, NAME],
      );
      const begin = (id: string) => withContext(worker, context, (client) => beginPack(client, id));

      expect(await begin(ended)).toBe(false);
      expect(await jobsOf(ended)).toEqual([]);
      expect(await begin(waiting)).toBe(true);
      expect(await jobsOf(waiting)).toEqual([{ payload: { pack: waiting, step: 'make' } }]);
      // Making is begun again, by a job tried a second time.
      expect(await begin(waiting)).toBe(true);
      expect(await jobsOf(waiting)).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The ZIP of a pack
// ---------------------------------------------------------------------------------------------------------

/** A store in memory that records each read, and each chunk its `put` takes from the body. */
function recordingStore(files: Map<string, Uint8Array>, events: string[]): BlobStore {
  return {
    put: async (key, body) => {
      const chunks: Uint8Array[] = [];
      if (body instanceof Uint8Array) chunks.push(body);
      else {
        const reader = body.getReader();
        for (let next = await reader.read(); !next.done; next = await reader.read()) {
          events.push('chunk');
          chunks.push(next.value);
        }
      }
      files.set(key, Buffer.concat(chunks));
    },
    get: (key) => {
      events.push(`get ${key}`);
      const bytes = files.get(key);
      if (bytes === undefined) return Promise.resolve(null);
      return Promise.resolve({
        body: new Response(bytes).body ?? new ReadableStream<Uint8Array>(),
        size: bytes.length,
        contentType: 'application/octet-stream',
      });
    },
    delete: (key) => {
      files.delete(key);
      return Promise.resolve();
    },
  };
}

/** The parts of a ZIP by name, read through its central directory. */
function partsOf(zip: Uint8Array): Map<string, Buffer> {
  const bytes = Buffer.from(zip);
  const end = bytes.length - 22;
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  const parts = new Map<string, Buffer>();
  for (let index = 0; index < count; index += 1) {
    const packed = bytes.readUInt32LE(at + 20);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extra = bytes.readUInt16LE(at + 30);
    const comment = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const name = bytes.toString('latin1', at + 46, at + 46 + nameLength);
    const dataAt = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    parts.set(name, inflateRawSync(bytes.subarray(dataAt, dataAt + packed)));
    at += 46 + nameLength + extra + comment;
  }
  return parts;
}

describe('writePackZip', () => {
  test('reads each file after the one before it was written, marks a missing file in index.csv and reports size and missing', async () => {
    const files = new Map<string, Uint8Array>([
      ['receipts/a', new Uint8Array([1, 2, 3])],
      ['receipts/c', new Uint8Array([4, 5, 6, 7])],
    ]);
    const events: string[] = [];
    const store = recordingStore(files, events);
    const manifest = manifestOf(
      ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'],
      ['receipts/a', 'receipts/b', 'receipts/c', null],
    );
    const id = '5eed0409-0000-4000-8000-0000000000b1';

    const made = await writePackZip(store, { id, manifest });

    const zip = files.get(packKey(id));
    expect(zip).toBeDefined();
    expect(made).toEqual({ file: packKey(id), size: zip?.length, missing: 2 });
    // The second photograph that is held is read only after the first one's bytes went on.
    expect(events.indexOf('chunk')).toBeGreaterThan(events.indexOf('get receipts/a'));
    expect(events.indexOf('chunk')).toBeLessThan(events.indexOf('get receipts/c'));
    const parts = partsOf(zip ?? new Uint8Array());
    expect([...parts.keys()]).toEqual(['a.jpg', 'c.jpg', 'index.csv']);
    expect(parts.get('a.jpg')).toEqual(Buffer.from([1, 2, 3]));
    const lines = (parts.get('index.csv')?.toString('utf8') ?? '')
      .replace(/^\uFEFF/, '')
      .trim()
      .split(/\r?\n/);
    expect(lines.slice(1)).toEqual(['a.jpg;Yes', 'b.jpg;Missing', 'c.jpg;Yes', 'd.jpg;Missing']);
  });
});

describe('packToDownload', () => {
  test(
    'refuses not_found for a pack out of reach or expired and state for one not ready; gives the file of a ready one in reach',
    async () => {
      const season = await addSeason('example-p409-download');
      const { person, context } = await treasurer('Toma', season);
      const insert = (state: string, days: string) =>
        adminValue<string>(
          `insert into money_export_pack (season_id, asked_by, expires_at, name, manifest, photos, state,
                                          started_at, made_at, file, size, missing)
           select $1, $2, now() + ($3 || ' days')::interval, $4, '{}', 0, $5,
                  case when $5 = 'asked' then null else now() end,
                  case when $5 = 'ready' then now() end,
                  case when $5 = 'ready' then 'exports/money/' || gen_random_uuid() || '.zip' end,
                  case when $5 = 'ready' then 99 end,
                  case when $5 = 'ready' then 0 end
           returning id::text as value`,
          [season, person, days, NAME, state],
        );
      const ready = await insert('ready', '7');
      const expired = await insert('ready', '-1');
      const asked = await insert('asked', '7');
      const download = (who: Context, id: string) =>
        withContext(app, who, (client) => packToDownload(client, id));

      const pack = await download(context, ready);
      expect(pack.file).toMatch(/^exports\/money\/[0-9a-f-]{36}\.zip$/);
      expect(await codeOf(download(context, asked))).toBe('state');
      expect(await codeOf(download(context, expired))).toBe('not_found');
      expect(await codeOf(download(context, 'not-an-id'))).toBe('not_found');
      // Out of reach: a context made for another permission, and one with another season.
      expect(await codeOf(download(contextOf(person, [season], 'money.view'), ready))).toBe(
        'not_found',
      );
      const elsewhere = await addSeason('example-p409-download-b');
      expect(await codeOf(download(contextOf(person, [elsewhere]), ready))).toBe('not_found');
    },
    LONG_TIMEOUT,
  );
});
