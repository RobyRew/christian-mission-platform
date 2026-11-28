import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { describe, expect, test } from 'vitest';
import { readMigrations } from '../../packages/db/src/migrate.ts';
import { adminUrl, migratorUrl } from '../../packages/db/test/support/database.ts';
import { withClient } from '../../packages/db/src/client.ts';
import { bootstrap, ensureRole, reset, withDatabase } from './local.ts';

const LONG_TIMEOUT = 60_000;

async function rows<T extends pg.QueryResultRow>(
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

// Works in a database named for this test alone, never the one called platform, and drops it at the end
// through the admin address.
async function inNamedDatabase(work: (name: string, url: string) => Promise<void>): Promise<void> {
  const name = `test_boot_${randomBytes(6).toString('hex')}`;
  const url = withDatabase(migratorUrl(), name);
  try {
    await work(name, url);
  } finally {
    const client = new pg.Client({ connectionString: adminUrl() });
    await client.connect();
    try {
      await client.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } finally {
      await client.end();
    }
  }
}

describe('bootstrap', () => {
  test(
    'creates the role migrator, which may log in and nothing more, and a database it owns',
    async () => {
      await inNamedDatabase(async (name, url) => {
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: url });

        const [role] = await rows<{
          rolcanlogin: boolean;
          rolcreaterole: boolean;
          rolsuper: boolean;
          rolbypassrls: boolean;
          rolcreatedb: boolean;
          rolreplication: boolean;
        }>(
          adminUrl(),
          `SELECT rolcanlogin, rolcreaterole, rolsuper, rolbypassrls, rolcreatedb, rolreplication
           FROM pg_roles WHERE rolname = 'migrator'`,
        );
        expect(role).toEqual({
          rolcanlogin: true,
          rolcreaterole: false,
          rolsuper: false,
          rolbypassrls: false,
          rolcreatedb: false,
          rolreplication: false,
        });

        const owners = await rows<{ owner: string }>(
          adminUrl(),
          'SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1',
          [name],
        );
        expect(owners).toEqual([{ owner: 'migrator' }]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'lets migrator connect over TCP with its password and refuses another',
    async () => {
      await inNamedDatabase(async (_name, url) => {
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: url });

        const [session] = await rows<{ who: string; over_tcp: boolean }>(
          url,
          'SELECT current_user AS who, inet_server_addr() IS NOT NULL AS over_tcp',
        );
        expect(session).toEqual({ who: 'migrator', over_tcp: true });

        const wrong = new URL(url);
        wrong.password = `not-${randomBytes(8).toString('hex')}`;
        await expect(rows(wrong.toString(), 'SELECT 1')).rejects.toThrow();
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'run a second time leaves one role and one database',
    async () => {
      await inNamedDatabase(async (name, url) => {
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: url });
        await bootstrap({ adminUrl: adminUrl(), migratorUrl: url });

        const roles = await rows(adminUrl(), `SELECT 1 FROM pg_roles WHERE rolname = 'migrator'`);
        const databases = await rows(adminUrl(), 'SELECT 1 FROM pg_database WHERE datname = $1', [
          name,
        ]);
        expect(roles).toHaveLength(1);
        expect(databases).toHaveLength(1);
        const [session] = await rows<{ who: string }>(url, 'SELECT current_user AS who');
        expect(session).toEqual({ who: 'migrator' });
      });
    },
    LONG_TIMEOUT,
  );
});

describe('a role of the cluster', () => {
  // `migrator` is there before any test runs, so the bootstrap never has to create it here. The same
  // function is given a role that does not exist.
  test(
    'is created when missing, with exactly its rights and its password, and is one role after a second run',
    async () => {
      const role = `test_role_${randomBytes(6).toString('hex')}`;
      const password = randomBytes(12).toString('hex');
      const attributes = (): Promise<
        { login: boolean; superuser: boolean; creates: boolean; bypasses: boolean }[]
      > =>
        rows(
          adminUrl(),
          `SELECT rolcanlogin AS login, rolsuper AS superuser, rolcreaterole OR rolcreatedb AS creates,
                  rolbypassrls AS bypasses
             FROM pg_roles WHERE rolname = '${role}'`,
        );
      const connectAs = async (secret: string): Promise<void> => {
        const address = new URL(withDatabase(migratorUrl(), home));
        address.username = role;
        address.password = secret;
        const client = new pg.Client({ connectionString: address.toString() });
        await client.connect();
        await client.end();
      };
      // A database of its own to connect to: the two a cluster starts with let no role in.
      const home = `test_home_${randomBytes(6).toString('hex')}`;
      try {
        expect(await attributes()).toEqual([]);
        await withClient(adminUrl(), async (client) => {
          await client.query(`create database ${client.escapeIdentifier(home)} template template0`);
        });

        await withClient(adminUrl(), (client) =>
          ensureRole(client, role, { bypassRowSecurity: false }, password),
        );
        await withClient(adminUrl(), (client) =>
          ensureRole(client, role, { bypassRowSecurity: false }, password),
        );

        expect(await attributes()).toEqual([
          { login: true, superuser: false, creates: false, bypasses: false },
        ]);
        await connectAs(password);
        await expect(connectAs(`${password}x`)).rejects.toThrow();
        // No role of the platform is let into the cluster's own database.
        await expect(
          (async () => {
            const address = new URL(withDatabase(migratorUrl(), 'postgres'));
            address.username = role;
            address.password = password;
            const client = new pg.Client({ connectionString: address.toString() });
            await client.connect();
            await client.end();
          })(),
        ).rejects.toMatchObject({ code: '42501' });

        await withClient(adminUrl(), (client) =>
          ensureRole(client, role, { bypassRowSecurity: true }, password),
        );
        expect((await attributes())[0]?.bypasses).toBe(true);
        await expect(
          withClient(adminUrl(), (client) =>
            ensureRole(client, role, { bypassRowSecurity: false }, 'with a space'),
          ),
        ).rejects.toThrow(/printable ASCII/);
      } finally {
        await withClient(adminUrl(), async (client) => {
          await client.query(
            `drop database if exists ${client.escapeIdentifier(home)} with (force)`,
          );
          await client.query(`drop role if exists ${client.escapeIdentifier(role)}`);
        });
      }
    },
    LONG_TIMEOUT,
  );
});

describe('reset', () => {
  test(
    'leaves a database with the ledger and no other table of an earlier state',
    async () => {
      await inNamedDatabase(async (_name, url) => {
        const directory = mkdtempSync(join(tmpdir(), 'migrations-'));
        try {
          writeFileSync(join(directory, '0001_alpha.sql'), 'CREATE TABLE alpha (id integer);\n');
          const migrations = readMigrations(directory);
          await bootstrap({ adminUrl: adminUrl(), migratorUrl: url });
          // A table of an earlier state, and a ledger row that no file backs.
          await rows(url, 'CREATE TABLE leftover (id integer)');
          await rows(
            url,
            `CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`,
          );
          await rows(url, `INSERT INTO schema_migration (name, checksum) VALUES ('0009_old', 'x')`);

          await reset({ adminUrl: adminUrl(), migratorUrl: url, migrations });

          const tables = await rows<{ table_name: string }>(
            url,
            `SELECT table_name FROM information_schema.tables
             WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY table_name`,
          );
          expect(tables.map((row) => row.table_name)).toEqual(['alpha', 'schema_migration']);
          const ledger = await rows<{ name: string; checksum: string }>(
            url,
            'SELECT name, checksum FROM schema_migration ORDER BY name',
          );
          expect(ledger).toEqual([{ name: '0001_alpha', checksum: migrations[0]?.checksum }]);
        } finally {
          rmSync(directory, { recursive: true, force: true });
        }
      });
    },
    LONG_TIMEOUT,
  );
});
