import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { type ActorContext, withContext } from '../src/context.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P0-02b.md, acceptance tests 29 to 32: a context says what limits it, and the database answers
// a policy that does not name those conditions as if the context opened nothing.

const LONG_TIMEOUT = 60_000;
const PERSON = '5ca1e001-0000-4000-8000-000000000001';
const OTHER = '5ca1e001-0000-4000-8000-000000000002';
const SEASON = '5ca1e000-0000-4000-8000-00000000000a';
const REGION = '5ca1e000-0000-4000-8000-0000000000a1';
const TEAM = '5ca1e000-0000-4000-8000-0000000000a2';

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase();
  // A table of the test's own, as a later slice would make one: forced row security and two policies, one
  // that names no condition and one that holds "addressed to the actor" by comparing a column.
  await withClient(database.urls.migrator, async (client) => {
    await client.query(`
      create table test_message (
        id integer primary key,
        addressed_to uuid not null
      );
      alter table test_message enable row level security;
      alter table test_message force row level security;
      create policy test_message_plain on test_message for select to app_rw
        using (ctx_has('inbox.manage'));
      create policy test_message_addressed on test_message for select to app_rw
        using (ctx_has('inbox.manage', array['addressed_to_actor']) and addressed_to = ctx_person());
      grant select on test_message to app_rw;
    `);
  });
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `insert into test_message (id, addressed_to) values (1, $1), (2, $2), (3, $2)`,
      [PERSON, OTHER],
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

const actor = (changes: Partial<ActorContext> = {}): ActorContext => ({
  person: PERSON,
  permissions: ['inbox.manage'],
  regions: [REGION],
  seasons: [SEASON],
  teams: [TEAM],
  ...changes,
});

/** One value read inside a transaction that acts for the context. */
async function read<T>(context: ActorContext, expression: string): Promise<T> {
  return withClient(database.urls.app, (client) =>
    withContext(client, { actor: context }, async (inside) => {
      const found = (await inside.query(`select ${expression} as value`)) as {
        rows: { value: T }[];
      };
      const value = found.rows[0]?.value;
      if (value === undefined) throw new Error('The query gave no row.');
      return value;
    }),
  );
}

describe('a context without conditions', () => {
  test(
    'answers a policy that names none: the permission, and the places',
    async () => {
      expect(await read(actor(), `ctx_has('inbox.manage')`)).toBe(true);
      expect(await read(actor(), `ctx_has('money.view')`)).toBe(false);
      expect(await read(actor(), `ctx_seasons()::text[]`)).toEqual([SEASON]);
      expect(await read(actor(), `ctx_regions()::text[]`)).toEqual([REGION]);
      expect(await read(actor(), `ctx_teams()::text[]`)).toEqual([TEAM]);
      expect(await read(actor(), `ctx_conditions()`)).toEqual([]);
      // A policy that holds a condition nobody asked of it is answered all the same.
      expect(await read(actor(), `ctx_has('inbox.manage', array['addressed_to_actor'])`)).toBe(
        true,
      );
    },
    LONG_TIMEOUT,
  );
});

describe('a context with conditions', () => {
  const limited = actor({ conditions: ['addressed_to_actor'] });

  test(
    'answers a policy that names none as if it opened nothing, and still says who acts',
    async () => {
      expect(await read(limited, `ctx_has('inbox.manage')`)).toBe(false);
      expect(await read(limited, `ctx_seasons()::text[]`)).toEqual([]);
      expect(await read(limited, `ctx_regions()::text[]`)).toEqual([]);
      expect(await read(limited, `ctx_teams()::text[]`)).toEqual([]);
      expect(await read(limited, `ctx_person()::text`)).toBe(PERSON);
      expect(await read(limited, `ctx_conditions()`)).toEqual(['addressed_to_actor']);
      expect(await read(limited, `ctx_has('inbox.manage', null)`)).toBe(false);
      expect(await read(limited, `ctx_seasons(null)::text[]`)).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'answers a policy that names every one of them, and one that names more',
    async () => {
      const held = `array['addressed_to_actor']`;
      const more = `array['minors_only', 'addressed_to_actor']`;

      expect(await read(limited, `ctx_has('inbox.manage', ${held})`)).toBe(true);
      expect(await read(limited, `ctx_has('inbox.manage', ${more})`)).toBe(true);
      expect(await read(limited, `ctx_seasons(${held})::text[]`)).toEqual([SEASON]);
      expect(await read(limited, `ctx_regions(${held})::text[]`)).toEqual([REGION]);
      expect(await read(limited, `ctx_teams(${held})::text[]`)).toEqual([TEAM]);
      // The permission still has to be one the context holds.
      expect(await read(limited, `ctx_has('money.view', ${held})`)).toBe(false);
    },
    LONG_TIMEOUT,
  );

  test(
    'does not answer a policy that names another condition, or only one of two',
    async () => {
      const two = actor({ conditions: ['application_submitted', 'season_not_archived'] });

      expect(await read(limited, `ctx_has('inbox.manage', array['minors_only'])`)).toBe(false);
      expect(await read(limited, `ctx_teams(array['minors_only'])::text[]`)).toEqual([]);
      expect(await read(two, `ctx_has('inbox.manage', array['season_not_archived'])`)).toBe(false);
      expect(
        await read(
          two,
          `ctx_has('inbox.manage', array['season_not_archived', 'application_submitted'])`,
        ),
      ).toBe(true);
    },
    LONG_TIMEOUT,
  );
});

describe('a table under row security', () => {
  const ids = async (context: ActorContext): Promise<number[]> =>
    withClient(database.urls.app, (client) =>
      withContext(client, { actor: context }, async (inside) => {
        const found = (await inside.query(`select id from test_message order by id`)) as {
          rows: { id: number }[];
        };
        return found.rows.map((row) => row.id);
      }),
    );

  test(
    'shows every row to an actor who holds the permission plainly',
    async () => {
      expect(await ids(actor())).toEqual([1, 2, 3]);
    },
    LONG_TIMEOUT,
  );

  test(
    'shows an actor who holds it under a condition only what the policy that holds the condition lets through',
    async () => {
      expect(await ids(actor({ conditions: ['addressed_to_actor'] }))).toEqual([1]);
    },
    LONG_TIMEOUT,
  );

  test(
    'shows nothing to an actor limited by a condition no policy holds',
    async () => {
      expect(await ids(actor({ conditions: ['entered_by_treasurer'] }))).toEqual([]);
      expect(await ids(actor({ conditions: ['addressed_to_actor', 'minors_only'] }))).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'shows nothing without a context, and nothing to an actor without the permission',
    async () => {
      const outside = await withClient(database.urls.app, async (client) => {
        const found = await client.query<{ id: number }>(`select id from test_message`);
        return found.rows;
      });

      expect(outside).toEqual([]);
      expect(await ids(actor({ permissions: [] }))).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('the policies of the schema', () => {
  test(
    'ask ctx_has, never the list of permissions itself, which says nothing of conditions',
    async () => {
      const found = await withClient(database.urls.admin, async (client) => {
        const policies = await client.query<{ name: string }>(
          `select tablename || '.' || policyname as name
             from pg_policies
            where schemaname = 'public'
              and (coalesce(qual, '') ~ 'ctx_permissions' or coalesce(with_check, '') ~ 'ctx_permissions')`,
        );
        return policies.rows.map((row) => row.name);
      });

      expect(found).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});
