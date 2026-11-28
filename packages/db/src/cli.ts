/**
 * The steps that act as the owner of the schema, as commands.
 *
 *   node packages/db/src/cli.ts migrate
 *
 * The migration step (docs/slices/P0-03a.md): it reads DATABASE_MIGRATOR_URL, applies the migrations of
 * this package and exits 0, or says in one line what stopped it and exits 1.
 *
 *   node packages/db/src/cli.ts c3-keys
 *
 * The key step (docs/slices/P0-10.md, decision 13): with DATABASE_MIGRATOR_URL, C3_MASTER_KEY and
 * C3_MASTER_KEY_ID, it adds a data key for each kind of sensitive data that has none and prints each kind
 * with the id of its new key, never key material. Run again, it adds none.
 */
import { fileURLToPath } from 'node:url';

import { SettingsError } from '@platform/core/settings';

import { createKeys, loadMasterKey } from './c3/core.ts';
import { withClient } from './client.ts';
import { migrate, MigrationError, readMigrations } from './migrate.ts';

/** The directory of the platform's migrations. */
export const MIGRATIONS_DIRECTORY = fileURLToPath(new URL('../migrations/', import.meta.url));

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function complain(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** Adds the data keys that are missing and prints each kind with the id of its new key. */
async function keys(connectionString: string): Promise<number> {
  try {
    const master = loadMasterKey(process.env);
    const created = await withClient(connectionString, (client) => createKeys(client, master));
    for (const { kind, id } of created) say(`${kind} ${id}`);
    say(`${String(created.length)} added`);
    return 0;
  } catch (error) {
    // A setting at fault is named; nothing of a key is ever written.
    complain(
      error instanceof SettingsError
        ? `invalid settings: ${error.settings.join(', ')}`
        : error instanceof Error
          ? error.name
          : 'the key step failed',
    );
    return 1;
  }
}

export async function main(argv: readonly string[]): Promise<number> {
  const [command] = argv;
  if (argv.length !== 1 || (command !== 'migrate' && command !== 'c3-keys')) {
    complain('usage: node packages/db/src/cli.ts migrate | c3-keys');
    return 2;
  }
  const connectionString = process.env['DATABASE_MIGRATOR_URL'];
  if (connectionString === undefined || connectionString === '') {
    complain('DATABASE_MIGRATOR_URL is not set');
    return 1;
  }
  if (command === 'c3-keys') return keys(connectionString);
  try {
    const { applied, already } = await migrate({
      connectionString,
      migrations: readMigrations(MIGRATIONS_DIRECTORY),
      log: say,
    });
    say(`${String(applied.length)} applied, ${String(already.length)} applied before`);
    return 0;
  } catch (error) {
    complain(
      error instanceof MigrationError
        ? `migration ${error.code}: ${error.message}`
        : error instanceof Error
          ? error.message
          : String(error),
    );
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
