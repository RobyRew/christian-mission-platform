/**
 * The PostgreSQL server of a development machine (docs/slices/P0-03a.md): a cluster of the project's own,
 * created, started, stopped and prepared by these steps.
 *
 *   node tools/db/local.ts <init|start|stop|status|bootstrap|migrate|reset|setup>
 *
 * Each step is an npm script of the root: `npm run db:setup` goes from nothing to a prepared database.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  databaseOf,
  isLocalAddress,
  passwordOf,
  withDatabase,
} from '../../packages/db/src/address.ts';
import { withClient } from '../../packages/db/src/client.ts';
import { migrate, type MigrationFile, readMigrations } from '../../packages/db/src/migrate.ts';
import { scramVerifier } from './scram.ts';

export { isLocalAddress, withDatabase };

/** The role that owns the schema and runs the migrations (docs/plan/03-data-and-permissions.md §3). */
const MIGRATOR = 'migrator';
/** The superuser of the local cluster. It is reached over the socket only. */
const SUPERUSER = 'postgres';
/** The database of the platform. */
const DATABASE = 'platform';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MIGRATIONS_DIRECTORY = join(ROOT, 'packages/db/migrations');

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
  // The directory is written into the server's options and into an address.
  if (!data.startsWith('/') || /[\s'"\\?&#%]/.test(data)) {
    throw new Error(
      'PLATFORM_PGDATA is not an absolute path free of spaces, quotes and the characters \\ ? & # %',
    );
  }
  return {
    data,
    bin: env['PLATFORM_PGBIN'] ?? '/opt/homebrew/opt/postgresql@19/bin',
    port,
    envFile: join(ROOT, '.env'),
  };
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
  const existing = existsSync(path) ? readFileSync(path, 'utf8') : '';
  writeFileSync(path, mergeEnv(existing, entries), { mode: 0o600 });
  chmodSync(path, 0o600);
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
  writeEnvFile(settings.envFile, {
    DATABASE_ADMIN_URL: adminAddress(settings),
    DATABASE_MIGRATOR_URL: `postgres://${MIGRATOR}:${randomBytes(24).toString('hex')}@127.0.0.1:${String(settings.port)}/${DATABASE}`,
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

export interface BootstrapOptions {
  /** The superuser's address. */
  adminUrl: string;
  /** The address of the migration step: its password becomes the role's, its database is created. */
  migratorUrl: string;
}

/**
 * What only a superuser can do, and nothing else: the role that owns the schema, and the database. Everything
 * inside the database is a migration.
 */
export async function bootstrap(options: BootstrapOptions): Promise<void> {
  const password = passwordOf(options.migratorUrl);
  if (password === undefined)
    throw new Error('The address of the migration step holds no password');
  const database = databaseOf(options.migratorUrl);
  if (database === '') throw new Error('The address of the migration step names no database');

  await withClient(options.adminUrl, async (client) => {
    const role = await client.query('select 1 from pg_roles where rolname = $1', [MIGRATOR]);
    if (role.rowCount === 0) await client.query(`create role ${MIGRATOR}`);
    // It may log in, and nothing more: it owns the schema and creates no role. The password is given in the
    // form the server stores, so the statement holds no password.
    await client.query(
      `alter role ${MIGRATOR} with login nocreaterole nosuperuser nocreatedb noreplication nobypassrls password ${client.escapeLiteral(scramVerifier(password))}`,
    );
    const existing = await client.query('select 1 from pg_database where datname = $1', [database]);
    if (existing.rowCount === 0) {
      await client.query(
        `create database ${client.escapeIdentifier(database)} owner ${MIGRATOR} encoding 'UTF8' template template0`,
      );
    }
  });
}

export interface ResetOptions extends BootstrapOptions {
  migrations: readonly MigrationFile[];
}

/** Drops the database, creates it again and migrates it. Only on this machine. */
export async function reset(options: ResetOptions): Promise<void> {
  if (!isLocalAddress(options.migratorUrl)) {
    throw new Error('reset is refused: the database is not on this machine');
  }
  const database = databaseOf(options.migratorUrl);
  await withClient(options.adminUrl, async (client) => {
    await client.query(`drop database if exists ${client.escapeIdentifier(database)} with (force)`);
  });
  await bootstrap(options);
  await migrate({ connectionString: options.migratorUrl, migrations: options.migrations });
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
      });
      say('role and database are there');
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
        migrations: readMigrations(MIGRATIONS_DIRECTORY),
      });
      say('database dropped, created and migrated');
      return 0;
    case 'setup':
      for (const each of ['init', 'start', 'bootstrap', 'migrate'] as const) {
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
