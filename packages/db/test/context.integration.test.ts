import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { withContext } from '../src/context.ts';
import type { ActorContext } from '../src/context.ts';
import { migratedDatabase } from './support/database.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;

let database: Migrated | undefined;

// The database of this file, or a failed test when beforeAll could not make it.
function db(): Migrated {
  if (database === undefined) throw new Error('The migrated database is missing.');
  return database;
}

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database?.drop();
}, LONG_TIMEOUT);

// Opens a connection to the given address, hands it to work and closes it afterwards.
async function connected<T>(url: string, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

// Awaits a promise that is expected to reject and hands back what it rejected with.
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('the promise resolved without an error');
}

// The PostgreSQL error code of an error, or undefined when it carries none.
function codeOf(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return typeof error.code === 'string' ? error.code : undefined;
  }
  return undefined;
}

interface Fixture {
  ana: string;
  sam: string;
  season: string;
  /** The ids of each person's assignments, as text. */
  anaAssignments: string[];
  samAssignments: string[];
}

// Puts in, through the superuser, two people, a season and assignments for both, so that a reader who sees
// more than their own rows would show.
async function fixture(): Promise<Fixture> {
  const ana = randomUUID();
  const sam = randomUUID();
  const season = randomUUID();
  return connected(db().urls.admin, async (client) => {
    const person = `insert into person (id, given_name, family_name, birth_date, country, city, locale, source)
                    values ($1, $2, $3, '1990-04-12', 'RO', 'Cluj', 'ro', 'self')`;
    await client.query(person, [ana, 'Ana', 'Pop']);
    await client.query(person, [sam, 'Sam', 'Reed']);
    await client.query(
      `insert into season (id, slug, name, kind, time_zone, featured, state,
                           registration_opens_on, registration_closes_on, training_day, starts_on, ends_on,
                           evaluation_day, training_venue, training_address, training_hour)
       values ($1, $2, '{"en": "Summer mission", "ro": "Misiunea de vară"}', 'mission', 'Europe/Bucharest',
               false, 'draft', '2027-03-01', '2027-05-01', '2027-06-05', '2027-07-01', '2027-07-15',
               '2027-08-01', 'Church hall', 'Strada Mare 1', '10:00')`,
      [season, `summer-${season.slice(0, 8)}`],
    );
    const assign = async (personId: string, scope: 'org' | 'season'): Promise<string> => {
      const result = await client.query<{ id: string }>(
        `insert into role_assignment (person_id, role, scope_type, season_id, starts_at)
         values ($1, 'coordinator', $2, $3, now()) returning id::text as id`,
        [personId, scope, scope === 'season' ? season : null],
      );
      const row = result.rows[0];
      if (row === undefined) throw new Error('The assignment was not put in.');
      return row.id;
    };
    const anaAssignments = [await assign(ana, 'org'), await assign(ana, 'season')];
    const samAssignments = [await assign(sam, 'org')];
    return { ana, sam, season, anaAssignments, samAssignments };
  });
}

function actorFor(person: string, season: string): ActorContext {
  return { person, permissions: [], regions: [], seasons: [season], teams: [] };
}

async function personIds(client: pg.Client | pg.PoolClient): Promise<string[]> {
  const result = await client.query<{ id: string }>(
    'select id::text as id from person order by id',
  );
  return result.rows.map((row) => row.id);
}

async function assignmentIds(client: pg.Client | pg.PoolClient): Promise<string[]> {
  const result = await client.query<{ id: string }>(
    'select id::text as id from role_assignment order by id',
  );
  return result.rows.map((row) => row.id);
}

describe('the context and row security', () => {
  test(
    'with no context app_rw reads no row of person and of role_assignment, and gets no error',
    async () => {
      await fixture();
      await connected(db().urls.app, async (client) => {
        expect(await personIds(client)).toEqual([]);
        expect(await assignmentIds(client)).toEqual([]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    "with an actor's context app_rw reads exactly that person's row and that person's assignments",
    async () => {
      const { ana, season, anaAssignments } = await fixture();
      await connected(db().urls.app, async (client) => {
        await withContext(client, { actor: actorFor(ana, season) }, async (inside) => {
          expect(await personIds(inside)).toEqual([ana]);
          expect(await assignmentIds(inside)).toEqual([...anaAssignments].sort());
        });
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'the context ends with its transaction: after a commit and after a rollback the same connection reads nothing again',
    async () => {
      const { ana, season } = await fixture();
      await connected(db().urls.app, async (client) => {
        await withContext(client, { actor: actorFor(ana, season) }, async (inside) => {
          expect(await personIds(inside)).toEqual([ana]);
        });
        // After the commit.
        expect(await personIds(client)).toEqual([]);
        expect(await assignmentIds(client)).toEqual([]);

        const thrown = new Error('ends the transaction with a rollback');
        const error = await rejection(
          withContext(client, { actor: actorFor(ana, season) }, async (inside) => {
            expect(await personIds(inside)).toEqual([ana]);
            throw thrown;
          }),
        );
        expect(error).toBe(thrown);
        // After the rollback.
        expect(await personIds(client)).toEqual([]);
        expect(await assignmentIds(client)).toEqual([]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'two connections with two contexts each read their own',
    async () => {
      const { ana, sam, season, anaAssignments, samAssignments } = await fixture();
      // Each side reads once, waits until the other has read too, and reads again, so that both
      // transactions and both contexts are open at the same moment.
      let arrived = 0;
      let release: () => void = () => undefined;
      const bothRead = new Promise<void>((resolve) => {
        release = resolve;
      });
      const side = (person: string) =>
        connected(db().urls.app, (client) =>
          withContext(client, { actor: actorFor(person, season) }, async (inside) => {
            const first = {
              people: await personIds(inside),
              assignments: await assignmentIds(inside),
            };
            arrived += 1;
            if (arrived === 2) release();
            await bothRead;
            const second = {
              people: await personIds(inside),
              assignments: await assignmentIds(inside),
            };
            return [first, second];
          }),
        );

      const [anaReads, samReads] = await Promise.all([side(ana), side(sam)]);

      for (const reads of anaReads) {
        expect(reads).toEqual({ people: [ana], assignments: [...anaAssignments].sort() });
      }
      for (const reads of samReads) {
        expect(reads).toEqual({ people: [sam], assignments: [...samAssignments].sort() });
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'withContext passes on what work returns, and what it throws after rolling back',
    async () => {
      const { ana, season } = await fixture();
      await connected(db().urls.app, async (client) => {
        // A session-wide setting changed inside the transaction is kept by a commit and undone by a
        // rollback, which tells the two apart without a table app_rw could write to.
        const before = await client.query<{ name: string }>(
          `select current_setting('application_name') as name`,
        );
        const original = before.rows[0]?.name ?? '';

        const value = { answer: 42 };
        const returned = await withContext(
          client,
          { actor: actorFor(ana, season) },
          async (inside) => {
            await inside.query(`select set_config('application_name', 'committed-marker', false)`);
            return value;
          },
        );
        expect(returned).toBe(value);
        const kept = await client.query<{ name: string }>(
          `select current_setting('application_name') as name`,
        );
        expect(kept.rows[0]?.name).toBe('committed-marker');
        await client.query(`select set_config('application_name', $1, false)`, [original]);

        const thrown = new Error('thrown by work');
        const error = await rejection(
          withContext(client, { actor: actorFor(ana, season) }, async (inside) => {
            await inside.query(
              `select set_config('application_name', 'rolled-back-marker', false)`,
            );
            throw thrown;
          }),
        );
        expect(error).toBe(thrown);
        const after = await client.query<{ name: string }>(
          `select current_setting('application_name') as name`,
        );
        expect(after.rows[0]?.name).toBe(original);
        // No transaction is left open: the first statement of a transaction sees its own start time.
        const open = await client.query<{ fresh: boolean }>(
          'select statement_timestamp() = transaction_timestamp() as fresh',
        );
        expect(open.rows[0]?.fresh).toBe(true);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a context written by hand with a value that is not a UUID makes the query fail',
    async () => {
      await fixture();
      await connected(db().urls.app, async (client) => {
        await client.query('begin');
        try {
          // With the moment of the transaction, as the helper writes it: without it the context is not
          // read at all.
          await client.query(
            `select set_config('platform.at', now()::text, true), set_config('platform.person', 'not-a-uuid', true)`,
          );
          const error = await rejection(client.query('select id from person'));
          expect(codeOf(error)).toBe('22P02');
        } finally {
          await client.query('rollback');
        }
      });
    },
    LONG_TIMEOUT,
  );

  test(
    "app_rw cannot insert or delete a person, change what is not a person's own to change, or write a role_assignment, with or without a context",
    async () => {
      const { ana, sam, season, anaAssignments } = await fixture();
      const assignment = anaAssignments[0];
      if (assignment === undefined) throw new Error('Ana has no assignment.');
      const statements: [string, unknown[]][] = [
        [
          `insert into person (given_name, family_name, locale, source) values ('Eve', 'Stone', 'en', 'self')`,
          [],
        ],
        // A column the application holds no right on. The columns an application copies to its person
        // are granted since docs/slices/P1-12.md (decision 26), and row security decides those below.
        [`update person set source = 'staff' where id = $1`, [ana]],
        [`delete from person where id = $1`, [ana]],
        [
          `insert into role_assignment (person_id, role, scope_type, starts_at) values ($1, 'coordinator', 'org', now())`,
          [ana],
        ],
        [`update role_assignment set role = 'changed' where id = $1`, [assignment]],
        [`delete from role_assignment where id = $1`, [assignment]],
      ];

      await connected(db().urls.app, async (client) => {
        for (const [text, values] of statements) {
          // Without a context.
          expect(codeOf(await rejection(client.query(text, values)))).toBe('42501');
          // With Ana's own context, under which she reads both rows.
          const error = await rejection(
            withContext(client, { actor: actorFor(ana, season) }, (inside) =>
              inside.query(text, values),
            ),
          );
          expect(codeOf(error)).toBe('42501');
        }

        // A granted column of a person: no row is changed without a context, nor in the context of
        // another person. (That a person changes their own row is P1-12's, and tested with it.)
        const rename = `update person set given_name = 'Changed' where id = $1`;
        expect((await client.query(rename, [ana])).rowCount).toBe(0);
        const asSam = await withContext(client, { actor: actorFor(sam, season) }, (inside) =>
          inside.query(rename, [ana]),
        );
        expect(asSam.rowCount).toBe(0);
      });

      // The rows are as they were.
      await connected(db().urls.admin, async (client) => {
        const person = await client.query<{ given_name: string }>(
          'select given_name from person where id = $1',
          [ana],
        );
        expect(person.rows).toEqual([{ given_name: 'Ana' }]);
        const rows = await client.query<{ role: string }>(
          'select role from role_assignment where id = $1',
          [assignment],
        );
        expect(rows.rows).toEqual([{ role: 'coordinator' }]);
        const eve = await client.query(`select id from person where given_name = 'Eve'`);
        expect(eve.rows).toEqual([]);
        const count = await client.query<{ n: number }>(
          'select count(*)::int as n from role_assignment where person_id = $1',
          [ana],
        );
        expect(count.rows[0]?.n).toBe(anaAssignments.length);
      });
    },
    LONG_TIMEOUT,
  );
});
