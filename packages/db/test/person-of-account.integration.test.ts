import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../src/client.ts';
import { SEED_PEOPLE } from '../src/seed/data.ts';
import { SEED_LIFECYCLE } from '../src/seed/lifecycle.ts';
import { seed } from '../src/seed/seed.ts';
import { SEED_TEAMS } from '../src/seed/teams.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

// docs/slices/P0-02c.md, acceptance tests 20 and 21 (decision 12): the function that finds a person from an
// account, and who may run it. Each test file works in a database of its own.

const LONG_TIMEOUT = 60_000;
const INSUFFICIENT_PRIVILEGE = '42501';

let database: MigratedDatabase;

/** The seeded person with the account `sub`. */
function seeded(sub: string): string {
  const found = SEED_PEOPLE.find((each) => each.accountSub === sub);
  if (found === undefined) throw new Error(`The seed has no person with the account ${sub}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** What `person_of_account` gives for `sub` on a connection of `url`. */
async function lookup(url: string, sub: string | null): Promise<string | null> {
  return withClient(url, async (client) => {
    const result = await client.query<{ found: string | null }>(
      'select person_of_account($1::text) as found',
      [sub],
    );
    return result.rows[0]?.found ?? null;
  });
}

/** The code of the error a statement ends with; fails the test when the statement goes through. */
async function refusalCode(url: string, text: string, values: unknown[] = []): Promise<string> {
  return withClient(url, async (client) => {
    try {
      await client.query(text, values);
    } catch (error) {
      return (error as { code?: string }).code ?? '';
    }
    throw new Error(`the statement was not refused: ${text}`);
  });
}

describe('person_of_account', () => {
  test('gives the id of the seeded person for their account, as app_rw', async () => {
    expect(await lookup(database.urls.app, 'user-ana')).toBe(seeded('user-ana'));
    expect(await lookup(database.urls.app, 'user-sam')).toBe(seeded('user-sam'));
  });

  test.each([
    ['an account no person has', 'user-nobody'],
    ['an empty text', ''],
    ['null', null],
    ['a pattern, which is compared as text and not as a pattern', 'user-%'],
    ['a pattern of one character', 'user-an_'],
    ['the account in another case', 'USER-ANA'],
  ])('gives null for %s', async (_name, sub) => {
    expect(await lookup(database.urls.app, sub)).toBeNull();
  });

  test('is refused to web_ro and to worker_rw, and is not given to PUBLIC', async () => {
    for (const url of [database.urls.web, database.urls.worker]) {
      expect(await refusalCode(url, 'select person_of_account($1::text)', ['user-ana'])).toBe(
        INSUFFICIENT_PRIVILEGE,
      );
    }
  });

  test('leaves app_rw reading no row of person outside a context', async () => {
    const found = await withClient(database.urls.app, (client) =>
      client.query('select id from person'),
    );
    expect(found.rows).toEqual([]);
  });

  test('lets migrator read the rows of person, and neither change nor add one', async () => {
    const before = await withClient(database.urls.admin, (client) =>
      client.query<{ id: string; given_name: string }>(
        'select id, given_name from person order by id',
      ),
    );
    // With the person an erasure left (docs/slices/P4-02.md).
    expect(before.rows).toHaveLength(
      SEED_PEOPLE.length + SEED_TEAMS.people.length + SEED_LIFECYCLE.people.length,
    );

    const read = await withClient(database.urls.migrator, (client) =>
      client.query<{ id: string }>('select id from person order by id'),
    );
    expect(read.rows.map((row) => row.id)).toEqual(before.rows.map((row) => row.id));

    expect(
      await refusalCode(
        database.urls.migrator,
        `insert into person (given_name, family_name, source) values ('Eve', 'Example', 'staff')`,
      ),
    ).toBe(INSUFFICIENT_PRIVILEGE);

    // No policy lets migrator see a row to update: the statement is refused or changes no row.
    const changed = await withClient(database.urls.migrator, async (client) => {
      try {
        const result = await client.query(`update person set given_name = 'Changed'`);
        return result.rowCount;
      } catch (error) {
        return (error as { code?: string }).code;
      }
    });
    expect([0, INSUFFICIENT_PRIVILEGE]).toContain(changed);

    const after = await withClient(database.urls.admin, (client) =>
      client.query<{ id: string; given_name: string }>(
        'select id, given_name from person order by id',
      ),
    );
    expect(after.rows).toEqual(before.rows);
  });
});
