/**
 * What the tests of the copies and of the first System Admin share (docs/slices/P1-20.md): a database of a
 * server on the local cluster, named for the test and dropped by it, and the settings the commands read.
 *
 * As in ops.integration.test.ts, PLATFORM_DB_HOST is the host of the superuser's address, which on a
 * development machine is the socket's directory, and the roles' addresses are moved onto it.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

import { withDatabase } from '@platform/db/address';

import { localSettings } from '../../../tools/db/local.ts';
import { run } from '../src/run.ts';

export const LONG_TIMEOUT = 180_000;
export const MIGRATIONS_DIRECTORY = fileURLToPath(
  new URL('../../../packages/db/migrations/', import.meta.url),
);

const ROLE_SETTINGS = [
  'DATABASE_MIGRATOR_URL',
  'DATABASE_WEB_URL',
  'DATABASE_APP_URL',
  'DATABASE_WORKER_URL',
  'DATABASE_BACKUP_URL',
] as const;
type RoleSetting = (typeof ROLE_SETTINGS)[number];

export type Settings = Record<string, string>;
export type Environment = 'staging' | 'production';

function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set: run npm run db:setup`);
  }
  return value;
}

function hostOf(url: string): string {
  const address = new URL(url);
  return address.searchParams.get('host') ?? address.hostname;
}

function onPlatformHost(name: RoleSetting, database: string): string {
  const address = new URL(withDatabase(setting(name), database));
  const host = hostOf(setting('DATABASE_ADMIN_URL'));
  if (hostOf(address.toString()) !== host) address.searchParams.set('host', host);
  return address.toString();
}

/** The settings of the commands for one database, with `extra` over them. */
export function settingsFor(
  database: string,
  environment: Environment,
  extra: Settings = {},
): Settings {
  return {
    DATABASE_ADMIN_URL: setting('DATABASE_ADMIN_URL'),
    PLATFORM_DB_ENVIRONMENT: environment,
    PLATFORM_DB_HOST: hostOf(setting('DATABASE_ADMIN_URL')),
    // Where this machine keeps the programs of PostgreSQL; CI sets PLATFORM_PGBIN to the service's own.
    PLATFORM_PGBIN: localSettings().bin,
    PATH: process.env['PATH'] ?? '',
    ...Object.fromEntries(ROLE_SETTINGS.map((name) => [name, onPlatformHost(name, database)])),
    ...extra,
  };
}

/** The superuser's address of a test's database. */
export function inside(database: string): string {
  return withDatabase(setting('DATABASE_ADMIN_URL'), database);
}

/** The address of `app_rw` for a test's database, with the password the service would use. */
export function asApp(database: string): string {
  return withDatabase(setting('DATABASE_APP_URL'), database);
}

/** The address of `worker_rw` for a test's database, as the worker's jobs connect. */
export function asWorker(database: string): string {
  return withDatabase(setting('DATABASE_WORKER_URL'), database);
}

export async function query<T extends pg.QueryResultRow>(
  url: string,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(text, values)).rows;
  } finally {
    await client.end();
  }
}

/** Every line printed through `ops` in the file that imports this, for the check that none holds a secret. */
export const printed: string[] = [];

export interface Outcome {
  code: number;
  lines: string[];
}

export async function ops(argv: readonly string[], env: Settings): Promise<Outcome> {
  const lines: string[] = [];
  const code = await run({
    argv,
    env,
    write: (line) => lines.push(line),
    migrationsDirectory: MIGRATIONS_DIRECTORY,
  });
  printed.push(...lines);
  return { code, lines };
}

export function newDatabaseName(): string {
  return `test_ops_${randomBytes(6).toString('hex')}`;
}

export async function dropDatabase(database: string): Promise<void> {
  await query(
    setting('DATABASE_ADMIN_URL'),
    `drop database if exists ${pg.escapeIdentifier(database)} with (force)`,
  );
}

/** Runs the commands of a deploy; a failure of one is the test's own failure, not what it is about. */
export async function deploy(
  database: string,
  environment: Environment,
  commands: readonly string[],
): Promise<void> {
  for (const command of commands) {
    const { code, lines } = await ops([command], settingsFor(database, environment));
    if (code !== 0) throw new Error(`${command} ended with ${String(code)}: ${lines.join(' | ')}`);
  }
}

/** The parts of every address no line may hold. */
export function secrets(): string[] {
  const found: string[] = [hostOf(setting('DATABASE_ADMIN_URL')), 'postgres://'];
  for (const name of ROLE_SETTINGS) {
    const { password } = new URL(setting(name));
    if (password !== '') found.push(password, decodeURIComponent(password));
  }
  return found;
}

export interface Places {
  root: string;
  backups: string;
  private: string;
  public: string;
  settings: Settings;
}

/** Three empty directories of the machine's temporary one, as the compose file mounts three volumes. */
export function places(): Places {
  const root = mkdtempSync(join(tmpdir(), 'ops-copies-'));
  const [backups, privateFiles, publicFiles] = ['backups', 'private', 'public'].map((name) => {
    const path = join(root, name);
    mkdirSync(path);
    return path;
  }) as [string, string, string];
  return {
    root,
    backups,
    private: privateFiles,
    public: publicFiles,
    settings: {
      BACKUP_DIR: backups,
      FILES_PRIVATE_DIR: privateFiles,
      FILES_PUBLIC_DIR: publicFiles,
    },
  };
}

export function removePlaces(made: Places): void {
  rmSync(made.root, { recursive: true, force: true });
}
