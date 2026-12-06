/**
 * `ops seed`: writes the invented organisation into the platform's database of a server, by hand, once and
 * after a reset (docs/slices/P0-07.md decision 6). The rows go in with the superuser's credentials on the
 * migrator's database (P-55); `seed()` refuses a database that is not marked for invented people, and one
 * that holds rows it did not write (P-56, P-57).
 *
 * The superuser's and the migrator's addresses must lead to the host `PLATFORM_DB_HOST` names and the
 * superuser's port, as the bootstrap's must; one that does not is refused before anything is sent.
 */
import { withDatabase } from '@platform/db/address';
import { seed } from '@platform/db/seed';

import {
  ADMIN,
  type Env,
  HOST,
  MIGRATOR,
  refuseElsewhere,
  required,
  requireAddress,
  targetOf,
} from './settings.ts';

export async function seedCommand(env: Env, write: (line: string) => void): Promise<void> {
  const settings = required(env, [ADMIN, MIGRATOR, HOST] as const);
  const adminUrl = settings[ADMIN];
  const migratorUrl = settings[MIGRATOR];
  requireAddress(ADMIN, adminUrl);
  requireAddress(MIGRATOR, migratorUrl);

  const target = targetOf(settings[HOST], adminUrl, migratorUrl);
  refuseElsewhere(ADMIN, adminUrl, target, { database: false });
  refuseElsewhere(MIGRATOR, migratorUrl, target, { database: true });
  // The address connected to is checked as the ones it is made from are.
  const inside = withDatabase(adminUrl, target.database);
  refuseElsewhere(ADMIN, inside, target, { database: true });

  const { inserted } = await seed({ adminUrl: inside });
  for (const [table, count] of Object.entries(inserted)) write(`inserted ${table} ${count}`);
  write('seed done');
}
