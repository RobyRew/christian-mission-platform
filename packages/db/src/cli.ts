/**
 * The migration step as a command (docs/slices/P0-03a.md):
 *
 *   node packages/db/src/cli.ts migrate
 *
 * It reads DATABASE_MIGRATOR_URL, applies the migrations of this package and exits 0, or says in one line
 * what stopped it and exits 1.
 */
import { fileURLToPath } from 'node:url';

import { migrate, MigrationError, readMigrations } from './migrate.ts';

/** The directory of the platform's migrations. */
export const MIGRATIONS_DIRECTORY = fileURLToPath(new URL('../migrations/', import.meta.url));

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function complain(line: string): void {
  process.stderr.write(`${line}\n`);
}

export async function main(argv: readonly string[]): Promise<number> {
  if (argv.length !== 1 || argv[0] !== 'migrate') {
    complain('usage: node packages/db/src/cli.ts migrate');
    return 2;
  }
  const connectionString = process.env['DATABASE_MIGRATOR_URL'];
  if (connectionString === undefined || connectionString === '') {
    complain('DATABASE_MIGRATOR_URL is not set');
    return 1;
  }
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
