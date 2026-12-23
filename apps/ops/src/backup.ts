/**
 * `ops backup`: one copy of the platform, then the removal of the copies past their time
 * (docs/slices/P1-20.md; the parts of a copy and which are kept are in copies.ts).
 *
 * It connects as `backup_ro` alone, through `DATABASE_BACKUP_URL`: the role that reads past row security and
 * writes nothing (docs/plan/03-data-and-permissions.md §3). The counts of the manifest are read in one
 * read-only transaction whose snapshot `pg_dump` is given, so the counts are those of the dump whatever is
 * written meanwhile. The database comes first and the files after it (choice 1).
 *
 * How each copy ended is recorded through `record_backup` (0080_loose_ends.sql), the one thing `backup_ro` may
 * have written, on a connection of its own: its name, its size and whether it succeeded, where the System page
 * and the health email read it. A run that cannot record it says so in a line and ends as it would have.
 *
 * One run at a time: a lock of the database's, held by the session that holds the snapshot. Under it, what a
 * run that was cut short left behind is removed before the new copy is begun.
 */
import { mkdir, readdir, rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';

import { type Client, withClient } from '@platform/db/client';
import { environmentOf } from '@platform/db/seed';

import {
  copiesIn,
  COUNTED,
  type Counted,
  countsLine,
  DUMP,
  keptOf,
  listName,
  MANIFEST,
  type Manifest,
  nameOf,
  NOT_IN_A_COPY,
  PARTIAL,
  REMOVED,
  sizeOf,
  STORES,
  type StoreName,
} from './copies.ts';
import { describe } from './errors.ts';
import { dump } from './postgres.ts';
import {
  BACKUPS,
  type Env,
  HOST,
  placeOf,
  PRIVATE_FILES,
  PUBLIC_FILES,
  Refusal,
  required,
  requireAddress,
  secretsOf,
  requireDirectory,
  SERVICE_ADDRESSES,
  valueOf,
} from './settings.ts';
import { bytesOf, copyStore, filesIn, requireThere, sumOf, writeNew } from './stores.ts';

const BACKUP = SERVICE_ADDRESSES.backup_ro;
const BACKUP_ROLE = 'backup_ro';
/** The commit the image was built from (infra/docker/service.Dockerfile); a build by hand names none. */
const COMMIT = 'PLATFORM_COMMIT';
const COMMIT_FORM = /^[0-9a-f]{40}$/;

/** The key of the advisory lock of a run; its number has no meaning beyond being no other lock's. */
export const BACKUP_LOCK = '7302946158';

/** What a test puts in place of the machine's own. */
export interface Machine {
  now: () => Date;
  /** The bytes this process may still write under a directory. */
  freeBytes: (directory: string) => Promise<number>;
}

export const THIS_MACHINE: Machine = {
  now: () => new Date(),
  freeBytes: async (directory) => {
    const found = await statfs(directory);
    return found.bavail * found.bsize;
  },
};

async function one<T extends Record<string, unknown>>(client: Client, text: string): Promise<T> {
  const [row] = (await client.query<T>(text)).rows;
  if (row === undefined) throw new Error('the database gave no row');
  return row;
}

/** The rows of the tables a copy counts. */
export async function countRows(client: Client): Promise<Record<Counted, number>> {
  const counts = { person: 0, application: 0, season: 0 };
  for (const table of COUNTED) {
    // The names are this program's own list, never a value it was given.
    const { n } = await one<{ n: string }>(
      client,
      `select count(*)::text as n from public.${table}`,
    );
    counts[table] = Number(n);
  }
  return counts;
}

/** The name of the last migration of the ledger; a database without one is no platform's. */
async function schemaOf(client: Client): Promise<string> {
  const { ledger } = await one<{ ledger: string | null }>(
    client,
    `select to_regclass('public.schema_migration')::text as ledger`,
  );
  const { name } =
    ledger === null
      ? { name: null }
      : await one<{ name: string | null }>(
          client,
          'select max(name) as name from public.schema_migration',
        );
  if (name === null) throw new Refusal('the database holds no migration: there is nothing to copy');
  return name;
}

/** Removes what a run that was cut short left: a copy half made, or one half removed. */
async function sweep(directory: string): Promise<void> {
  for (const name of await readdir(directory)) {
    if (name.startsWith(PARTIAL) || name.startsWith(REMOVED)) {
      await rm(join(directory, name), { recursive: true, force: true });
    }
  }
}

/** The bytes a first copy is taken to need: those of the database on the disk and of the two stores. */
async function sizeNow(client: Client, stores: Record<StoreName, string>): Promise<number> {
  const { n } = await one<{ n: string }>(
    client,
    'select pg_database_size(current_database())::text as n',
  );
  let bytes = Number(n);
  for (const store of STORES) {
    bytes += await bytesOf(stores[store], await filesIn(stores[store]));
  }
  return bytes;
}

/**
 * Refuses to begin without room for twice the last copy: one that is half written when the disk is full has
 * cost the room and gives nothing, and the disk is the database's too.
 */
async function requireRoom(
  client: Client,
  directory: string,
  last: Manifest | undefined,
  stores: Record<StoreName, string>,
  machine: Machine,
): Promise<void> {
  const size = last === undefined ? await sizeNow(client, stores) : sizeOf(last);
  const free = await machine.freeBytes(directory);
  if (free < 2 * size) {
    const mebibytes = (bytes: number): string => String(Math.ceil(bytes / 1_048_576));
    throw new Refusal(
      `not enough room: ${mebibytes(2 * size)} MiB are asked for, twice ${last === undefined ? 'what there is to copy' : 'the last copy'}, and ${mebibytes(free)} MiB are free`,
    );
  }
}

/** Makes the copy in `partial` and gives its manifest, which is the last thing written. */
async function makeCopy(
  env: Env,
  client: Client,
  partial: string,
  stores: Record<StoreName, string>,
  taken: Date,
): Promise<Manifest> {
  const { snapshot } = await one<{ snapshot: string }>(
    client,
    'select pg_export_snapshot() as snapshot',
  );
  const rows = await countRows(client);
  const schema = await schemaOf(client);
  const mark = (await environmentOf(client)) ?? null;
  await dump(env, required(env, [BACKUP] as const)[BACKUP], snapshot, join(partial, DUMP));

  const parts: Partial<Manifest['parts']> = { [DUMP]: await sumOf(join(partial, DUMP)) };
  let files = 0;
  for (const store of STORES) {
    const copied = await copyStore(stores[store], join(partial, store));
    const list = await writeNew(join(partial, listName(store)), [Buffer.from(copied.list)]);
    parts[store] = { bytes: copied.bytes, sha256: list.sha256 };
    files += copied.keys;
  }
  const commit = valueOf(env, COMMIT);
  const manifest: Manifest = {
    format: 1,
    taken: `${taken.toISOString().slice(0, 19)}Z`,
    schema,
    commit: commit !== undefined && COMMIT_FORM.test(commit) ? commit : null,
    mark,
    counts: { ...rows, files },
    parts: parts as Manifest['parts'],
  };
  await writeNew(join(partial, MANIFEST), [
    Buffer.from(`${JSON.stringify(manifest, undefined, 2)}\n`),
  ]);
  return manifest;
}

/** Removes the copies past their time, each renamed first so that none is ever a copy in part. */
async function prune(directory: string, now: Date): Promise<{ kept: number; removed: number }> {
  const names = (await copiesIn(directory)).map((copy) => copy.name);
  const kept = keptOf(names, now);
  const past = names.filter((name) => !kept.has(name));
  for (const name of past) {
    const aside = join(directory, `${REMOVED}${name}`);
    await rename(join(directory, name), aside);
    await rm(aside, { recursive: true, force: true });
  }
  return { kept: kept.size, removed: past.length };
}

/** What a run came to, for its record: the copy's name once there is one, and its size when it succeeded. */
interface Ended {
  copy: string | null;
  bytes: number | null;
}

/** A refusal that says nothing of a copy, and is not recorded as one that failed. */
class NoCopy extends Refusal {}

/**
 * Records how a copy ended. The failure of the record is a line and nothing more: a copy that was made stays
 * made, and one that failed is told by its own error. As `backup_ro` alone, whatever the address leads to.
 */
async function recordEnd(
  env: Env,
  url: string,
  ended: Ended & { ok: boolean },
  write: (line: string) => void,
): Promise<void> {
  try {
    await withClient(url, async (client) => {
      await client.query(`set statement_timeout = '10s'`);
      await client.query(
        'select record_backup($1::text, $2::bigint, $3::boolean) where current_user = $4',
        [ended.copy, ended.bytes, ended.ok, BACKUP_ROLE],
      );
    });
  } catch (error) {
    write(`the end of this copy is not recorded: ${describe(error, secretsOf(env))}`);
  }
}

export async function backupCommand(
  env: Env,
  write: (line: string) => void,
  machine: Machine = THIS_MACHINE,
): Promise<void> {
  const settings = required(env, [BACKUP, HOST, BACKUPS, PRIVATE_FILES, PUBLIC_FILES] as const);
  const url = settings[BACKUP];
  requireAddress(BACKUP, url);
  for (const name of [BACKUPS, PRIVATE_FILES, PUBLIC_FILES] as const) {
    requireDirectory(name, settings[name]);
  }
  if (placeOf(url).host !== settings[HOST]) {
    throw new Refusal(`${BACKUP} names another host than ${HOST}`);
  }
  const ended: Ended = { copy: null, bytes: null };
  try {
    await copyAndPrune(env, settings, ended, write, machine);
  } catch (error) {
    // A copy with a size was made and recorded: what failed came after it.
    if (ended.bytes === null && !(error instanceof NoCopy)) {
      await recordEnd(env, url, { ...ended, ok: false }, write);
    }
    throw error;
  }
}

/** The run itself; `ended` is filled as it goes, and a copy that succeeded is recorded before the pruning. */
async function copyAndPrune(
  env: Env,
  settings: Record<
    typeof BACKUP | typeof BACKUPS | typeof PRIVATE_FILES | typeof PUBLIC_FILES,
    string
  >,
  ended: Ended,
  write: (line: string) => void,
  machine: Machine,
): Promise<void> {
  const url = settings[BACKUP];
  for (const name of [BACKUPS, PRIVATE_FILES, PUBLIC_FILES] as const) {
    await requireThere(name, settings[name]);
  }
  const directory = settings[BACKUPS];
  const stores: Record<StoreName, string> = {
    'files-private': settings[PRIVATE_FILES],
    'files-public': settings[PUBLIC_FILES],
  };

  await withClient(url, async (client) => {
    const { role } = await one<{ role: string }>(client, 'select current_user::text as role');
    if (role !== BACKUP_ROLE) throw new NoCopy(`${BACKUP} is not the address of ${BACKUP_ROLE}`);
    // Held by the session, so it goes with this connection whatever happens.
    const lock = await client.query<{ held: boolean }>(
      'select pg_try_advisory_lock($1::bigint) as held',
      [BACKUP_LOCK],
    );
    if (lock.rows[0]?.held !== true) throw new NoCopy('another backup is running');

    await sweep(directory);
    const [last] = await copiesIn(directory);
    await requireRoom(client, directory, last?.manifest, stores, machine);

    const taken = machine.now();
    const name = nameOf(taken);
    ended.copy = name;
    const partial = join(directory, `${PARTIAL}${name}`);
    await mkdir(partial, { mode: 0o700 });
    let manifest: Manifest;
    try {
      await client.query('begin isolation level repeatable read, read only');
      manifest = await makeCopy(env, client, partial, stores, taken);
      await client.query('commit');
      await rename(partial, join(directory, name));
    } catch (error) {
      await rm(partial, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    ended.bytes = sizeOf(manifest);
    write(`copy ${name}: ${countsLine(manifest.counts)}, ${String(ended.bytes)} bytes`);
    await recordEnd(env, url, { ...ended, ok: true }, write);
    const { kept, removed } = await prune(directory, taken);
    write(`copies kept: ${String(kept)}, removed: ${String(removed)}`);
    write(NOT_IN_A_COPY);
  });
}
