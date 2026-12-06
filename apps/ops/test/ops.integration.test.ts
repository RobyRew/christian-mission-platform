/**
 * The commands of apps/ops against the local cluster (docs/slices/P0-07.md, acceptance 3 to 6).
 *
 * Each test works in a database named for it alone and drops it at the end. The roles belong to the whole
 * cluster: every address handed to a command carries the password the environment gives, so a bootstrap
 * sets each role's password to the value it already has. No test changes an attribute of a role of the
 * cluster: a planted fault lives in the test's own database, and the one role a test needs in another state
 * is made for that test under a random name and dropped by it ("After the review: part 1", 18).
 *
 * PLATFORM_DB_HOST is the host of the superuser's address, as the driver reads it. On a development machine
 * that is the socket directory (the superuser has no password over TCP), and the roles' addresses are moved
 * onto it with a `host` parameter, which the driver lets win over the host before the path; in CI every
 * address names the loopback address already and is left as it is.
 */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withDatabase } from '@platform/db/address';
import { C3_KINDS } from '@platform/db/c3/core';
import { readMigrations } from '@platform/db/migrate';

import { EXIT_DONE, EXIT_REFUSED, run } from '../src/run.ts';
import { rowSecurityAsExpected } from '../src/verify.ts';

const LONG_TIMEOUT = 120_000;
const MIGRATIONS_DIRECTORY = fileURLToPath(
  new URL('../../../packages/db/migrations/', import.meta.url),
);
const MIGRATION_COUNT = readMigrations(MIGRATIONS_DIRECTORY).length;
/** The host where nothing answers (TEST-NET-1, RFC 5737). */
const NOWHERE = '192.0.2.1';
const AT_ONCE_MS = 2_000;

const ROLE_SETTINGS = {
  DATABASE_MIGRATOR_URL: 'migrator',
  DATABASE_WEB_URL: 'web_ro',
  DATABASE_APP_URL: 'app_rw',
  DATABASE_WORKER_URL: 'worker_rw',
  DATABASE_BACKUP_URL: 'backup_ro',
} as const;
type RoleSetting = keyof typeof ROLE_SETTINGS;
const PLATFORM_ROLES = Object.values(ROLE_SETTINGS);

const VERIFY_CHECKS = ['mark', 'ledger', 'web_ro-person', 'bypassrls', 'connect', 'lo_create'];

function setting(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '')
    throw new Error(`${name} is not set: run npm run db:setup`);
  return value;
}

function adminUrl(): string {
  return setting('DATABASE_ADMIN_URL');
}

function hostOf(url: string): string {
  const address = new URL(url);
  return address.searchParams.get('host') ?? address.hostname;
}

/** The host every address handed to a command names. */
function platformHost(): string {
  return hostOf(adminUrl());
}

/** The environment's address of a role, for the named database, on the platform's host. */
function roleUrl(name: RoleSetting, database: string): string {
  const address = new URL(withDatabase(setting(name), database));
  const host = platformHost();
  if (hostOf(address.toString()) !== host) address.searchParams.set('host', host);
  return address.toString();
}

/** Every password the environment's addresses carry. */
function passwords(): string[] {
  const found: string[] = [];
  for (const name of ['DATABASE_ADMIN_URL', ...Object.keys(ROLE_SETTINGS)]) {
    const password = new URL(setting(name)).password;
    if (password !== '') found.push(password, decodeURIComponent(password));
  }
  return found;
}

function settingsFor(
  database: string,
  environment: 'staging' | 'production',
  extra: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {
    DATABASE_ADMIN_URL: adminUrl(),
    PLATFORM_DB_ENVIRONMENT: environment,
    PLATFORM_DB_HOST: platformHost(),
  };
  for (const name of Object.keys(ROLE_SETTINGS) as RoleSetting[]) {
    env[name] = roleUrl(name, database);
  }
  return { ...env, ...extra };
}

interface Outcome {
  code: number;
  lines: string[];
  elapsed: number;
}

/** Every line any command printed in this file, for the check that none holds a secret. */
const printed: string[] = [];

async function ops(argv: readonly string[], env: Record<string, string>): Promise<Outcome> {
  const lines: string[] = [];
  const started = performance.now();
  const code = await run({
    argv,
    env,
    write: (line: string) => {
      lines.push(line.replace(/\n$/, ''));
    },
    migrationsDirectory: MIGRATIONS_DIRECTORY,
  });
  printed.push(...lines);
  return { code, lines, elapsed: performance.now() - started };
}

async function query<T extends pg.QueryResultRow>(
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

/** The superuser's address of a test's database. */
function inside(database: string): string {
  return withDatabase(adminUrl(), database);
}

function newName(): string {
  return `test_ops_${randomBytes(6).toString('hex')}`;
}

async function drop(database: string): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl() });
  await client.connect();
  try {
    await client.query(`drop database if exists ${client.escapeIdentifier(database)} with (force)`);
  } finally {
    await client.end();
  }
}

async function inDatabase(work: (database: string) => Promise<void>): Promise<void> {
  const database = newName();
  try {
    await work(database);
  } finally {
    await drop(database);
  }
}

async function exists(database: string): Promise<boolean> {
  const found = await query(adminUrl(), 'select 1 from pg_database where datname = $1', [database]);
  return found.length === 1;
}

/** The mark stored for the whole database, as seed.ts reads it; nothing when there is none. */
async function markOf(database: string): Promise<string | undefined> {
  const found = await query<{ setconfig: string[] | null }>(
    adminUrl(),
    `select setconfig from pg_db_role_setting
      where setrole = 0 and setdatabase = (select oid from pg_database where datname = $1)`,
    [database],
  );
  const entry = found[0]?.setconfig?.find((each) => each.startsWith('platform.environment='));
  return entry?.slice('platform.environment='.length);
}

/** What a superuser reads of the roles, the database and the mark; the stored password is left out. */
async function snapshot(database: string): Promise<unknown> {
  const roles = await query(
    adminUrl(),
    `select rolname, rolcanlogin, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls,
            rolinherit, rolconnlimit, rolvaliduntil
       from pg_roles where rolname = any($1::text[]) order by rolname`,
    [PLATFORM_ROLES],
  );
  const databases = await query(
    adminUrl(),
    `select datname, pg_get_userbyid(datdba) as owner, datacl::text as acl
       from pg_database where datname = any($1::text[]) order by datname`,
    [[database, 'postgres', 'template1']],
  );
  return { roles, databases, mark: await markOf(database) };
}

function oneLineMatching(lines: readonly string[], pattern: RegExp): void {
  expect(lines.filter((line) => pattern.test(line))).toHaveLength(1);
}

async function bootstrapped(
  database: string,
  environment: 'staging' | 'production',
): Promise<void> {
  const { code } = await ops(['bootstrap'], settingsFor(database, environment));
  expect(code).toBe(EXIT_DONE);
}

async function migrated(database: string, environment: 'staging' | 'production'): Promise<void> {
  await bootstrapped(database, environment);
  const { code } = await ops(['migrate'], settingsFor(database, environment));
  expect(code).toBe(EXIT_DONE);
}

async function ledger(database: string): Promise<{ name: string; checksum: string }[]> {
  return query(inside(database), 'select name, checksum from schema_migration order by name');
}

async function activeKeys(database: string): Promise<{ id: string; kind: string }[]> {
  return query(
    inside(database),
    'select id::text as id, kind from c3_key where retired_at is null order by kind',
  );
}

describe('acceptance 3: ops bootstrap', () => {
  test(
    'makes the roles, the database and the mark staging, and a second run changes nothing',
    async () => {
      await inDatabase(async (database) => {
        expect(await exists(database)).toBe(false);

        const first = await ops(['bootstrap'], settingsFor(database, 'staging'));
        expect(first.code).toBe(EXIT_DONE);
        expect(first.lines).toHaveLength(1);
        expect(first.lines[0]).toMatch(/bootstrap done/);
        expect(first.lines[0]).toMatch(/\bstaging\b/);

        expect(await markOf(database)).toBe('staging');
        const [owner] = await query<{ owner: string }>(
          adminUrl(),
          'select pg_get_userbyid(datdba) as owner from pg_database where datname = $1',
          [database],
        );
        expect(owner).toEqual({ owner: 'migrator' });
        const roles = await query<{ rolname: string; rolcanlogin: boolean; rolbypassrls: boolean }>(
          adminUrl(),
          `select rolname, rolcanlogin, rolbypassrls from pg_roles
            where rolname = any($1::text[]) and not rolsuper and not rolcreaterole and not rolcreatedb
            order by rolname`,
          [PLATFORM_ROLES],
        );
        expect(roles).toEqual(
          [...PLATFORM_ROLES].sort().map((rolname) => ({
            rolname,
            rolcanlogin: true,
            rolbypassrls: rolname === 'backup_ro',
          })),
        );
        // Each role logs in with the password of the environment.
        for (const name of Object.keys(ROLE_SETTINGS) as RoleSetting[]) {
          const [session] = await query<{ who: string }>(
            withDatabase(setting(name), database),
            'select current_user as who',
          );
          expect(session).toEqual({ who: ROLE_SETTINGS[name] });
        }

        const before = await snapshot(database);
        const second = await ops(['bootstrap'], settingsFor(database, 'staging'));
        expect(second.code).toBe(EXIT_DONE);
        expect(second.lines).toEqual(first.lines);
        expect(await snapshot(database)).toEqual(before);
      });
    },
    LONG_TIMEOUT,
  );

  test.each([
    ['another host', 'DATABASE_WEB_URL' as const],
    ['another port', 'DATABASE_APP_URL' as const],
    ['another database', 'DATABASE_WORKER_URL' as const],
  ])(
    'an address with %s is refused with exit 1 and nothing is made',
    async (fault, name) => {
      await inDatabase(async (database) => {
        const before = await snapshot(database);
        const address = new URL(roleUrl(name, database));
        if (fault === 'another host') {
          address.searchParams.delete('host');
          address.hostname = NOWHERE;
        } else if (fault === 'another port') {
          address.searchParams.delete('port');
          address.port = '1';
        } else {
          address.pathname = '/elsewhere_example';
        }
        const { code, lines, elapsed } = await ops(
          ['bootstrap'],
          settingsFor(database, 'staging', { [name]: address.toString() }),
        );
        expect(code).toBe(EXIT_REFUSED);
        expect(elapsed).toBeLessThan(AT_ONCE_MS);
        expect(lines.length).toBeGreaterThan(0);
        expect(await exists(database)).toBe(false);
        expect(await snapshot(database)).toEqual(before);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'production writes no mark, runs again, and refuses a database an earlier staging run marked',
    async () => {
      await inDatabase(async (database) => {
        const first = await ops(['bootstrap'], settingsFor(database, 'production'));
        expect(first.code).toBe(EXIT_DONE);
        expect(first.lines).toHaveLength(1);
        expect(first.lines[0]).toMatch(/bootstrap done/);
        expect(first.lines[0]).toMatch(/\bnone\b/);
        expect(await exists(database)).toBe(true);
        expect(await markOf(database)).toBeUndefined();

        const again = await ops(['bootstrap'], settingsFor(database, 'production'));
        expect(again.code).toBe(EXIT_DONE);
        expect(await markOf(database)).toBeUndefined();
      });

      await inDatabase(async (database) => {
        await bootstrapped(database, 'staging');
        const before = await snapshot(database);

        const refused = await ops(['bootstrap'], settingsFor(database, 'production'));
        expect(refused.code).toBe(EXIT_REFUSED);
        expect(refused.lines.some((line) => line.includes('bootstrap done'))).toBe(false);
        expect(await markOf(database)).toBe('staging');
        expect(await snapshot(database)).toEqual(before);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('acceptance 4: ops migrate', () => {
  test(
    'applies every migration once, and a second run applies none',
    async () => {
      await inDatabase(async (database) => {
        await bootstrapped(database, 'staging');
        const env = settingsFor(database, 'staging');

        const first = await ops(['migrate'], env);
        expect(first.code).toBe(EXIT_DONE);
        expect(first.lines.some((line) => new RegExp(`\\b${MIGRATION_COUNT}\\b`).test(line))).toBe(
          true,
        );
        const applied = await ledger(database);
        expect(applied.map((row) => row.name)).toEqual(
          readMigrations(MIGRATIONS_DIRECTORY).map((file) => file.name),
        );

        const second = await ops(['migrate'], env);
        expect(second.code).toBe(EXIT_DONE);
        expect(second.lines.some((line) => /\b0\b/.test(line))).toBe(true);
        expect(await ledger(database)).toEqual(applied);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    '--keys adds a key for every kind with a master key, and none the second time',
    async () => {
      await inDatabase(async (database) => {
        await bootstrapped(database, 'staging');
        const masterKey = randomBytes(32).toString('base64');
        const env = settingsFor(database, 'staging', {
          C3_MASTER_KEY: masterKey,
          C3_MASTER_KEY_ID: `test-${randomBytes(4).toString('hex')}`,
        });

        const first = await ops(['migrate', '--keys'], env);
        expect(first.code).toBe(EXIT_DONE);
        const keys = await activeKeys(database);
        expect(keys.map((row) => row.kind)).toEqual([...C3_KINDS].sort());
        expect(first.lines.some((line) => new RegExp(`\\b${C3_KINDS.length}\\b`).test(line))).toBe(
          true,
        );
        expect(first.lines.some((line) => line.includes('no master key'))).toBe(false);

        const second = await ops(['migrate', '--keys'], env);
        expect(second.code).toBe(EXIT_DONE);
        expect(await activeKeys(database)).toEqual(keys);
        expect(await ledger(database)).toHaveLength(MIGRATION_COUNT);
        expect(second.lines.some((line) => /\b0\b/.test(line))).toBe(true);

        for (const line of [...first.lines, ...second.lines]) {
          expect(line).not.toContain(masterKey);
          expect(line).not.toContain(Buffer.from(masterKey, 'base64').toString('hex'));
        }
      });
    },
    LONG_TIMEOUT,
  );

  test(
    '--keys without a master key says no master key: keys skipped and exits 0',
    async () => {
      await inDatabase(async (database) => {
        await bootstrapped(database, 'staging');
        const { code, lines } = await ops(['migrate', '--keys'], settingsFor(database, 'staging'));
        expect(code).toBe(EXIT_DONE);
        oneLineMatching(lines, /^no master key: keys skipped$/);
        expect(await ledger(database)).toHaveLength(MIGRATION_COUNT);
        expect(await activeKeys(database)).toEqual([]);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('acceptance 5: ops seed', () => {
  test(
    'writes the demo organisation to a database marked staging and prints its counts',
    async () => {
      await inDatabase(async (database) => {
        await migrated(database, 'staging');
        const count = async (): Promise<number> => {
          const [row] = await query<{ n: number }>(
            inside(database),
            'select count(*)::int as n from person',
          );
          return row?.n ?? -1;
        };
        expect(await count()).toBe(0);

        const { code, lines } = await ops(['seed'], settingsFor(database, 'staging'));
        expect(code).toBe(EXIT_DONE);
        const people = await count();
        expect(people).toBeGreaterThan(0);
        expect(
          lines.some((line) => /\bperson\b/.test(line) && new RegExp(`\\b${people}\\b`).test(line)),
        ).toBe(true);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'refuses a database a production bootstrap left unmarked, with exit 1',
    async () => {
      await inDatabase(async (database) => {
        await migrated(database, 'production');
        const { code } = await ops(['seed'], settingsFor(database, 'production'));
        expect(code).toBe(EXIT_REFUSED);
        const [row] = await query<{ n: number }>(
          inside(database),
          'select count(*)::int as n from person',
        );
        expect(row?.n).toBe(0);
      });
    },
    LONG_TIMEOUT,
  );
});

describe('acceptance 6: ops verify', () => {
  const database = newName();
  const env = (): Record<string, string> => settingsFor(database, 'staging');
  const allOk = VERIFY_CHECKS.map((check) => `${check}: ok`);
  const oneFailed = (failed: string): string[] =>
    VERIFY_CHECKS.map((check) => `${check}: ${check === failed ? 'failed' : 'ok'}`);

  beforeAll(async () => {
    await migrated(database, 'staging');
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await drop(database);
  }, LONG_TIMEOUT);

  test(
    'prints six lines ending in ok on a bootstrapped, migrated database and exits 0',
    async () => {
      const { code, lines } = await ops(['verify'], env());
      expect(lines).toEqual(allOk);
      expect(code).toBe(EXIT_DONE);
    },
    LONG_TIMEOUT,
  );

  // The roles belong to the whole cluster and to every test file that runs beside this one, so no test changes
  // one (docs/slices/P0-07.md, "After the review: part 1", 18): the check that verify runs is asked about a
  // role made for this test alone, which reads past row security and cannot log in.
  test(
    'the check of row security answers false for a role that bypasses it and must not',
    async () => {
      const role = `test_ops_bypass_${randomBytes(6).toString('hex')}`;
      const client = new pg.Client({ connectionString: adminUrl() });
      await client.connect();
      try {
        await client.query(`create role ${client.escapeIdentifier(role)} bypassrls nologin`);
        // The positive controls: the role as it is, and the platform's roles as the bootstrap made them.
        expect(await rowSecurityAsExpected(client, [[role, true]])).toBe(true);
        expect(
          await rowSecurityAsExpected(client, [
            ['app_rw', false],
            ['worker_rw', false],
            ['backup_ro', true],
          ]),
        ).toBe(true);

        expect(await rowSecurityAsExpected(client, [[role, false]])).toBe(false);
        expect(
          await rowSecurityAsExpected(client, [
            ['app_rw', false],
            [role, false],
            ['backup_ro', true],
          ]),
        ).toBe(false);
        // A role that is not there is not one that keeps to row security.
        expect(await rowSecurityAsExpected(client, [[`${role}_absent`, false]])).toBe(false);
      } finally {
        try {
          await client.query(`drop role if exists ${client.escapeIdentifier(role)}`);
        } finally {
          await client.end();
        }
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'the mark removed: mark failed, exit 1',
    async () => {
      const name = pg.escapeIdentifier(database);
      try {
        await query(adminUrl(), `alter database ${name} reset platform.environment`);
        expect(await markOf(database)).toBeUndefined();
        const { code, lines } = await ops(['verify'], env());
        expect(lines).toEqual(oneFailed('mark'));
        expect(code).toBe(EXIT_REFUSED);
      } finally {
        await query(adminUrl(), `alter database ${name} set platform.environment = 'staging'`);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'web_ro granted select on person: web_ro-person failed, exit 1',
    async () => {
      try {
        await query(inside(database), 'grant select on person to web_ro');
        const { code, lines } = await ops(['verify'], env());
        expect(lines).toEqual(oneFailed('web_ro-person'));
        expect(code).toBe(EXIT_REFUSED);
      } finally {
        await query(inside(database), 'revoke select on person from web_ro');
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a row deleted from the migration ledger: ledger failed, exit 1',
    async () => {
      const [last] = await query<{ name: string; checksum: string; applied_at: Date }>(
        inside(database),
        'select name, checksum, applied_at from schema_migration order by name desc limit 1',
      );
      if (last === undefined) throw new Error('the ledger is empty');
      try {
        await query(inside(database), 'delete from schema_migration where name = $1', [last.name]);
        const { code, lines } = await ops(['verify'], env());
        expect(lines).toEqual(oneFailed('ledger'));
        expect(code).toBe(EXIT_REFUSED);
      } finally {
        await query(
          inside(database),
          `insert into schema_migration (name, checksum, applied_at) values ($1, $2, $3)
           on conflict (name) do nothing`,
          [last.name, last.checksum, last.applied_at],
        );
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'production on a database marked staging: mark failed, exit 1',
    async () => {
      const { code, lines } = await ops(['verify'], settingsFor(database, 'production'));
      expect(lines).toEqual(oneFailed('mark'));
      expect(code).toBe(EXIT_REFUSED);
    },
    LONG_TIMEOUT,
  );

  test(
    'a checksum changed in the migration ledger, every name kept: ledger failed, exit 1',
    async () => {
      const [last] = await query<{ name: string; checksum: string }>(
        inside(database),
        'select name, checksum from schema_migration order by name desc limit 1',
      );
      if (last === undefined) throw new Error('the ledger is empty');
      try {
        await query(inside(database), 'update schema_migration set checksum = $2 where name = $1', [
          last.name,
          'f'.repeat(64),
        ]);
        const { code, lines } = await ops(['verify'], env());
        expect(lines).toEqual(oneFailed('ledger'));
        expect(code).toBe(EXIT_REFUSED);
      } finally {
        await query(inside(database), 'update schema_migration set checksum = $2 where name = $1', [
          last.name,
          last.checksum,
        ]);
      }
    },
    LONG_TIMEOUT,
  );

  // Only a refusal of the right (42501) counts: a select that fails for another reason, here a table that is
  // not there (42P01), says nothing of web_ro's rights.
  test(
    'person moved away, so the select fails with another code: web_ro-person failed, exit 1',
    async () => {
      try {
        await query(inside(database), 'alter table person rename to person_moved_example');
        const { code, lines } = await ops(['verify'], env());
        expect(lines).toEqual(oneFailed('web_ro-person'));
        expect(code).toBe(EXIT_REFUSED);
      } finally {
        await query(
          inside(database),
          'alter table if exists person_moved_example rename to person',
        );
      }
    },
    LONG_TIMEOUT,
  );

  // The functions of pg_catalog are the database's own, so the right is given back in the test's database
  // alone.
  test(
    'PUBLIC granted lo_create in the platform database: lo_create failed, exit 1',
    async () => {
      try {
        await query(
          inside(database),
          'grant execute on function pg_catalog.lo_create(oid) to public',
        );
        const { code, lines } = await ops(['verify'], env());
        expect(lines).toEqual(oneFailed('lo_create'));
        expect(code).toBe(EXIT_REFUSED);
      } finally {
        await query(
          inside(database),
          'revoke execute on function pg_catalog.lo_create(oid) from public',
        );
      }
    },
    LONG_TIMEOUT,
  );

  // The rights on postgres and template1 belong to the whole cluster and are not changed by a test. The
  // test's database instead puts, ahead of pg_catalog on its search path, a has_database_privilege that
  // answers yes for the one database named: the check then reads that a role of the platform may connect
  // there.
  test.each(['postgres', 'template1'])(
    'a role of the platform said to connect to %s: connect failed, exit 1',
    async (named) => {
      const schema = `test_ops_shadow_${randomBytes(4).toString('hex')}`;
      const quoted = pg.escapeIdentifier(schema);
      const name = pg.escapeIdentifier(database);
      try {
        await query(inside(database), `create schema ${quoted}`);
        await query(
          inside(database),
          `create function ${quoted}.has_database_privilege(name, text, text) returns boolean
             language sql as $$ select $2 = ${pg.escapeLiteral(named)} $$`,
        );
        await query(inside(database), `grant usage on schema ${quoted} to public`);
        await query(
          inside(database),
          `grant execute on function ${quoted}.has_database_privilege(name, text, text) to public`,
        );
        await query(
          adminUrl(),
          `alter database ${name} set search_path = ${quoted}, pg_catalog, public`,
        );
        const { code, lines } = await ops(['verify'], env());
        expect(lines).toEqual(oneFailed('connect'));
        expect(code).toBe(EXIT_REFUSED);
      } finally {
        await query(adminUrl(), `alter database ${name} reset search_path`);
        await query(inside(database), `drop schema if exists ${quoted} cascade`);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'with every fault undone, every line is ok again',
    async () => {
      const { code, lines } = await ops(['verify'], env());
      expect(lines).toEqual(allOk);
      expect(code).toBe(EXIT_DONE);
    },
    LONG_TIMEOUT,
  );
});

describe('acceptance 4: what the commands print', () => {
  test('no line any command printed holds a password, an address or the host', () => {
    expect(printed.length).toBeGreaterThan(0);
    const secrets = passwords();
    const addresses = [adminUrl(), ...Object.keys(ROLE_SETTINGS).map(setting)];
    for (const line of printed) {
      for (const secret of secrets) expect(line).not.toContain(secret);
      for (const address of addresses) expect(line).not.toContain(address);
      expect(line).not.toContain('postgres://');
      expect(line).not.toContain(platformHost());
      expect(line).not.toContain(NOWHERE);
    }
  });
});
