/**
 * `ops bootstrap [--wait <seconds>]`: the server's bootstrap (docs/slices/P0-07.md decisions 4 and 5), the
 * second caller of `bootstrap()` of @platform/db with the server's check of an address and its mark.
 *
 * Every address must name the host `PLATFORM_DB_HOST` names and the port of the superuser's address, and
 * every address but the superuser's the migrator's database; one that does not is refused before anything
 * is sent anywhere. The mark is `staging`, or none for production, where a database that carries any mark
 * is refused.
 */
import {
  bootstrap,
  type BootstrapOptions,
  planBootstrap,
  SERVICE_ROLES,
  type ServiceRole,
} from '@platform/db/bootstrap';

import {
  ADMIN,
  type Env,
  ENVIRONMENT,
  HOST,
  markOf,
  MIGRATOR,
  placeOf,
  Refusal,
  refuseElsewhere,
  required,
  requireAddress,
  requirePassword,
  targetOf,
  valueOf,
} from './settings.ts';
import { firstConnection } from './wait.ts';

export async function bootstrapCommand(
  env: Env,
  wait: number,
  write: (line: string) => void,
): Promise<void> {
  const settings = required(env, [ADMIN, MIGRATOR, ENVIRONMENT, HOST] as const);
  const mark = markOf(env);
  const adminUrl = settings[ADMIN];
  const migratorUrl = settings[MIGRATOR];
  requireAddress(ADMIN, adminUrl);
  requireAddress(MIGRATOR, migratorUrl);
  requirePassword(MIGRATOR, migratorUrl);
  // A service's address left out leaves its role as it is (bootstrap.ts); the compose file gives all four.
  const serviceUrls: Partial<Record<ServiceRole, string>> = {};
  const services: [string, string][] = [];
  for (const [role, name] of Object.entries(SERVICE_ROLES) as [ServiceRole, string][]) {
    const url = valueOf(env, name);
    if (url === undefined) continue;
    requireAddress(name, url);
    requirePassword(name, url);
    serviceUrls[role] = url;
    services.push([name, url]);
  }

  const target = targetOf(settings[HOST], adminUrl, migratorUrl);
  refuseElsewhere(ADMIN, adminUrl, target, { database: false });
  refuseElsewhere(MIGRATOR, migratorUrl, target, { database: true });
  for (const [name, url] of services) refuseElsewhere(name, url, target, { database: true });

  const options: BootstrapOptions = {
    adminUrl,
    migratorUrl,
    serviceUrls,
    mark,
    // The second guard: bootstrap() calls it with every address it is given and with the superuser's address
    // for the platform's database, before it connects anywhere.
    checkAddress: (url, what) => {
      const place = placeOf(url);
      if (place.host !== target.host || place.port !== target.port) {
        throw new Refusal(`${what} names another host than ${HOST} or another port than ${ADMIN}`);
      }
    },
  };
  // Everything bootstrap() refuses without a connection is refused before the wait connects.
  planBootstrap(options);
  await firstConnection(adminUrl, wait);
  await bootstrap(options);
  write(`bootstrap done: mark ${mark ?? 'none'}`);
}
