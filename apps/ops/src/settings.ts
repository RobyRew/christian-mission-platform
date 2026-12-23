/**
 * The settings the commands read, and where an address leads.
 *
 * An address is read with the driver's own reader (`pg-connection-string`, the one `pg` connects with,
 * P-67): the driver lets a `host` or a `port` given as a parameter of the query win over the one before the
 * path, so a check that read the text another way could pass an address the driver then takes elsewhere.
 *
 * Every message here names a setting and a kind of fault, never a value: an address carries a password and a
 * host (P-185).
 */
import { parse as readAsDriver } from 'pg-connection-string';

import { addressProblem, databaseOf, passwordOf } from '@platform/db/address';
import { SERVICE_ROLES, type ServiceRole } from '@platform/db/bootstrap';

export type Env = Readonly<Record<string, string | undefined>>;

/** A setting that is missing or out of form: the command stops with exit 2, nothing was sent anywhere. */
export class SettingFault extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SettingFault';
  }
}

/** An address that leads elsewhere, or a state the command will not act on: the command stops with exit 1. */
export class Refusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Refusal';
  }
}

export const ADMIN = 'DATABASE_ADMIN_URL';
export const MIGRATOR = 'DATABASE_MIGRATOR_URL';
export const ENVIRONMENT = 'PLATFORM_DB_ENVIRONMENT';
export const HOST = 'PLATFORM_DB_HOST';

/** The settings of the roles' addresses, with the role each one logs in as. */
export const ROLE_ADDRESSES: readonly (readonly [string, string])[] = [
  [MIGRATOR, 'migrator'],
  ...(Object.entries(SERVICE_ROLES) as [ServiceRole, string][]).map(
    ([role, name]) => [name, role] as const,
  ),
];

/** The setting of each service role's address. */
export const SERVICE_ADDRESSES = SERVICE_ROLES;

/**
 * The environments a server's database is. `development` and `ci` are the local tool's (tools/db/local.ts)
 * and are refused here. Staging carries its mark; production carries none (docs/slices/P0-07.md decision 5).
 * A map and not an object, so that a word every object carries by inheritance (`toString`, `__proto__`) is
 * no environment ("After the review: part 1", 20).
 */
const MARKS: ReadonlyMap<string, string | null> = new Map([
  ['staging', 'staging'],
  ['production', null],
]);

/** A value counts as set when it is not empty, as `NAME=` in an environment file leaves it empty. */
export function valueOf(env: Env, name: string): string | undefined {
  const value = env[name];
  return value === undefined || value === '' ? undefined : value;
}

/** The values of settings that must all be set; one fault names every one that is not. */
export function required<const Names extends readonly string[]>(
  env: Env,
  names: Names,
): Record<Names[number], string> {
  const missing = names.filter((name) => valueOf(env, name) === undefined);
  if (missing.length > 0) throw new SettingFault(`not set: ${missing.join(', ')}`);
  return Object.fromEntries(names.map((name) => [name, valueOf(env, name) ?? ''])) as Record<
    Names[number],
    string
  >;
}

/** Refuses a setting the driver cannot read as an address; the reason names no part of the address. */
export function requireAddress(name: string, url: string): void {
  const problem = addressProblem(url);
  if (problem !== undefined) throw new SettingFault(`${name} is out of form: ${problem}`);
}

/** Refuses an address that carries no password: a role's password is set from it, or it logs in with it. */
export function requirePassword(name: string, url: string): void {
  if (passwordOf(url) === undefined) throw new SettingFault(`${name} holds no password`);
}

/** The mark of the environment the setting names: `staging`, or null for production. */
export function markOf(env: Env): string | null {
  const value = required(env, [ENVIRONMENT] as const)[ENVIRONMENT];
  const mark = MARKS.get(value);
  if (mark === undefined)
    throw new SettingFault(`${ENVIRONMENT} is neither staging nor production`);
  return mark;
}

/** The port the driver connects to when an address names none. */
const DEFAULT_PORT = '5432';

/** Where an address leads, as the driver reads it. */
export interface Place {
  host: string;
  port: string;
  database: string;
}

export function placeOf(url: string): Place {
  let read: ReturnType<typeof readAsDriver>;
  try {
    read = readAsDriver(url);
  } catch {
    // What the driver throws can carry the address; a new error says only that it could not be read.
    throw new Refusal('an address could not be read');
  }
  const port = read.port ?? '';
  return {
    host: read.host ?? '',
    port: port === '' ? DEFAULT_PORT : port,
    database: databaseOf(url),
  };
}

/**
 * The one place every address of a server's step must lead to: the host `PLATFORM_DB_HOST` names, the port
 * of the superuser's address, and the database of the migrator's address.
 */
export interface Target {
  host: string;
  port: string;
  database: string;
}

export function targetOf(host: string, adminUrl: string, migratorUrl: string): Target {
  const database = databaseOf(migratorUrl);
  if (database === '') throw new SettingFault(`${MIGRATOR} names no database`);
  return { host, port: placeOf(adminUrl).port, database };
}

/**
 * Refuses an address whose host is not the target's or whose port differs from the superuser's; with
 * `database`, also one whose database is not the migrator's. Called before anything is sent anywhere.
 */
export function refuseElsewhere(
  what: string,
  url: string,
  target: Target,
  options: { database: boolean },
): void {
  const place = placeOf(url);
  if (place.host !== target.host) {
    throw new Refusal(`${what} names another host than ${HOST}`);
  }
  if (place.port !== target.port) {
    throw new Refusal(`${what} names another port than ${ADMIN}`);
  }
  if (options.database && place.database !== target.database) {
    throw new Refusal(`${what} names another database than ${MIGRATOR}`);
  }
}

/** The three directories a copy is written to and read from (docs/slices/P1-20.md), each a mount of the file. */
export const BACKUPS = 'BACKUP_DIR';
export const PRIVATE_FILES = 'FILES_PRIVATE_DIR';
export const PUBLIC_FILES = 'FILES_PUBLIC_DIR';

/** An absolute path of letters, digits and `. _ - /` without a `..` segment, as packages/media reads its two. */
const DIRECTORY = /^\/[A-Za-z0-9._/-]*$/;

/** Refuses a directory out of form: the paths below it are written into and removed. */
export function requireDirectory(name: string, path: string): void {
  if (!DIRECTORY.test(path) || path.split('/').includes('..') || /^\/+$/.test(path)) {
    throw new SettingFault(`${name} is not an absolute path of a directory`);
  }
}

/**
 * The parts of the settings no output line may hold: each address whole, its password as written and as
 * read, its host, and the master key. A message that holds one of them is not printed.
 */
export function secretsOf(env: Env): string[] {
  const secrets: string[] = [];
  for (const name of [ADMIN, ...ROLE_ADDRESSES.map(([setting]) => setting)]) {
    const url = valueOf(env, name);
    if (url === undefined) continue;
    secrets.push(url);
    if (addressProblem(url) !== undefined) continue;
    const password = passwordOf(url);
    if (password !== undefined) secrets.push(password, encodeURIComponent(password));
    try {
      secrets.push(placeOf(url).host);
    } catch {
      // An address the driver cannot read has no host to keep out.
    }
  }
  for (const name of [HOST, 'C3_MASTER_KEY']) {
    const value = valueOf(env, name);
    if (value !== undefined) secrets.push(value);
  }
  return secrets.filter((secret) => secret !== '');
}
