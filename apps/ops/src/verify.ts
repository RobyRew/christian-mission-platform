/**
 * `ops verify`: a read-only check of a server's database, as each role through its own address
 * (docs/slices/P0-07.md, the piece "apps/ops"). One line per check, its name, a colon, a space, then `ok` or
 * `failed`; no value is printed. Each check answers `ok` or `failed` and never throws past this file: a check
 * that cannot connect, or whose query fails, is `failed`.
 *
 * - mark: the mark stored for the database equals `PLATFORM_DB_ENVIRONMENT`, or is absent for production;
 * - ledger: the ledger of migrations equals the migrations beside the bundle, name and checksum;
 * - web_ro-person: `web_ro` is refused `select` on `person` with 42501;
 * - bypassrls: `app_rw` and `worker_rw` do not read past row security, `backup_ro` does;
 * - connect: each address logs in as its own role, and no role of the platform may connect to `postgres` or
 *   `template1`;
 * - lo_create: `PUBLIC` cannot execute `lo_create` in the platform's database.
 */
import { withDatabase } from '@platform/db/address';
import { type Client, withClient } from '@platform/db/client';
import { readMigrations } from '@platform/db/migrate';
import { environmentOf } from '@platform/db/seed';

import { codeOf } from './errors.ts';
import {
  ADMIN,
  type Env,
  ENVIRONMENT,
  HOST,
  markOf,
  MIGRATOR,
  refuseElsewhere,
  required,
  requireAddress,
  ROLE_ADDRESSES,
  SERVICE_ADDRESSES,
  targetOf,
  valueOf,
} from './settings.ts';

/** What every check is given. */
interface Context {
  mark: string | null;
  /** The superuser's address for the platform's database. */
  inside: string;
  /** The address of each role, by the role's name. */
  roles: ReadonlyMap<string, string>;
  migrationsDirectory: string;
}

type Check = (context: Context) => Promise<boolean>;

/** The SQLSTATE of a right refused (insufficient_privilege). */
const REFUSED = '42501';

function addressOf(context: Context, role: string): string {
  const url = context.roles.get(role);
  if (url === undefined) throw new Error(`no address for ${role}`);
  return url;
}

/** One row of a query run as a role, or nothing. */
async function rowAs<T extends Record<string, unknown>>(
  context: Context,
  role: string,
  text: string,
): Promise<T | undefined> {
  return withClient(addressOf(context, role), async (client) => {
    const result = await client.query<T>(text);
    return result.rows[0];
  });
}

const mark: Check = async (context) => {
  const stored = await withClient(context.inside, environmentOf);
  return context.mark === null ? stored === undefined : stored === context.mark;
};

const ledger: Check = async (context) => {
  const bundled = readMigrations(context.migrationsDirectory);
  if (bundled.length === 0) return false;
  const rows = await withClient(addressOf(context, 'migrator'), async (client) => {
    const result = await client.query<{ name: string; checksum: string }>(
      'select name, checksum from schema_migration order by name',
    );
    return result.rows;
  });
  return (
    rows.length === bundled.length &&
    rows.every(
      (row, index) => row.name === bundled[index]?.name && row.checksum === bundled[index].checksum,
    )
  );
};

const webPerson: Check = async (context) => {
  try {
    // A right is checked when the statement starts, before any row is read: no row comes back either way.
    await withClient(addressOf(context, 'web_ro'), async (client) => {
      await client.query('select 1 from person limit 0');
    });
    return false;
  } catch (error) {
    // A connection that fails carries another code, or none.
    return codeOf(error) === REFUSED;
  }
};

/** Whether each role reads past row security: only the backup does. */
const BYPASSES: readonly (readonly [string, boolean])[] = [
  ['app_rw', false],
  ['worker_rw', false],
  ['backup_ro', true],
];

/**
 * Whether every named role is there and reads past row security exactly when it must. `pg_roles` is read
 * by any role, so the client may be any session of the cluster. Exported so that its test asks it about a
 * role made for that test and changes no role of the platform ("After the review: part 1", 18).
 */
export async function rowSecurityAsExpected(
  client: Client,
  expected: readonly (readonly [string, boolean])[],
): Promise<boolean> {
  const result = await client.query<{ rolname: string; rolbypassrls: boolean }>(
    'select rolname, rolbypassrls from pg_roles where rolname = any($1::text[])',
    [expected.map(([role]) => role)],
  );
  const found = new Map(result.rows.map((row) => [row.rolname, row.rolbypassrls]));
  return expected.every(([role, bypasses]) => found.get(role) === bypasses);
}

// Read through the superuser's session: that each address logs in as its own role is the check `connect`.
const bypassRls: Check = (context) =>
  withClient(context.inside, (client) => rowSecurityAsExpected(client, BYPASSES));

const connect: Check = async (context) => {
  for (const [, role] of ROLE_ADDRESSES) {
    const row = await rowAs<{ rolname: string; postgres: boolean; template1: boolean }>(
      context,
      role,
      `select current_user as rolname,
              has_database_privilege(current_user, 'postgres', 'connect') as postgres,
              has_database_privilege(current_user, 'template1', 'connect') as template1`,
    );
    if (row?.rolname !== role || row.postgres || row.template1) return false;
  }
  return true;
};

const loCreate: Check = async (context) => {
  const row = await rowAs<{ granted: boolean }>(
    context,
    'migrator',
    `select has_function_privilege('public', 'pg_catalog.lo_create(oid)', 'execute') as granted`,
  );
  return row?.granted === false;
};

/** The checks, in the order their lines are printed. */
const CHECKS: readonly (readonly [string, Check])[] = [
  ['mark', mark],
  ['ledger', ledger],
  ['web_ro-person', webPerson],
  ['bypassrls', bypassRls],
  ['connect', connect],
  ['lo_create', loCreate],
];

async function answer(check: Check, context: Context): Promise<boolean> {
  try {
    return await check(context);
  } catch {
    return false;
  }
}

/** Runs every check and answers whether all are `ok`. */
export async function verifyCommand(
  env: Env,
  migrationsDirectory: string,
  write: (line: string) => void,
): Promise<boolean> {
  const services = Object.values(SERVICE_ADDRESSES);
  required(env, [ADMIN, MIGRATOR, ...services, ENVIRONMENT, HOST]);
  // Every setting read below is set: `required` has refused the run otherwise.
  const get = (name: string): string => valueOf(env, name) ?? '';
  const environmentMark = markOf(env);
  const adminUrl = get(ADMIN);
  for (const name of [ADMIN, MIGRATOR, ...services]) requireAddress(name, get(name));

  const target = targetOf(get(HOST), adminUrl, get(MIGRATOR));
  refuseElsewhere(ADMIN, adminUrl, target, { database: false });
  for (const [name] of ROLE_ADDRESSES) refuseElsewhere(name, get(name), target, { database: true });
  const inside = withDatabase(adminUrl, target.database);
  refuseElsewhere(ADMIN, inside, target, { database: true });

  const context: Context = {
    mark: environmentMark,
    inside,
    roles: new Map(ROLE_ADDRESSES.map(([name, role]) => [role, get(name)])),
    migrationsDirectory,
  };
  let all = true;
  for (const [name, check] of CHECKS) {
    const ok = await answer(check, context);
    all &&= ok;
    write(`${name}: ${ok ? 'ok' : 'failed'}`);
  }
  return all;
}
