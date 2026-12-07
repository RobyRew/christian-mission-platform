import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { TABLE_CLASSES } from '../src/classes.ts';
import { TABLES } from '../src/schema.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P0-02c.md, part 2, acceptance test 42 (decision 18): the table in which the session helper's
// PostgreSQL store keeps the sessions of `app`, with the helper's columns and indexes under the platform's
// name, of class C1 without row security, written by `app_rw` alone.

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

async function rows<T extends Record<string, unknown>>(
  url: string,
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withClient(url, async (client) => (await client.query<T>(text, values)).rows);
}

/** The SQLSTATE a statement ends with; fails the test when the statement goes through. */
async function refusal(url: string, text: string, values: unknown[] = []): Promise<string> {
  return withClient(url, async (client) => {
    try {
      await client.query(text, values);
    } catch (error) {
      return (error as { code?: string }).code ?? 'none';
    }
    throw new Error('the statement was not refused');
  });
}

describe('42. the table app_session', () => {
  test(
    '42. has the five columns of the helper, with their types and nullability, and the id as its key',
    async () => {
      const columns = await rows<{ name: string; type: string; nullable: string }>(
        database.urls.admin,
        `select column_name as name, data_type as type, is_nullable as nullable
           from information_schema.columns
          where table_schema = 'public' and table_name = 'app_session'
          order by ordinal_position`,
      );
      expect(columns).toEqual([
        { name: 'id', type: 'text', nullable: 'NO' },
        { name: 'data', type: 'text', nullable: 'NO' },
        { name: 'created_at', type: 'bigint', nullable: 'NO' },
        { name: 'expires_at', type: 'bigint', nullable: 'NO' },
        { name: 'user_key', type: 'text', nullable: 'YES' },
      ]);

      const key = await rows<{ column: string }>(
        database.urls.admin,
        `select a.attname as column
           from pg_constraint c
           join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
          where c.conrelid = 'public.app_session'::regclass and c.contype = 'p'`,
      );
      expect(key).toEqual([{ column: 'id' }]);
    },
    LONG_TIMEOUT,
  );

  test(
    '42. has the two indexes of the helper, one on user_key and one on expires_at, beside its key',
    async () => {
      const indexes = await rows<{ name: string; columns: string[]; unique: boolean }>(
        database.urls.admin,
        `select ic.relname as name,
                array(select a.attname::text
                        from unnest(i.indkey) with ordinality as k(attnum, position)
                        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
                       order by k.position) as columns,
                i.indisunique as unique
           from pg_index i
           join pg_class ic on ic.oid = i.indexrelid
          where i.indrelid = 'public.app_session'::regclass and not i.indisprimary
          order by 1`,
      );
      expect(indexes).toEqual([
        { name: 'app_session_expires_at', columns: ['expires_at'], unique: false },
        { name: 'app_session_user_key', columns: ['user_key'], unique: false },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    '42. has no row security, neither enabled nor forced, and no policy',
    async () => {
      const table = await rows<{ enabled: boolean; forced: boolean }>(
        database.urls.admin,
        `select relrowsecurity as enabled, relforcerowsecurity as forced
           from pg_class where oid = 'public.app_session'::regclass`,
      );
      expect(table).toEqual([{ enabled: false, forced: false }]);
      const policies = await rows<{ n: number }>(
        database.urls.admin,
        `select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = 'app_session'`,
      );
      expect(policies).toEqual([{ n: 0 }]);
    },
    LONG_TIMEOUT,
  );

  test(
    '42. may be selected, inserted into, updated and deleted from by app_rw, outside any context',
    async () => {
      const now = Date.now();
      await rows(
        database.urls.app,
        `insert into app_session (id, data, created_at, expires_at, user_key) values ($1, $2, $3, $4, null)`,
        ['row-one', 'sealed-one', now, now + 60_000],
      );
      await rows(database.urls.app, `update app_session set user_key = $2 where id = $1`, [
        'row-one',
        'key-one',
      ]);
      expect(
        await rows<{ id: string; data: string; user_key: string | null }>(
          database.urls.app,
          `select id, data, user_key from app_session where id = $1`,
          ['row-one'],
        ),
      ).toEqual([{ id: 'row-one', data: 'sealed-one', user_key: 'key-one' }]);
      await rows(database.urls.app, `delete from app_session where id = $1`, ['row-one']);
      expect(
        await rows<{ n: number }>(
          database.urls.admin,
          `select count(*)::int as n from app_session where id = $1`,
          ['row-one'],
        ),
      ).toEqual([{ n: 0 }]);
    },
    LONG_TIMEOUT,
  );

  test(
    '42. may not be selected, inserted into, updated or deleted from by web_ro or worker_rw',
    async () => {
      const now = Date.now();
      // A row for the update and the delete to find, so that a refusal is the right's and not an empty table's.
      await rows(
        database.urls.admin,
        `insert into app_session (id, data, created_at, expires_at, user_key) values ($1, $2, $3, $4, $5)`,
        ['row-kept', 'sealed-kept', now, now + 60_000, 'key-kept'],
      );
      for (const [role, url] of [
        ['web_ro', database.urls.web],
        ['worker_rw', database.urls.worker],
      ] as const) {
        expect(await refusal(url, `select count(*) from app_session`), role).toBe(
          INSUFFICIENT_PRIVILEGE,
        );
        expect(
          await refusal(
            url,
            `insert into app_session (id, data, created_at, expires_at) values ($1, 'x', 0, 0)`,
            [`row-${role}`],
          ),
          role,
        ).toBe(INSUFFICIENT_PRIVILEGE);
        expect(
          await refusal(url, `update app_session set data = 'changed' where id = 'row-kept'`),
          role,
        ).toBe(INSUFFICIENT_PRIVILEGE);
        expect(await refusal(url, `delete from app_session where id = 'row-kept'`), role).toBe(
          INSUFFICIENT_PRIVILEGE,
        );
      }
      expect(
        await rows<{ data: string }>(
          database.urls.admin,
          `select data from app_session where id = 'row-kept'`,
        ),
      ).toEqual([{ data: 'sealed-kept' }]);
    },
    LONG_TIMEOUT,
  );

  test(
    '42. grants app_rw the four rights, and web_ro and worker_rw none, as has_table_privilege reads them',
    async () => {
      const rights = await rows<{ role: string; privilege: string }>(
        database.urls.admin,
        `select r.role, p.privilege
           from unnest(array['app_rw', 'web_ro', 'worker_rw']) as r(role)
           cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p(privilege)
          where has_table_privilege(r.role, 'public.app_session', p.privilege)
          order by 1, 2`,
      );
      expect(rights).toEqual([
        { role: 'app_rw', privilege: 'DELETE' },
        { role: 'app_rw', privilege: 'INSERT' },
        { role: 'app_rw', privilege: 'SELECT' },
        { role: 'app_rw', privilege: 'UPDATE' },
      ]);
    },
    LONG_TIMEOUT,
  );

  test('42. is in the class list as C1, and described in the schema', () => {
    expect(TABLE_CLASSES['app_session']).toBe('C1');
    expect(Object.keys(TABLES)).toContain('app_session');
  });
});
