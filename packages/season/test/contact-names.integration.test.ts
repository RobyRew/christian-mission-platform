/**
 * Added by the lead after the mutation checks of part 1 (docs/slices/P1-01.md, decision 6): the policy of
 * `person` that lets a context made for `seasons.manage` read the people who are contacts reaches the
 * contacts of the seasons it opens, and no others. The seed makes Sam the East contact of its season.
 */
import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { SEED_PEOPLE, SEED_SEASON_CONTACTS, SEED_SEASONS } from '../../db/src/seed/data.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { organisationManager, seasonManager } from './support/contexts.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;
let reader: string;
let contact: string;
let season: string;
let other: string;

function seeded(givenName: string): string {
  const found = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (found === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return found.id;
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  reader = seeded('Dan');
  contact = SEED_SEASON_CONTACTS[0]?.personId ?? '';
  season = SEED_SEASONS[0]?.id ?? '';
  other = randomUUID();
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `insert into season (id, slug, name, time_zone) values ($1, 'other-season-2028', '{"en":"Other"}', 'Europe/Madrid')`,
      [other],
    );
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** The ids of `person` rows the staff application's role reads of the contact, inside `context`. */
async function contactSeenUnder(context: Context): Promise<string[]> {
  return withClient(database.urls.app, (client) =>
    withContext(client, context, async (inner) => {
      const result = await inner.query<{ id: string }>('select id from person where id = $1', [
        contact,
      ]);
      return result.rows.map((row) => row.id);
    }),
  );
}

describe('the names of the contacts', () => {
  test('the seed holds the contact this test reads, and the reader is not that person', () => {
    expect(contact).not.toBe('');
    expect(contact).not.toBe(reader);
  });

  test('a context made for seasons.manage in the season reads its contact', async () => {
    expect(await contactSeenUnder(seasonManager(reader, [season]))).toEqual([contact]);
  });

  test('a context made for seasons.manage for the organisation reads it', async () => {
    expect(await contactSeenUnder(organisationManager(reader))).toEqual([contact]);
  });

  test('a context made for seasons.manage in another season does not', async () => {
    expect(await contactSeenUnder(seasonManager(reader, [other]))).toEqual([]);
  });
});
