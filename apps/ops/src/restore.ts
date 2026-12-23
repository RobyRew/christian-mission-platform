/**
 * `ops restore <copy>` and `ops restore --check <copy>` (docs/slices/P1-20.md; what a copy is: copies.ts).
 *
 * Both check every sum of the copy before anything is made. The dump goes in with the superuser's credentials,
 * as the seed's rows do: the tables force row security on their own owner, and the dump carries the rights
 * the bootstrap took from `PUBLIC` on functions of the system (choice 9).
 *
 * - `--check` restores into a scratch database made for it, compares the counts, drops it and prints one
 *   line. The platform's database and stores are not touched.
 * - Without it, the copy goes into the platform's own database, which `bootstrap` has made and nothing has
 *   filled, and into stores that hold no file. The files go first and are taken out again when the dump does
 *   not go in; the dump is one transaction, so a run that stops there leaves both as it found them. What
 *   follows the dump finds it committed: a run that stops there, at counts that differ, leaves the database
 *   and the stores filled, says so, and is refused when it is given again. One run at a time, under a lock
 *   taken before either is looked at: a second one could find them empty while the first reads the sums, and
 *   its own clean-up would then empty the stores under the first.
 */
import { createHash, randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { withDatabase } from '@platform/db/address';
import { SERVICE_ROLES } from '@platform/db/bootstrap';
import { type Client, withClient } from '@platform/db/client';
import { createDatabase } from '@platform/db/database';
import { readMigrations } from '@platform/db/migrate';
import { environmentOf } from '@platform/db/seed';

import { countRows } from './backup.ts';
import {
  type Copy,
  copyNamed,
  COUNTED,
  countsLine,
  DUMP,
  listName,
  MANIFEST,
  type Manifest,
  NOT_IN_A_COPY,
  STORES,
  type StoreName,
} from './copies.ts';
import { restoreDump } from './postgres.ts';
import {
  ADMIN,
  BACKUPS,
  type Env,
  HOST,
  MIGRATOR,
  PRIVATE_FILES,
  PUBLIC_FILES,
  Refusal,
  refuseElsewhere,
  required,
  requireAddress,
  requireDirectory,
  type Target,
  targetOf,
} from './settings.ts';
import { emptyStore, fillStore, isEmptyStore, listOf, requireThere, sumOf } from './stores.ts';

/** The scratch databases of `--check`. One left by a run that was cut short is dropped by the next. */
export const SCRATCH = 'restore_check_';
/** Held while a scratch database is there, so that no run drops another's; the number has no meaning. */
export const CHECK_LOCK = '7302946159';
/** Held by a restore into the platform's own database and stores, from before it looks at either. */
export const RESTORE_LOCK = '7302946160';

/** The addresses every restore needs, each led to the one place (settings.ts), and the copies' directory. */
function readAddresses(env: Env): { adminUrl: string; target: Target; directory: string } {
  const settings = required(env, [ADMIN, MIGRATOR, HOST, BACKUPS] as const);
  requireAddress(ADMIN, settings[ADMIN]);
  requireAddress(MIGRATOR, settings[MIGRATOR]);
  requireDirectory(BACKUPS, settings[BACKUPS]);
  const target = targetOf(settings[HOST], settings[ADMIN], settings[MIGRATOR]);
  refuseElsewhere(ADMIN, settings[ADMIN], target, { database: false });
  refuseElsewhere(MIGRATOR, settings[MIGRATOR], target, { database: true });
  return { adminUrl: settings[ADMIN], target, directory: settings[BACKUPS] };
}

function sha256Of(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** The names a copy's directory holds. */
const PARTS: ReadonlySet<string> = new Set([
  DUMP,
  MANIFEST,
  ...STORES.flatMap((store) => [store, listName(store)]),
]);

/**
 * Refuses a copy that is not what its manifest says: the dump, and each file of the two stores. A name that
 * is none of a copy's parts is refused before that: `cp -R` of a copy onto a directory of its name puts it
 * inside, and the sums would then be those of the copy that was there and not of the one brought back.
 */
async function checkSums(directory: string, copy: Copy): Promise<void> {
  const { parts, counts } = copy.manifest;
  const at = join(directory, copy.name);
  const damaged = (part: string): Refusal =>
    new Refusal(`the copy is damaged: ${part} is not what its manifest says`);
  if ((await readdir(at)).some((entry) => !PARTS.has(entry))) {
    throw new Refusal(
      'the directory of the copy holds more than its parts: was another copy put inside it?',
    );
  }
  const dumped = await sumOf(join(at, DUMP));
  if (dumped.sha256 !== parts[DUMP].sha256 || dumped.bytes !== parts[DUMP].bytes) {
    throw damaged(DUMP);
  }
  let files = 0;
  for (const store of STORES) {
    const found = await listOf(join(at, store));
    // The list is made again from the files, so a file changed, missing or added shows in its sum; the list
    // a person checks the copy with must be the same one.
    const written = await sumOf(join(at, listName(store)));
    const sum = parts[store].sha256;
    if (written.sha256 !== sum || found.bytes !== parts[store].bytes) throw damaged(store);
    if (sha256Of(found.list) !== sum) throw damaged(store);
    files += found.keys;
  }
  if (files !== counts.files) throw damaged('the count of files');
}

/** Refuses a restored database that does not hold what the copy counted; `after` ends the line. */
async function compareCounts(
  client: Client,
  counts: Manifest['counts'],
  after = '',
): Promise<void> {
  const found = await countRows(client);
  for (const table of COUNTED) {
    if (found[table] !== counts[table]) {
      throw new Refusal(
        `the restored database holds ${String(found[table])} rows of ${table}, the copy counted ${String(counts[table])}${after}`,
      );
    }
  }
}

async function drop(client: Client, database: string): Promise<void> {
  await client.query(`drop database if exists ${client.escapeIdentifier(database)} with (force)`);
}

export async function checkCommand(
  env: Env,
  name: string,
  write: (line: string) => void,
): Promise<void> {
  const { adminUrl, directory } = readAddresses(env);
  await requireThere(BACKUPS, directory);
  const copy = await copyNamed(directory, name);
  await checkSums(directory, copy);

  await withClient(adminUrl, async (client) => {
    const lock = await client.query<{ held: boolean }>(
      'select pg_try_advisory_lock($1::bigint) as held',
      [CHECK_LOCK],
    );
    if (lock.rows[0]?.held !== true) throw new Refusal('another check of a copy is running');
    const left = await client.query<{ datname: string }>(
      'select datname from pg_database where starts_with(datname, $1)',
      [SCRATCH],
    );
    for (const { datname } of left.rows) await drop(client, datname);

    const scratch = `${SCRATCH}${randomBytes(8).toString('hex')}`;
    try {
      await createDatabase(client, scratch, 'migrator');
      // It holds real people for as long as the check lasts: no role of the platform may connect to it.
      await client.query(
        `revoke all on database ${client.escapeIdentifier(scratch)} from public, migrator`,
      );
      const inside = withDatabase(adminUrl, scratch);
      await restoreDump(env, inside, join(directory, copy.name, DUMP));
      await withClient(inside, (restored) => compareCounts(restored, copy.manifest.counts));
    } finally {
      await drop(client, scratch);
    }
  });
  write(`copy ${name} restores: ${countsLine(copy.manifest.counts)}; ${NOT_IN_A_COPY}`);
}

/** Whether a database holds nothing but what a new one does: no table, function or type, no other schema. */
async function isEmptyDatabase(client: Client): Promise<boolean> {
  const { rows } = await client.query<{ holds: boolean }>(
    `with own as (
       select oid from pg_namespace
        where nspname <> 'information_schema' and not starts_with(nspname, 'pg_')
     )
     select exists (select from pg_class where relnamespace in (select oid from own))
         or exists (select from pg_proc where pronamespace in (select oid from own))
         or exists (select from pg_type where typnamespace in (select oid from own))
         or (select count(*) from own) > 1 as holds`,
  );
  return rows[0]?.holds === false;
}

/**
 * What 0001 gives the database itself, which a dump of its contents leaves out: only the roles of the
 * services and the backup may connect. The ledger says 0001 ran, so `migrate` would not give it again.
 */
async function giveConnect(client: Client, database: string): Promise<void> {
  const name = client.escapeIdentifier(database);
  await client.query(`revoke all on database ${name} from public`);
  const roles = Object.keys(SERVICE_ROLES)
    .map((role) => client.escapeIdentifier(role))
    .join(', ');
  await client.query(`grant connect on database ${name} to ${roles}`);
}

export async function restoreCommand(
  env: Env,
  name: string,
  migrationsDirectory: string,
  write: (line: string) => void,
): Promise<void> {
  const { adminUrl, target, directory } = readAddresses(env);
  await requireThere(BACKUPS, directory);
  const places = required(env, [PRIVATE_FILES, PUBLIC_FILES] as const);
  for (const each of [PRIVATE_FILES, PUBLIC_FILES] as const) {
    requireDirectory(each, places[each]);
    await requireThere(each, places[each]);
  }
  const stores: Record<StoreName, string> = {
    'files-private': places[PRIVATE_FILES],
    'files-public': places[PUBLIC_FILES],
  };

  const copy = await copyNamed(directory, name);
  const { manifest } = copy;
  if (!readMigrations(migrationsDirectory).some((file) => file.name === manifest.schema)) {
    throw new Refusal(
      'the copy is of a later version than this image: restore it with the images of its commit',
    );
  }
  const inside = withDatabase(adminUrl, target.database);
  refuseElsewhere(ADMIN, inside, target, { database: true });

  await withClient(inside, async (client) => {
    // Held by the session, so it goes with this connection whatever happens.
    const lock = await client.query<{ held: boolean }>(
      'select pg_try_advisory_lock($1::bigint) as held',
      [RESTORE_LOCK],
    );
    if (lock.rows[0]?.held !== true) throw new Refusal('another restore is running');
    if (((await environmentOf(client)) ?? null) !== manifest.mark) {
      throw new Refusal('the copy is of another environment than this database');
    }
    if (!(await isEmptyDatabase(client))) {
      throw new Refusal(
        'the database is not empty: a restore goes into a new one, after bootstrap',
      );
    }
    for (const store of STORES) {
      if (!(await isEmptyStore(stores[store]))) {
        throw new Refusal(`the store ${store} holds files: a restore goes into empty ones`);
      }
    }
    await checkSums(directory, copy);

    try {
      for (const store of STORES) await fillStore(join(directory, name, store), stores[store]);
      await restoreDump(env, inside, join(directory, name, DUMP));
    } catch (error) {
      for (const store of STORES) await emptyStore(stores[store]).catch(() => undefined);
      throw error;
    }
    await compareCounts(
      client,
      manifest.counts,
      '; the database and the stores are filled: make their volumes again before another run',
    );
    await giveConnect(client, target.database);
  });
  write(`copy ${name} restored: ${countsLine(manifest.counts)}`);
  write('next: migrate --keys, then verify, before web, app and worker start');
  write(`next: repeat every erasure carried out since ${manifest.taken}`);
  write(
    'next: look at the outbox and the queue: what waited at that moment is sent when worker starts',
  );
  write(NOT_IN_A_COPY);
}
