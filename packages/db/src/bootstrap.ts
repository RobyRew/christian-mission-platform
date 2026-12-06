/**
 * What only a superuser does for the platform: the roles, which belong to the whole cluster, the platform's
 * database, its mark and the rights taken away from every role in it (docs/slices/P0-07.md decision 5).
 *
 * Two callers give this one body their own check of an address and their own mark: the bootstrap of a
 * development machine and of CI (tools/db/local.ts), which acts only on a server of the machine it runs on
 * (docs/slices/P0-03b.md P-47), and a server's bootstrap (P0-07), which acts only on its own database host.
 * One body and not a copy, so that a fork of the repository keeps both and a change reaches both.
 */
import { databaseOf, passwordOf, withDatabase } from './address.ts';
import { type Client, withClient } from './client.ts';
import { createDatabase } from './database.ts';
import { scramVerifier } from './scram.ts';
import { secureDatabase } from './secure.ts';

/** The role that owns the schema and runs the migrations (docs/plan/03-data-and-permissions.md §3). */
const MIGRATOR = 'migrator';

/**
 * The roles the services and the backup connect as, and the setting that holds the address of each
 * (docs/slices/P0-02a.md). Their rights inside the database are given by the migrations.
 */
export const SERVICE_ROLES = {
  web_ro: 'DATABASE_WEB_URL',
  app_rw: 'DATABASE_APP_URL',
  worker_rw: 'DATABASE_WORKER_URL',
  backup_ro: 'DATABASE_BACKUP_URL',
} as const;

export type ServiceRole = keyof typeof SERVICE_ROLES;

/** The one role that reads past row security: backups read everything. */
const BYPASSES_ROW_SECURITY: ServiceRole = 'backup_ro';

/**
 * The database setting that says which environment a database is (docs/slices/P0-03b.md P-56). The seed
 * reads the value stored for the whole database (packages/db/src/seed/seed.ts).
 */
const MARK_SETTING = 'platform.environment';

/** A password as the stored form is computed for: printable ASCII, no space (scram.ts). */
const PLAIN_PASSWORD = /^[\x21-\x7e]+$/;

/**
 * Makes sure a role is there, may log in, has exactly these rights and this password. The password is
 * given in the form the server stores, so the statement holds that form and not the password.
 */
export async function ensureRole(
  client: Client,
  role: string,
  rights: { bypassRowSecurity: boolean },
  password: string,
): Promise<void> {
  if (!PLAIN_PASSWORD.test(password)) {
    throw new Error(`The password of ${role} holds a space or a character outside printable ASCII`);
  }
  const name = client.escapeIdentifier(role);
  const known = await client.query('select 1 from pg_roles where rolname = $1', [role]);
  if (known.rowCount === 0) await client.query(`create role ${name}`);
  await client.query(
    `alter role ${name} with login nocreaterole nosuperuser nocreatedb noreplication ${
      rights.bypassRowSecurity ? 'bypassrls' : 'nobypassrls'
    } password ${client.escapeLiteral(scramVerifier(password))}`,
  );
}

export interface BootstrapOptions {
  /** The superuser's address. */
  adminUrl: string;
  /** The address of the migration step: its password becomes the role's, its database is created. */
  migratorUrl: string;
  /** The address of each service's role: its password becomes the role's. A role left out is left alone. */
  serviceUrls?: Partial<Record<ServiceRole, string>> | undefined;
  /**
   * The mark written on the database at every run. `null` writes none, and a database that already carries
   * a mark of any value is then refused before any role is changed: a production database is marked by
   * nothing, and a database that carries a mark was made for something else (staging holds invented people,
   * 02 §11).
   */
  mark: string | null;
  /**
   * Called with every address given here, and with the superuser's address for the platform's database,
   * before anything is sent anywhere, with a phrase that says which address it is. It throws to refuse.
   */
  checkAddress: (url: string, what: string) => void;
}

/**
 * The key of the advisory lock a bootstrap holds from its first statement to its last, the ones it sends
 * into the platform's database included. Two bootstraps at once would change the same roles of the cluster,
 * create the same database and take the same rights away in it, and the server refuses the second writer of
 * one row ("tuple concurrently updated"). The lock belongs to the database the superuser's address names, so
 * it puts in turn the bootstraps that go through one address. The number has no meaning; it only has to be
 * the same in every run.
 */
const BOOTSTRAP_LOCK = '4823190119';

/** What a bootstrap needs, read from its options and refused when it is not all there. */
export interface BootstrapPlan {
  mark: string | null;
  /** The password of `migrator`. */
  password: string;
  /** The platform's database. */
  database: string;
  /** The superuser's address for that database. */
  inside: string;
  /** The password of each service's role that is to be made sure of. */
  services: [ServiceRole, string][];
}

/**
 * Everything a bootstrap refuses before anything is sent anywhere. A caller that drops the database first
 * (the local `reset`) asks it before the drop: a reset that dropped first and was refused afterwards would
 * leave no database, and the same refusal would meet every later run.
 */
export function planBootstrap(options: BootstrapOptions): BootstrapPlan {
  // An empty mark would be stored as a setting the seed reads as no mark at all.
  if (options.mark === '') throw new Error('The mark of the bootstrap is empty: give one or null');
  options.checkAddress(options.adminUrl, 'The address of the superuser');
  options.checkAddress(options.migratorUrl, 'The address of the migration step');
  const password = passwordOf(options.migratorUrl);
  if (password === undefined)
    throw new Error('The address of the migration step holds no password');
  const database = databaseOf(options.migratorUrl);
  if (database === '') throw new Error('The address of the migration step names no database');
  // The address connected to for the platform's database is checked as the one it was made from is.
  const inside = withDatabase(options.adminUrl, database);
  options.checkAddress(inside, 'The address of the superuser');
  const services: [ServiceRole, string][] = [];
  for (const role of Object.keys(SERVICE_ROLES) as ServiceRole[]) {
    const address = options.serviceUrls?.[role];
    if (address === undefined) continue;
    options.checkAddress(address, `The address of ${role}`);
    const servicePassword = passwordOf(address);
    if (servicePassword === undefined) throw new Error(`The address of ${role} holds no password`);
    services.push([role, servicePassword]);
  }
  return { mark: options.mark, password, database, inside, services };
}

/**
 * Whether the database carries a mark: an entry of the setting, whatever its value, in the row of
 * `pg_db_role_setting` for that database and for no particular role.
 */
async function carriesMark(client: Client, database: string): Promise<boolean> {
  const result = await client.query<{ setconfig: string[] | null }>(
    `select s.setconfig
       from pg_db_role_setting s
       join pg_database d on d.oid = s.setdatabase
      where s.setrole = 0
        and d.datname = $1`,
    [database],
  );
  const prefix = `${MARK_SETTING}=`;
  return result.rows.some((row) => row.setconfig?.some((each) => each.startsWith(prefix)) === true);
}

/**
 * What only a superuser can do, and nothing else: the roles, which belong to the whole cluster, and the
 * database. Everything inside the database is a migration. `migrator` may log in and nothing more: it owns
 * the schema and creates no role. Running it again changes nothing but the passwords' stored forms.
 */
export async function bootstrap(options: BootstrapOptions): Promise<void> {
  const { mark, password, database, inside, services } = planBootstrap(options);

  await withClient(options.adminUrl, async (client) => {
    // Held by the session: it goes when this connection is closed, whatever happened.
    await client.query('select pg_advisory_lock($1)', [BOOTSTRAP_LOCK]);
    if (mark === null) {
      // Read inside the lock, so that no other bootstrap marks it between this read and the next step, and
      // before anything is changed: the roles belong to the whole cluster, and a staging deployment still
      // on it would lose its logins to a refused run (docs/slices/P0-07.md, "After the review: part 1",
      // 21). A database that is not there yet carries no mark. The refusal names the kind of database and
      // not the mark it carries.
      if (await carriesMark(client, database)) {
        throw new Error(
          'The database carries a mark: a bootstrap that writes none refuses a database that carries one',
        );
      }
    }
    await ensureRole(client, MIGRATOR, { bypassRowSecurity: false }, password);
    for (const [role, servicePassword] of services) {
      await ensureRole(
        client,
        role,
        { bypassRowSecurity: role === BYPASSES_ROW_SECURITY },
        servicePassword,
      );
    }
    // The databases every cluster starts with let every role connect and make temporary objects. No role of
    // the platform has business there.
    await client.query('revoke all on database postgres, template1 from public');
    const existing = await client.query('select 1 from pg_database where datname = $1', [database]);
    if (existing.rowCount === 0) await createDatabase(client, database, MIGRATOR);
    if (mark !== null) {
      // Written on every run, so that a database made before the mark existed is marked by the next
      // bootstrap.
      await client.query(
        `alter database ${client.escapeIdentifier(database)} set ${MARK_SETTING} = ${client.escapeLiteral(mark)}`,
      );
    }
    // On a connection of its own, since it is another database; inside the lock, which this one holds.
    await withClient(inside, secureDatabase);
  });
}
