/**
 * The pack of a season's receipt photographs (docs/slices/P4-09.md): a ZIP the worker makes as the person who
 * asked it, instead of the request (the gap P3-04 left). Every function runs in its caller's transaction and
 * sends raw SQL with bound values only; the database's guard of 0060_money_export_pack.sql writes who asked,
 * when and until when, and refuses by name.
 *
 * - `askPack`, in a context made for `exports.money`: writes the pack with its list of files, which the
 *   request decided under `money.view` (choice 2), and queues its job.
 * - `listPacks`, `packSeason`, `packToDownload`: the season's packs, read under `exports.money`; the app
 *   gives them only of a season whose money the reader also views.
 * - `beginPack`, `packToMake`, `writePackZip`, `endPack`: the job's two steps, as the person who asked;
 *   `readyPackFile`: the file a ready pack's row names, which a failed `make` leaves in the store.
 * - `expiredPacks`, `removeExpiredPack`: the packs past their day and the removal of each one's row once its
 *   file is gone, under `retention`.
 */
import { isId } from '@platform/core/access/scopes';
import type { Queryable } from '@platform/db/context';
import { enqueue, MONEY_PACK_JOB } from '@platform/db/queue';
import type { BlobStore } from '@platform/media/store';
import { writeCsv } from '@platform/sheet/csv';
import type { Cell, Sheet } from '@platform/sheet/sheet';
import { writeZipStream } from '@platform/sheet/xlsx';
import { z } from 'zod';

import { FinanceError, refusing } from './errors.ts';
import { rowsOf } from './money.ts';

/** The states of a pack, in their order. */
export const PACK_STATES = ['asked', 'making', 'ready', 'failed'] as const;
export type PackState = (typeof PACK_STATES)[number];

/** The most photographs one pack holds (the table's check). */
export const PACK_MOST_PHOTOS = 50_000;

/** One file of a pack: its name in the ZIP and the key of the private store it is read from, if any. */
export interface PackEntry {
  name: string;
  key: string | null;
}

/**
 * What a pack holds, decided in the request (choice 2): its files in their order, and the receipt index
 * written beside them as `index.csv`, one row per file in the same order, whose column `inZip` the job fills
 * with `yes` or `missing` as the store answers.
 */
export interface PackManifest {
  entries: PackEntry[];
  index: Sheet;
  inZip: number;
  yes: string;
  missing: string;
  separator: ',' | ';';
}

const CELL = z.union([
  z.strictObject({ type: z.literal('text'), value: z.string() }),
  z.strictObject({ type: z.literal('number'), value: z.number() }),
  z.strictObject({ type: z.literal('date'), value: z.string() }),
  z.null(),
]);

const MANIFEST = z.strictObject({
  entries: z
    .array(
      z.strictObject({ name: z.string().min(1).max(200), key: z.string().max(200).nullable() }),
    )
    .max(PACK_MOST_PHOTOS),
  index: z.strictObject({
    name: z.string(),
    columns: z.array(z.strictObject({ header: z.string(), width: z.number().optional() })),
    rows: z.array(z.array(CELL)),
  }),
  inZip: z.int().min(0),
  yes: z.string(),
  missing: z.string(),
  separator: z.enum([',', ';']),
});

/** The form of the file name a download offers (the table's check). */
const NAME_FORM = /^[a-z0-9][a-z0-9._-]{0,119}\.zip$/;

/** Asks a pack of `season` in a context made for `exports.money`, and queues its job; gives its id. */
export async function askPack(
  client: Queryable,
  input: {
    season: string;
    filter: Record<string, string>;
    name: string;
    manifest: PackManifest;
  },
): Promise<string> {
  if (!isId(input.season)) throw new FinanceError('not_found');
  if (!NAME_FORM.test(input.name)) throw new FinanceError('invalid');
  const manifest = MANIFEST.safeParse(input.manifest);
  if (!manifest.success || manifest.data.entries.length !== manifest.data.index.rows.length) {
    throw new FinanceError('invalid');
  }
  return refusing(async () => {
    const id = rowsOf<{ id: string }>(
      await client.query(
        `insert into money_export_pack (season_id, filter, name, manifest, photos)
         values ($1, $2::jsonb, $3, $4::jsonb, $5)
         returning id::text as id`,
        [
          input.season,
          JSON.stringify(input.filter),
          input.name,
          JSON.stringify(manifest.data),
          manifest.data.entries.length,
        ],
      ),
    )[0]?.id;
    if (id === undefined) throw new FinanceError('not_found');
    await enqueue(client, MONEY_PACK_JOB, { pack: id, step: 'begin' });
    return id;
  });
}

/** A pack as the list shows it: never its list of files. */
export interface PackRow {
  id: string;
  season: string;
  askedBy: string;
  askedAt: Date;
  expiresAt: Date;
  state: PackState;
  filter: Record<string, string>;
  name: string;
  photos: number;
  startedAt: Date | null;
  madeAt: Date | null;
  size: number | null;
  missing: number | null;
}

interface PackDbRow {
  id: string;
  season: string;
  asked_by: string;
  asked_at: Date;
  expires_at: Date;
  state: PackState;
  filter: Record<string, string>;
  name: string;
  photos: number;
  started_at: Date | null;
  made_at: Date | null;
  size: string | null;
  missing: number | null;
}

const PACK_COLUMNS = `id::text as id, season_id::text as season, asked_by::text as asked_by, asked_at,
       expires_at, state, filter, name, photos, started_at, made_at, size::text as size, missing`;

function packOf(row: PackDbRow): PackRow {
  return {
    id: row.id,
    season: row.season,
    askedBy: row.asked_by,
    askedAt: row.asked_at,
    expiresAt: row.expires_at,
    state: row.state,
    filter: row.filter,
    name: row.name,
    photos: row.photos,
    startedAt: row.started_at,
    madeAt: row.made_at,
    size: row.size === null ? null : Number(row.size),
    missing: row.missing,
  };
}

/** The packs of `season` the context reaches under `exports.money`, the newest first. */
export async function listPacks(client: Queryable, season: string): Promise<PackRow[]> {
  if (!isId(season)) return [];
  return rowsOf<PackDbRow>(
    await client.query(
      `select ${PACK_COLUMNS} from money_export_pack
        where season_id = $1
        order by asked_at desc, id`,
      [season],
    ),
  ).map(packOf);
}

/** The names of who asked the packs of `season` the context reaches under `exports.money`, by id. */
export async function packAskers(
  client: Queryable,
  season: string,
): Promise<Map<string, { givenName: string; familyName: string }>> {
  if (!isId(season)) return new Map();
  const rows = rowsOf<{ id: string; given_name: string; family_name: string }>(
    await client.query(
      `select person_id::text as id, given_name, family_name from money_export_pack_askers($1)`,
      [season],
    ),
  );
  return new Map(
    rows.map((row) => [row.id, { givenName: row.given_name, familyName: row.family_name }]),
  );
}

/**
 * The season of a pack the context reaches under `exports.money` and not yet past its day; nothing for any
 * other id. The app asks it before anything else of the pack, to check that the reader also views the
 * season's money (hardening review H5, P4-09.1).
 */
export async function packSeason(client: Queryable, id: string): Promise<string | undefined> {
  if (!isId(id)) return undefined;
  return rowsOf<{ season: string }>(
    await client.query(
      `select season_id::text as season from money_export_pack where id = $1 and expires_at > now()`,
      [id],
    ),
  )[0]?.season;
}

/**
 * The stored file of a ready pack the context reaches under `exports.money`. Refuses `not_found` for a pack
 * out of reach or removed, `state` for one not ready.
 */
export async function packToDownload(
  client: Queryable,
  id: string,
): Promise<PackRow & { file: string }> {
  if (!isId(id)) throw new FinanceError('not_found');
  const row = rowsOf<PackDbRow & { file: string | null }>(
    await client.query(
      `select ${PACK_COLUMNS}, file from money_export_pack where id = $1 and expires_at > now()`,
      [id],
    ),
  )[0];
  if (row === undefined) throw new FinanceError('not_found');
  if (row.state !== 'ready' || row.file === null) throw new FinanceError('state');
  return { ...packOf(row), file: row.file };
}

// ---------------------------------------------------------------------------------------------------------
// The job, as the person who asked (choice 3)
// ---------------------------------------------------------------------------------------------------------

/**
 * The first step: marks the pack "being made" and queues the second, both in the job's transaction. Gives
 * false, and queues nothing, for a pack that is no longer waiting (made, failed, or removed).
 */
export async function beginPack(client: Queryable, id: string): Promise<boolean> {
  const moved = rowsOf<{ id: string }>(
    await client.query(
      `update money_export_pack set state = 'making'
        where id = $1 and state in ('asked', 'making')
        returning id::text as id`,
      [id],
    ),
  );
  if (moved.length === 0) return false;
  await enqueue(client, MONEY_PACK_JOB, { pack: id, step: 'make' });
  return true;
}

/** The list of files of a pack being made, or nothing for one that is not. */
export async function packToMake(
  client: Queryable,
  id: string,
): Promise<{ id: string; manifest: PackManifest } | undefined> {
  const row = rowsOf<{ id: string; manifest: unknown }>(
    await client.query(
      `select id::text as id, manifest from money_export_pack where id = $1 and state = 'making'`,
      [id],
    ),
  )[0];
  if (row === undefined) return undefined;
  const manifest = MANIFEST.safeParse(row.manifest);
  if (!manifest.success) throw new FinanceError('invalid');
  const { index } = manifest.data;
  const columns = index.columns.map(({ header, width }) =>
    width === undefined ? { header } : { header, width },
  );
  return { id: row.id, manifest: { ...manifest.data, index: { ...index, columns } } };
}

/** The key of a pack's ZIP in the private store. */
export function packKey(id: string): string {
  return `exports/money/${id}.zip`;
}

/** The bytes of a stored file, or nothing when the store has none. */
async function storedBytes(store: BlobStore, key: string): Promise<Uint8Array | null> {
  const file = await store.get(key);
  if (file === null) return null;
  return new Uint8Array(await new Response(file.body).arrayBuffer());
}

/** The chunks as a stream that asks for the next one only when its reader wants it. */
function streamOf(chunks: AsyncGenerator<Uint8Array>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();
      if (next.done === true) controller.close();
      else controller.enqueue(next.value);
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}

/**
 * Writes the ZIP of a pack to the private store: each photograph read from the store when the one before it
 * is written, so that one is held at a time, then `index.csv` with each file marked as in the ZIP or missing.
 * Gives its key, its size and how many photographs the store did not hold.
 */
export async function writePackZip(
  store: BlobStore,
  pack: { id: string; manifest: PackManifest },
): Promise<{ file: string; size: number; missing: number }> {
  const { manifest } = pack;
  const inZip: boolean[] = [];
  let size = 0;
  async function* files(): AsyncGenerator<readonly [string, Uint8Array]> {
    for (const entry of manifest.entries) {
      const bytes = entry.key === null ? null : await storedBytes(store, entry.key);
      inZip.push(bytes !== null);
      if (bytes !== null) yield [entry.name, bytes];
    }
    const rows = manifest.index.rows.map((row, place): Cell[] =>
      row.map((cell, column) =>
        column === manifest.inZip
          ? { type: 'text', value: inZip[place] === true ? manifest.yes : manifest.missing }
          : cell,
      ),
    );
    yield ['index.csv', writeCsv({ ...manifest.index, rows }, { separator: manifest.separator })];
  }
  async function* counted(): AsyncGenerator<Uint8Array> {
    for await (const chunk of writeZipStream(files())) {
      size += chunk.byteLength;
      yield chunk;
    }
  }
  const file = packKey(pack.id);
  await store.put(file, streamOf(counted()), 'application/zip');
  return { file, size, missing: inZip.filter((each) => !each).length };
}

/** The second step's end: the pack ready with its file, or failed. */
export async function endPack(
  client: Queryable,
  id: string,
  outcome: { file: string; size: number; missing: number } | 'failed',
): Promise<void> {
  if (outcome === 'failed') {
    await client.query(
      `update money_export_pack set state = 'failed' where id = $1 and state = 'making'`,
      [id],
    );
    return;
  }
  await client.query(
    `update money_export_pack set state = 'ready', file = $2, size = $3, missing = $4
      where id = $1 and state = 'making'`,
    [id, outcome.file, outcome.size, outcome.missing],
  );
}

/**
 * The key the row of a ready pack names, read with the row locked for the rest of the caller's transaction;
 * nothing for a pack that is not ready or out of reach. A `make` that failed reads it in a transaction of its
 * own once its job's transaction has ended, and leaves the ZIP at `packKey(id)` when the row names it: the
 * queue may begin another attempt of the job beside one that outran its lease, and that attempt may have
 * written the ZIP and committed the pack ready (hardening review H5, P4-09.2, second round: the failed
 * attempt removed the file a ready row named, and the download answered 404 until the pack's day). The lock
 * makes a read that comes while the other attempt's update is not yet committed wait for its end.
 */
export async function readyPackFile(client: Queryable, id: string): Promise<string | null> {
  const row = rowsOf<{ state: PackState; file: string | null }>(
    await client.query(`select state, file from money_export_pack where id = $1 for update`, [id]),
  )[0];
  return row?.state === 'ready' ? row.file : null;
}

/** A pack past its day, as the expiry job reads it: the file its row names, if it names one. */
export interface ExpiredPack {
  id: string;
  file: string | null;
}

/**
 * The packs past their day, under `retention`, the oldest first. The job removes each one's file first and
 * its row after (`removeExpiredPack`), so that no file is left without its row (P3-04.4 of
 * docs/hardening.md). The file removed is the one at the pack's own key, `packKey(id)`, whether or not the
 * row names it: a ZIP written by a `make` whose transaction then failed is in the store at that key while
 * the row's `file` is null (hardening review H5, P4-09.2).
 */
export async function expiredPacks(client: Queryable): Promise<ExpiredPack[]> {
  return rowsOf<ExpiredPack>(
    await client.query(
      `select id::text as id, file from money_export_pack
        where expires_at <= now()
        order by expires_at, id`,
    ),
  );
}

/** Removes the row of a pack past its day, under `retention`, once its file is gone; whether it was there. */
export async function removeExpiredPack(client: Queryable, id: string): Promise<boolean> {
  const removed = rowsOf<{ id: string }>(
    await client.query(
      `delete from money_export_pack where id = $1 and expires_at <= now() returning id::text as id`,
      [id],
    ),
  );
  return removed.length > 0;
}
