import { randomUUID } from 'node:crypto';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { ContextError, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// What the review of the slice asked for (docs/slices/P0-02a.md, "After the review").

let database: MigratedDatabase;
const ana = randomUUID();
const sam = randomUUID();

async function on<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

async function people(client: { query: pg.Client['query'] }): Promise<string[]> {
  const found = await client.query<{ given_name: string }>(
    'select given_name from person order by given_name',
  );
  return found.rows.map((row) => row.given_name);
}

beforeAll(async () => {
  database = await migratedDatabase();
  await on(database.urls.admin, async (client) => {
    await client.query(
      `insert into person (id, given_name, family_name, source) values ($1, 'Ana', 'Example', 'self'), ($2, 'Sam', 'Example', 'self')`,
      [ana, sam],
    );
    await client.query(
      `insert into audit_event (actor_system, action, entity) values ('digest', 'test', 'person')`,
    );
  });
}, 60_000);

afterAll(async () => {
  await database.drop();
}, 60_000);

const actor = (person: string) => ({
  actor: { person, permissions: [], regions: [], seasons: [], teams: [] },
});

describe('a context and the connection it is written on', () => {
  test('is refused on a connection that is in a transaction already, which is left as it was', async () => {
    await on(database.urls.app, async (client) => {
      await client.query('begin');
      await client.query(`select set_config('application_name', 'outer', true)`);

      await expect(withContext(client, actor(ana), people)).rejects.toBeInstanceOf(ContextError);

      // Still inside the caller's transaction: what it set there is still set.
      const still = await client.query<{ name: string }>(
        `select current_setting('application_name') as name`,
      );
      expect(still.rows[0]?.name).toBe('outer');
      await client.query('rollback');
    });
  });

  test('leaves nothing of a value the connection carried from before: a job with no person reads no person', async () => {
    await on(database.urls.app, async (client) => {
      // A value set for the whole session, as a careless caller might leave it.
      await client.query(`select set_config('platform.person', $1, false)`, [sam]);

      expect(await withContext(client, { system: 'digest' }, people)).toEqual([]);
      expect(await withContext(client, actor(ana), people)).toEqual(['Ana']);
    });
  });

  test('takes one connection out of a pool, gives it back, and leaves no context on it', async () => {
    const pool = new pg.Pool({ connectionString: database.urls.app, max: 2 });
    try {
      expect(await withContext(pool, actor(ana), people)).toEqual(['Ana']);

      expect(pool.idleCount).toBe(pool.totalCount);
      expect(await people(pool)).toEqual([]);
      // Two at once, each on its own connection, each with its own context.
      const [first, second] = await Promise.all([
        withContext(pool, actor(ana), people),
        withContext(pool, actor(sam), people),
      ]);
      expect([first, second]).toEqual([['Ana'], ['Sam']]);
    } finally {
      await pool.end();
    }
  });
});

describe('the record tables', () => {
  test('refuse a change from a superuser whose session says it replays changes from elsewhere', async () => {
    await on(database.urls.admin, async (client) => {
      await client.query(`set session_replication_role = replica`);

      await expect(client.query(`update audit_event set action = 'changed'`)).rejects.toThrow(
        /record table/,
      );
      await expect(client.query(`delete from audit_event`)).rejects.toThrow(/record table/);
      await expect(client.query(`truncate audit_event`)).rejects.toThrow(/record table/);
    });
    const left = await on(database.urls.admin, (client) =>
      client.query<{ action: string }>('select action from audit_event'),
    );
    expect(left.rows.map((row) => row.action)).toEqual(['test']);
  });

  test('have their six triggers, each set to fire always', async () => {
    const triggers = await on(database.urls.admin, (client) =>
      client.query<{ name: string; fires: string }>(
        `select tgname as name, tgenabled as fires
           from pg_trigger
          where not tgisinternal and tgrelid in ('audit_event'::regclass, 'data_access_event'::regclass)
          order by tgname`,
      ),
    );

    expect(triggers.rows).toEqual([
      { name: 'audit_event_actor', fires: 'A' },
      { name: 'audit_event_no_change', fires: 'A' },
      { name: 'audit_event_no_truncate', fires: 'A' },
      { name: 'data_access_event_actor', fires: 'A' },
      { name: 'data_access_event_no_change', fires: 'A' },
      { name: 'data_access_event_no_truncate', fires: 'A' },
    ]);
  });

  test('refuse a list of fields or a filter beyond its bound', async () => {
    await on(database.urls.admin, async (client) => {
      const tooMany = Array.from({ length: 101 }, (_, index) => `f${String(index)}`);
      await expect(
        client.query(
          `insert into audit_event (actor_system, action, entity, fields) values ('digest', 'a', 'b', $1)`,
          [tooMany],
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        client.query(
          `insert into data_access_event (actor_system, kind, subject, filter, row_count) values ('digest', 'read', 'person', $1, 0)`,
          [JSON.stringify({ q: 'x'.repeat(4000) })],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });
  });
});

describe('a context and the transaction that wrote it', () => {
  test('is not read when it was left on the connection for the whole session', async () => {
    await on(database.urls.app, async (client) => {
      // Everything a context holds, set for the session, with the moment of the transaction that set it.
      await client.query(
        `select set_config('platform.person', $1, false), set_config('platform.at', now()::text, false)`,
        [ana],
      );

      // A later statement is a transaction of its own, begun at another moment.
      expect(await people(client)).toEqual([]);
      await client.query('begin');
      expect(await people(client)).toEqual([]);
      await client.query('rollback');
    });
  });

  test('gives a record its actor, whatever the statement would say', async () => {
    await on(database.urls.app, async (client) => {
      await withContext(client, actor(sam), (inside) =>
        inside.query(`insert into audit_event (action, entity) values ('read', 'person')`),
      );
    });
    const last = await on(database.urls.admin, (client) =>
      client.query<{ actor_person: string | null; actor_system: string | null }>(
        'select actor_person, actor_system from audit_event order by id desc limit 1',
      ),
    );

    expect(last.rows[0]).toEqual({ actor_person: sam, actor_system: null });
  });
});

describe('what no role of the platform may do in its database', () => {
  test.each(['web', 'app', 'worker', 'backup'] as const)(
    '%s creates no large object',
    async (role) => {
      await on(database.urls[role], async (client) => {
        await expect(client.query('select lo_create(0)')).rejects.toMatchObject({ code: '42501' });
        await expect(client.query(`select lo_from_bytea(0, '\\x00'::bytea)`)).rejects.toMatchObject(
          { code: '42501' },
        );
      });
    },
  );
});

describe('a text in the languages of the platform', () => {
  const season = (name: unknown): Promise<unknown> =>
    on(database.urls.admin, (client) =>
      client.query(
        `insert into season (slug, name, time_zone) values ($1, $2, 'Europe/Bucharest')`,
        [`s-${randomUUID().slice(0, 8)}`, JSON.stringify(name)],
      ),
    );

  test('takes English alone, and English with Romanian and Spanish', async () => {
    await season({ en: 'Summer mission' });
    await season({ en: 'Summer mission', ro: 'Misiunea de vară', es: 'Misión de verano' });
  });

  test.each([
    ['a language that is not one of the three', { en: 'Summer', fr: 'Été' }],
    ['a number in place of a text', { en: 'Summer', ro: 5 }],
    ['an object in place of a text', { en: 'Summer', es: {} }],
    ['an empty text', { en: 'Summer', ro: '' }],
    ['a text of 201 characters', { en: 'x'.repeat(201) }],
    ['a list', ['Summer']],
    ['a bare text', 'Summer'],
  ])('refuses %s', async (_what, name) => {
    await expect(season(name)).rejects.toMatchObject({ code: '23514' });
  });
});
