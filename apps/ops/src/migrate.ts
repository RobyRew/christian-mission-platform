/**
 * `ops migrate [--keys] [--wait <seconds>]`: the migration step (docs/slices/P0-07.md decisions 4 and 7),
 * as `packages/db/src/cli.ts migrate` and `c3-keys` do it, with the SQL files the image holds beside the
 * bundle.
 *
 * With `--keys` it then adds a data key for each kind of sensitive data that has none and prints each kind
 * with the id of its new key, never key material. Without `C3_MASTER_KEY` it says so and adds none, until
 * P1-12 makes the setting required on servers.
 */
import { createKeys, loadMasterKey, type MasterKey } from '@platform/db/c3/core';
import { withClient } from '@platform/db/client';
import { migrate, readMigrations } from '@platform/db/migrate';
import { SettingsError } from '@platform/core/settings';

import {
  type Env,
  MIGRATOR,
  Refusal,
  required,
  requireAddress,
  SettingFault,
  valueOf,
} from './settings.ts';
import { firstConnection } from './wait.ts';

const MASTER_KEY = 'C3_MASTER_KEY';

export interface MigrateArguments {
  keys: boolean;
  wait: number;
  migrationsDirectory: string;
}

/** The master key, read before anything connects; nothing when `C3_MASTER_KEY` is not set. */
function masterKeyOf(env: Env): MasterKey | undefined {
  if (valueOf(env, MASTER_KEY) === undefined) return undefined;
  try {
    return loadMasterKey(env);
  } catch (error) {
    // The settings at fault are named; nothing of the key is written.
    if (error instanceof SettingsError) {
      throw new SettingFault(`out of form: ${error.settings.join(', ')}`);
    }
    throw error;
  }
}

export async function migrateCommand(
  env: Env,
  options: MigrateArguments,
  write: (line: string) => void,
): Promise<void> {
  const url = required(env, [MIGRATOR] as const)[MIGRATOR];
  requireAddress(MIGRATOR, url);
  const master = options.keys ? masterKeyOf(env) : undefined;

  const migrations = readMigrations(options.migrationsDirectory);
  // An image whose bundle holds no migration would leave the services an empty database.
  if (migrations.length === 0) throw new Refusal('no migration found beside the bundle');

  await firstConnection(url, options.wait);
  const { applied, already } = await migrate({ connectionString: url, migrations, log: write });
  write(`${String(applied.length)} applied, ${String(already.length)} applied before`);

  if (!options.keys) return;
  if (master === undefined) {
    write('no master key: keys skipped');
    return;
  }
  const created = await withClient(url, (client) => createKeys(client, master));
  for (const { kind, id } of created) write(`key added: ${kind} ${id}`);
  write(`${String(created.length)} keys added`);
}
