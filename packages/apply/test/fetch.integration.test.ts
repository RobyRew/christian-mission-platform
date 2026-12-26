/**
 * Who fetches a person who arrives, as the office reads and sets it and as the person reads it (src/trip/fetch.ts;
 * docs/slices/P1-22.md, section 6, item 4). The rules of the database are tried in
 * packages/db/test/arrivals-figures.integration.test.ts; here the calls of the code run over it, as `app_rw` in a
 * context made by hand. The seed gives the season summer-camps-2027 with accepted people. Names are invented.
 */
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../../db/src/client.ts';
import { type Context, withContext } from '../../db/src/context.ts';
import { seed } from '../../db/src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from '../../db/test/support/database.ts';
import { isTripError } from '../src/trip/errors.ts';
import {
  type Fetcher,
  listFetchCandidates,
  readOwnFetchers,
  readSeasonArrivals,
  setFetcher,
} from '../src/trip/fetch.ts';

const LONG_TIMEOUT = 240_000;

let database: MigratedDatabase;
let pool: pg.Pool;
let season: string;
let actor: string;
let driver: string;
let arrival: { application: string; person: string };

async function rows<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

async function one<T>(text: string, values: unknown[] = []): Promise<T> {
  const [row] = await rows<T>(text, values);
  if (row === undefined) throw new Error('The statement the test relies on returned no row');
  return row;
}

const person = (givenName: string): Promise<{ id: string }> =>
  one(
    `insert into person (given_name, family_name, source) values ($1, 'Corn', 'staff') returning id::text as id`,
    [givenName],
  );

const office = (seasons = [season]): Context => ({
  actor: {
    person: actor,
    purpose: 'applications.read',
    permissions: [],
    regions: [],
    seasons,
    teams: [],
  },
});
const own = (id: string): Context => ({
  actor: { person: id, permissions: [], regions: [], seasons: [], teams: [] },
});

async function setting(
  fetcher: Fetcher | null,
  version: number,
  context = office(),
  application = arrival.application,
): Promise<string> {
  try {
    await withContext(pool, context, (client) =>
      setFetcher(client, { application, version, fetcher }),
    );
    return 'done';
  } catch (error) {
    if (isTripError(error)) return [error.code, ...(error.fields ?? [])].join(' ');
    throw error;
  }
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 2);
  ({ id: season } = await one<{ id: string }>(
    `select id::text as id from season where slug = 'summer-camps-2027'`,
  ));
  ({ id: actor } = await person('Olga'));
  ({ id: driver } = await person('Pavel'));
  await rows(
    `insert into role_assignment (person_id, role, scope_type, season_id, active)
     values ($1, 'coordinator', 'season', $2, true)`,
    [driver, season],
  );
  arrival = await one(
    `select a.id::text as application, a.person_id::text as person
       from application a join travel_details t on t.application_id = a.id
      where a.season_id = $1 and a.status = 'accepted' order by a.id limit 1`,
    [season],
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('who fetches a person who arrives (fetch.ts)', () => {
  test('nobody at first: every person with travel is in the map, and the person reads nothing', async () => {
    const { travel, fetches } = await withContext(pool, office(), (client) =>
      readSeasonArrivals(client, season),
    );
    const given = travel.rows.filter((row) => row.travel !== null).map((row) => row.application);
    expect(given).toContain(arrival.application);
    expect([...fetches.keys()].sort()).toEqual(given.sort());
    expect(fetches.get(arrival.application)).toEqual({
      person: null,
      name: null,
      setAt: null,
      version: 0,
    });
    expect(await withContext(pool, own(arrival.person), readOwnFetchers)).toEqual(new Map());
  });

  test('the office may ask one of its own; the reading of the list is recorded with its number', async () => {
    const people = await withContext(pool, office(), (client) =>
      listFetchCandidates(client, season),
    );
    expect(people).toContainEqual({
      id: driver,
      givenName: 'Pavel',
      familyName: 'Corn',
      office: true,
    });
    expect(people.map(({ id }) => id)).not.toContain(actor);
    expect(
      await rows(
        `select row_count, filter from data_access_event where actor_person = $1 and subject = 'person'`,
        [actor],
      ),
    ).toEqual([{ row_count: people.length, filter: { season_id: season } }]);
    await expect(
      withContext(pool, office(), (client) => listFetchCandidates(client, 'summer-camps-2027')),
    ).rejects.toMatchObject({ code: 'not_found' });
  });

  test('set against the version read; the person then reads a name alone, and the change is recorded without one', async () => {
    expect(await setting({ person: driver }, 0)).toBe('done');
    expect(await setting({ words: 'A neighbour' }, 0)).toBe('stale');
    const fetchOf = async () =>
      (
        await withContext(pool, office(), (client) => readSeasonArrivals(client, season))
      ).fetches.get(arrival.application);
    expect(await fetchOf()).toMatchObject({ person: driver, name: 'Pavel Corn', version: 1 });
    expect(await withContext(pool, own(arrival.person), readOwnFetchers)).toEqual(
      new Map([[arrival.application, 'Pavel Corn']]),
    );
    expect(await withContext(pool, own(driver), readOwnFetchers)).toEqual(new Map());

    // Between the two locks somebody of the office is still named. Somebody of a team is not: they may be the leader of
    // the team the person has not opened yet.
    const { id: member } = await one<{ id: string }>(
      `insert into team_member (team_id, season_id, person_id, function)
       select t.id, t.season_id, $2, 'helper' from team t where t.season_id = $1 order by t.id limit 1
       on conflict (season_id, person_id) do update set opened_at = null, opened_how = null
       returning id::text as id`,
      [season, arrival.person],
    );
    await rows(
      `insert into team_opening (season_id, way, opens_at) values ($1, 'now', now() - interval '1 hour')
       on conflict (season_id) do update set way = 'now', opens_at = now() - interval '1 hour'`,
      [season],
    );
    expect(await withContext(pool, own(arrival.person), readOwnFetchers)).toEqual(
      new Map([[arrival.application, 'Pavel Corn']]),
    );
    const ofTeam = await one<{ id: string; name: string }>(
      `select p.id::text as id, p.given_name || ' ' || p.family_name as name
         from arrival_drivers($1) d join person p on p.id = d.person
        where not d.office and p.id <> $2 order by p.id limit 1`,
      [season, arrival.person],
    );
    expect(await setting({ person: ofTeam.id }, 1)).toBe('done');
    expect(await withContext(pool, own(arrival.person), readOwnFetchers)).toEqual(
      new Map([[arrival.application, null]]),
    );
    await rows(`update team_member set opened_at = now(), opened_how = 'pressed' where id = $1`, [
      member,
    ]);
    expect(await withContext(pool, own(arrival.person), readOwnFetchers)).toEqual(
      new Map([[arrival.application, ofTeam.name]]),
    );

    expect(await setting({ words: 'A neighbour' }, 2)).toBe('done');
    expect(await fetchOf()).toMatchObject({ person: null, name: 'A neighbour', version: 3 });
    expect(await setting(null, 3)).toBe('done');
    expect(await fetchOf()).toMatchObject({ person: null, name: null, version: 4 });
    expect(await withContext(pool, own(arrival.person), readOwnFetchers)).toEqual(new Map());
    expect(
      await rows(
        `select entity, fields from audit_event
          where action = 'travel_details.fetch' and entity_id = $1 order by id`,
        [arrival.application],
      ),
    ).toEqual([
      { entity: 'travel_details', fields: ['fetcher_id'] },
      { entity: 'travel_details', fields: ['fetcher_id'] },
      { entity: 'travel_details', fields: ['fetcher_name'] },
      { entity: 'travel_details', fields: ['fetcher_id'] },
    ]);
  });

  test('refused by its reason: nobody to ask, out of reach, no application', async () => {
    expect(await setting({ person: actor }, 4)).toBe('invalid fetcher');
    expect(
      await setting({ person: driver }, 4, office(['5eed0002-0000-4000-8000-0000000000ff'])),
    ).toBe('not_found');
    expect(await setting({ person: driver }, 4, own(arrival.person))).toBe('not_found');
    expect(await setting({ person: driver }, 0, office(), 'none')).toBe('not_found');
  });
});
