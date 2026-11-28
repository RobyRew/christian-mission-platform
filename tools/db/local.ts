/**
 * The PostgreSQL server of a development machine (docs/slices/P0-03a.md): a cluster of the project's own,
 * created, started, stopped and prepared by these steps.
 *
 *   node tools/db/local.ts <init|start|stop|status|bootstrap|migrate|reset|seed|setup>
 *
 * Each step is an npm script of the root: `npm run db:setup` goes from nothing to a database filled with the
 * invented demo organisation (docs/slices/P0-03b.md).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  addressProblem,
  databaseOf,
  isLocalAddress,
  passwordOf,
  withDatabase,
} from '../../packages/db/src/address.ts';
import { type Client, withClient } from '../../packages/db/src/client.ts';
import { createDatabase } from '../../packages/db/src/database.ts';
import { migrate, type MigrationFile, readMigrations } from '../../packages/db/src/migrate.ts';
import { type SeedData } from '../../packages/db/src/seed/data.ts';
import { seed, type SeedResult } from '../../packages/db/src/seed/seed.ts';
import { secureDatabase } from '../../packages/db/src/secure.ts';
import { scramVerifier } from './scram.ts';

export { isLocalAddress, withDatabase };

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
/** The superuser of the local cluster. It is reached over the socket only. */
const SUPERUSER = 'postgres';
/** The database of the platform. */
const DATABASE = 'platform';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MIGRATIONS_DIRECTORY = join(ROOT, 'packages/db/migrations');

/** An absolute path of letters, digits and the few marks a path needs. */
const SAFE_PATH = /^\/[A-Za-z0-9._@+/-]+$/;

export interface LocalSettings {
  /** The cluster's directory. */
  data: string;
  /** The directory of PostgreSQL's programs. */
  bin: string;
  port: number;
  /** The file the addresses are written to. */
  envFile: string;
}

export function localSettings(
  env: Readonly<Record<string, string | undefined>> = process.env,
): LocalSettings {
  const port = Number(env['PLATFORM_PGPORT'] ?? '5440');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error('PLATFORM_PGPORT is not a port between 1024 and 65535');
  }
  const data = env['PLATFORM_PGDATA'] ?? '/opt/homebrew/var/mission-platform-postgres';
  const bin = env['PLATFORM_PGBIN'] ?? '/opt/homebrew/opt/postgresql@19/bin';
  // pg_ctl starts the server through a shell, with the data directory in its command line, and the directory
  // is also written into an address. So a path here holds what a path needs and nothing a shell or an
  // address reads as more: no space, quote, dollar sign, comma or the like.
  for (const [name, path] of [
    ['PLATFORM_PGDATA', data],
    ['PLATFORM_PGBIN', bin],
  ] as const) {
    if (!SAFE_PATH.test(path)) {
      throw new Error(
        `${name} is not an absolute path of letters, digits and the characters . _ @ + - /`,
      );
    }
  }
  return { data, bin, port, envFile: join(ROOT, '.env') };
}

// --- the settings file ----------------------------------------------------------------------------------

/**
 * The text of a settings file with the entries it lacks added at its end, one `NAME=value` to a line. A line
 * that is there stays as it is, and a name that is there is not written again.
 */
export function mergeEnv(existing: string, entries: Readonly<Record<string, string>>): string {
  const present = new Set<string>();
  for (const line of existing.split('\n')) {
    const name = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
    if (name !== undefined) present.add(name);
  }
  const added = Object.entries(entries)
    .filter(([name]) => !present.has(name))
    .map(([name, value]) => `${name}=${value}`);
  if (added.length === 0) return existing;
  const head = existing === '' || existing.endsWith('\n') ? existing : `${existing}\n`;
  return `${head}${added.join('\n')}\n`;
}

/** Adds the entries a settings file lacks, creating it if need be, and leaves it readable by its owner only. */
export function writeEnvFile(path: string, entries: Readonly<Record<string, string>>): void {
  // A file that is there is narrowed first: the mode given to a write counts only when it creates the file.
  if (existsSync(path)) chmodSync(path, 0o600);
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : '';
  writeFileSync(path, mergeEnv(existing, entries), { mode: 0o600 });
}

// --- the server -----------------------------------------------------------------------------------------

function program(settings: LocalSettings, name: string): string {
  const path = join(settings.bin, name);
  if (!existsSync(path)) {
    throw new Error(`${path} does not exist: install PostgreSQL 19 or set PLATFORM_PGBIN`);
  }
  return path;
}

/**
 * The environment PostgreSQL's programs are run with. On macOS the server refuses to start when the locale of
 * its environment is not one the system knows ("postmaster became multithreaded during startup"), which is
 * the case in a shell that sets none. `C` is known everywhere; the cluster's own locale is set by `init`.
 */
const SERVER_ENVIRONMENT = { ...process.env, LC_ALL: 'C' };

function hasCluster(settings: LocalSettings): boolean {
  return existsSync(join(settings.data, 'PG_VERSION'));
}

function isRunning(settings: LocalSettings): boolean {
  if (!hasCluster(settings)) return false;
  const status = spawnSync(program(settings, 'pg_ctl'), ['--pgdata', settings.data, 'status'], {
    stdio: 'ignore',
  });
  return status.status === 0;
}

/** The superuser's address: over the socket, which only the owner of the data directory can reach. */
function adminAddress(settings: LocalSettings): string {
  return `postgres:///postgres?host=${settings.data}&port=${String(settings.port)}&user=${SUPERUSER}`;
}

function init(settings: LocalSettings): string {
  let done = 'the cluster is there already';
  if (!hasCluster(settings)) {
    mkdirSync(settings.data, { recursive: true, mode: 0o700 });
    execFileSync(
      program(settings, 'initdb'),
      [
        '--pgdata',
        settings.data,
        '--username',
        SUPERUSER,
        // Whoever can reach the socket is the owner of the data directory; anyone else needs a password.
        '--auth-local',
        'trust',
        '--auth-host',
        'scram-sha-256',
        '--encoding',
        'UTF8',
        // The built-in locale sorts the same on every machine, whatever locales the system has.
        '--locale-provider',
        'builtin',
        '--builtin-locale',
        'C.UTF-8',
        '--locale',
        'C',
      ],
      { stdio: ['ignore', 'ignore', 'inherit'], env: SERVER_ENVIRONMENT },
    );
    done = 'cluster created';
  }
  const address = (role: string): string =>
    `postgres://${role}:${randomBytes(24).toString('hex')}@127.0.0.1:${String(settings.port)}/${DATABASE}`;
  writeEnvFile(settings.envFile, {
    DATABASE_ADMIN_URL: adminAddress(settings),
    DATABASE_MIGRATOR_URL: address(MIGRATOR),
    ...Object.fromEntries(
      Object.entries(SERVICE_ROLES).map(([role, name]) => [name, address(role)]),
    ),
  });
  return done;
}

function start(settings: LocalSettings): string {
  if (!hasCluster(settings)) throw new Error('There is no cluster yet: run npm run db:init');
  if (isRunning(settings)) return 'the server runs already';
  // pg_ctl leaves the server running behind it; with its output on a pipe this call would wait for the
  // server to end. The server's own messages go to the log file.
  execFileSync(
    program(settings, 'pg_ctl'),
    [
      '--pgdata',
      settings.data,
      '--log',
      join(settings.data, 'server.log'),
      '--wait',
      '--options',
      `-p ${String(settings.port)} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${settings.data}`,
      'start',
    ],
    { stdio: 'ignore', env: SERVER_ENVIRONMENT },
  );
  return 'server started';
}

function stop(settings: LocalSettings): string {
  if (!isRunning(settings)) return 'the server is stopped already';
  execFileSync(
    program(settings, 'pg_ctl'),
    ['--pgdata', settings.data, '--mode', 'fast', '--wait', 'stop'],
    { stdio: 'ignore' },
  );
  return 'server stopped';
}

// --- the database ---------------------------------------------------------------------------------------

/**
 * The marks this repository's bootstrap writes on a database (docs/slices/P0-03b.md P-56): a development
 * machine's, or a CI job's. The seed writes only to a marked database. A server's bootstrap marks staging
 * (P0-07); production is marked by nothing.
 */
export const DATABASE_ENVIRONMENTS = ['development', 'ci'] as const;

export type DatabaseEnvironment = (typeof DATABASE_ENVIRONMENTS)[number];

function isDatabaseEnvironment(value: string): value is DatabaseEnvironment {
  return (DATABASE_ENVIRONMENTS as readonly string[]).includes(value);
}

/** Why a value is not a mark this bootstrap writes, and where the mark of staging comes from. */
function environmentRefusal(what: string, value: string): string {
  const staging =
    value === 'staging' ? "; a server's bootstrap marks staging (P0-07), this one does not" : '';
  return `${what} is ${JSON.stringify(value)}: it is development or ci${staging}`;
}

/**
 * The mark of the database from `PLATFORM_DB_ENVIRONMENT`: `development` when the setting is unset or empty.
 * The value is matched exactly, so `CI` or a value with a space is refused.
 */
export function databaseEnvironment(
  env: Readonly<Record<string, string | undefined>> = process.env,
): DatabaseEnvironment {
  const value = env['PLATFORM_DB_ENVIRONMENT'];
  if (value === undefined || value === '') return 'development';
  if (!isDatabaseEnvironment(value)) {
    throw new Error(environmentRefusal('PLATFORM_DB_ENVIRONMENT', value));
  }
  return value;
}

export interface BootstrapOptions {
  /** The superuser's address. */
  adminUrl: string;
  /** The address of the migration step: its password becomes the role's, its database is created. */
  migratorUrl: string;
  /** The address of each service's role: its password becomes the role's. A role left out is left alone. */
  serviceUrls?: Partial<Record<ServiceRole, string>> | undefined;
  /** The mark written on the database; `development` when left out. */
  environment?: DatabaseEnvironment | undefined;
}

/**
 * The steps here act as the superuser of a development machine or of a CI job. An address that leads
 * anywhere else is refused before anything is sent to it; a server gets its roles and its database from its
 * own provisioning.
 */
function requireLocal(url: string, what: string): void {
  // An address the driver cannot read is said to be that, in words that hold no part of it.
  const problem = addressProblem(url);
  if (problem !== undefined) throw new Error(`${what} cannot be read: ${problem}`);
  if (!isLocalAddress(url)) {
    throw new Error(`${what} does not lead to this machine: the step is refused`);
  }
}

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

/**
 * The superuser's address for another database of the same server. It is checked as the address it was made
 * from is: it is the one connected to.
 */
function localDatabase(adminUrl: string, database: string): string {
  const address = withDatabase(adminUrl, database);
  requireLocal(address, 'The address of the superuser');
  return address;
}

/**
 * The key of the advisory lock a bootstrap holds from its first statement to its last, the ones it sends
 * into the platform's database included. Two bootstraps at once would change the same roles of the cluster,
 * create the same database and take the same rights away in it, and the server refuses the second writer of
 * one row ("tuple concurrently updated"). The lock belongs to the database the superuser's address names, so
 * it puts in turn the bootstraps that go through one address, as the steps of this repository do. The number
 * has no meaning; it only has to be the same in every run.
 */
const BOOTSTRAP_LOCK = '4823190119';

/** What a bootstrap needs, read from its options and refused here when it is not all there. */
interface BootstrapPlan {
  environment: DatabaseEnvironment;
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
 * Everything a bootstrap refuses, before anything is sent anywhere. `reset` asks it before it drops the
 * database: a reset that dropped first and was refused afterwards would leave no database, and the same
 * refusal would meet every later run.
 */
function planBootstrap(options: BootstrapOptions): BootstrapPlan {
  const environment = options.environment ?? 'development';
  // The type keeps other values out of the code of this repository; a value from elsewhere is checked here.
  if (!isDatabaseEnvironment(environment)) {
    throw new Error(environmentRefusal('The environment of the bootstrap', environment));
  }
  requireLocal(options.adminUrl, 'The address of the superuser');
  const password = passwordOf(options.migratorUrl);
  if (password === undefined)
    throw new Error('The address of the migration step holds no password');
  const database = databaseOf(options.migratorUrl);
  if (database === '') throw new Error('The address of the migration step names no database');
  const inside = localDatabase(options.adminUrl, database);
  const services: [ServiceRole, string][] = [];
  for (const role of Object.keys(SERVICE_ROLES) as ServiceRole[]) {
    const address = options.serviceUrls?.[role];
    if (address === undefined) continue;
    const servicePassword = passwordOf(address);
    if (servicePassword === undefined) throw new Error(`The address of ${role} holds no password`);
    services.push([role, servicePassword]);
  }
  return { environment, password, database, inside, services };
}

/**
 * What only a superuser can do, and nothing else: the roles, which belong to the whole cluster, and the
 * database. Everything inside the database is a migration. `migrator` may log in and nothing more: it owns
 * the schema and creates no role.
 */
export async function bootstrap(options: BootstrapOptions): Promise<void> {
  const { environment, password, database, inside, services } = planBootstrap(options);

  await withClient(options.adminUrl, async (client) => {
    // Held by the session: it goes when this connection is closed, whatever happened.
    await client.query('select pg_advisory_lock($1)', [BOOTSTRAP_LOCK]);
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
    // Written on every run, so that a database made before the mark existed is marked by the next bootstrap.
    // The seed reads this stored value (packages/db/src/seed/seed.ts).
    await client.query(
      `alter database ${client.escapeIdentifier(database)} set platform.environment = ${client.escapeLiteral(environment)}`,
    );
    // On a connection of its own, since it is another database; inside the lock, which this one holds.
    await withClient(inside, secureDatabase);
  });
}

export interface ResetOptions extends BootstrapOptions {
  migrations: readonly MigrationFile[];
}

/** Drops the database, creates it again and migrates it. Only on this machine. */
export async function reset(options: ResetOptions): Promise<void> {
  // Both addresses: the database is dropped through the superuser's.
  requireLocal(options.migratorUrl, 'The address of the migration step');
  // Whatever the bootstrap would refuse is refused now, while the database is still there.
  const { database } = planBootstrap(options);
  await withClient(options.adminUrl, async (client) => {
    await client.query(`drop database if exists ${client.escapeIdentifier(database)} with (force)`);
  });
  await bootstrap(options);
  await migrate({ connectionString: options.migratorUrl, migrations: options.migrations });
}

export interface SeedLocalOptions {
  /** The superuser's address. */
  adminUrl: string;
  /** The address of the migration step: its database is the one seeded. */
  migratorUrl: string;
  /** The rows to write; the demo organisation when left out. */
  data?: SeedData | undefined;
}

/**
 * Fills the platform's database of this machine with the invented demo organisation. Only on this machine:
 * the superuser's address is refused before anything is sent to it when it leads elsewhere (P-58).
 */
export async function seedLocal(options: SeedLocalOptions): Promise<SeedResult> {
  requireLocal(options.adminUrl, 'The address of the superuser');
  const database = databaseOf(options.migratorUrl);
  if (database === '') throw new Error('The address of the migration step names no database');
  return seed({ adminUrl: localDatabase(options.adminUrl, database), data: options.data });
}

// --- the command ----------------------------------------------------------------------------------------

const STEPS = [
  'init',
  'start',
  'stop',
  'status',
  'bootstrap',
  'migrate',
  'reset',
  'seed',
  'setup',
] as const;
type Step = (typeof STEPS)[number];

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set: run npm run db:init`);
  }
  return value;
}

/** Reads the settings file into the environment, where a name is not set there already. */
function readEnvFile(settings: LocalSettings): void {
  if (existsSync(settings.envFile)) process.loadEnvFile(settings.envFile);
}

/** The addresses of the services' roles, from the environment. */
export function serviceUrls(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Record<ServiceRole, string> {
  const urls = {} as Record<ServiceRole, string>;
  for (const [role, name] of Object.entries(SERVICE_ROLES) as [ServiceRole, string][]) {
    const value = env[name];
    if (value === undefined || value === '') {
      throw new Error(`${name} is not set: run npm run db:init`);
    }
    urls[role] = value;
  }
  return urls;
}

async function run(step: Step, settings: LocalSettings): Promise<number> {
  switch (step) {
    case 'init':
      say(init(settings));
      return 0;
    case 'start':
      say(start(settings));
      return 0;
    case 'stop':
      say(stop(settings));
      return 0;
    case 'status': {
      const running = isRunning(settings);
      say(running ? 'running' : hasCluster(settings) ? 'stopped' : 'no cluster');
      say(`data  ${settings.data}`);
      say(`port  ${String(settings.port)}`);
      return running ? 0 : 3;
    }
    case 'bootstrap':
      readEnvFile(settings);
      await bootstrap({
        adminUrl: setting('DATABASE_ADMIN_URL'),
        migratorUrl: setting('DATABASE_MIGRATOR_URL'),
        serviceUrls: serviceUrls(),
        environment: databaseEnvironment(),
      });
      say('roles and database are there');
      return 0;
    case 'migrate': {
      readEnvFile(settings);
      const { applied, already } = await migrate({
        connectionString: setting('DATABASE_MIGRATOR_URL'),
        migrations: readMigrations(MIGRATIONS_DIRECTORY),
        log: say,
      });
      say(`${String(applied.length)} applied, ${String(already.length)} applied before`);
      return 0;
    }
    case 'reset':
      readEnvFile(settings);
      await reset({
        adminUrl: setting('DATABASE_ADMIN_URL'),
        migratorUrl: setting('DATABASE_MIGRATOR_URL'),
        serviceUrls: serviceUrls(),
        environment: databaseEnvironment(),
        migrations: readMigrations(MIGRATIONS_DIRECTORY),
      });
      say('database dropped, created and migrated');
      return 0;
    case 'seed': {
      readEnvFile(settings);
      const { environment, inserted } = await seedLocal({
        adminUrl: setting('DATABASE_ADMIN_URL'),
        migratorUrl: setting('DATABASE_MIGRATOR_URL'),
      });
      say(`environment ${environment}`);
      for (const [table, rows] of Object.entries(inserted)) {
        say(`${table} ${String(rows)} inserted`);
      }
      return 0;
    }
    case 'setup':
      for (const each of ['init', 'start', 'bootstrap', 'migrate', 'seed'] as const) {
        await run(each, settings);
      }
      return 0;
  }
}

export async function main(argv: readonly string[]): Promise<number> {
  const step = STEPS.find((known) => known === argv[0]);
  if (argv.length !== 1 || step === undefined) {
    process.stderr.write(`usage: node tools/db/local.ts <${STEPS.join('|')}>\n`);
    return 2;
  }
  try {
    return await run(step, localSettings());
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
