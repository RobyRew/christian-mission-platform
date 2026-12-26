/**
 * What the two routes behind a field that completes answer, against the seeded database (src/pages/admin/complete;
 * docs/slices/P1-23.md, section 9): the people of the season in the frame and the places a team can be made for, each
 * in the reach of the list it is of. Who may ask at all is the guard's (routes.test.ts, route-matrix.test.ts).
 */
import type { APIContext } from 'astro';
import type { Actor } from '@platform/core/access/authorize';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import { teamsInOrder } from '@platform/season/teams/order';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import type { Answer } from '../src/components/panel/complete-shape.ts';
import { MOST_ANSWERS } from '../src/components/panel/complete-answers.ts';
import { takeSearch } from '../src/components/search/limit.ts';
import { POST as people } from '../src/pages/admin/complete/people.ts';
import { POST as places } from '../src/pages/admin/complete/places.ts';
import { asStaff } from '../src/staff.ts';
import { whileSecret } from './support/secret.ts';

const LONG_TIMEOUT = 180_000;
/** The season of before, which the coordinator of the seed does not reach. */
const ELSEWHERE = '5eed0002-0000-4000-8000-000000000002';
const THIS_SEASON = '5eed0002-0000-4000-8000-000000000001';

let database: MigratedDatabase;
let app: pg.Pool;
const staff = new Map<string, Actor>();

const owner = <T>(work: (client: pg.Client) => Promise<T>): Promise<T> =>
  withClient(database.urls.admin, work);

function actorNamed(name: string): Actor {
  const actor = staff.get(name);
  if (actor === undefined) throw new Error(`${name} was not loaded`);
  return actor;
}

type Route = typeof people | typeof places;

/** A question of `name` to a route, as the field sends it. */
async function ask(
  route: Route,
  name: string,
  words: string,
  query = '',
  pool: pg.Pool = app,
): Promise<Response> {
  const path = route === people ? '/admin/complete/people' : '/admin/complete/places';
  const url = new URL(`https://app.example.org${path}${query}`);
  const actor = actorNamed(name);
  const body = new URLSearchParams({ words }).toString();
  const context = {
    url,
    request: new Request(url, {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'content-length': String(body.length),
      },
    }),
    cookies: { get: () => undefined },
    locals: {
      requestId: 'example-request',
      access: { session: { sub: 'example' }, person: actor.person, actor, decision: undefined },
      services: () => ({ pool }),
    },
  } as unknown as APIContext;
  return route(context);
}

async function answersOf(...asked: Parameters<typeof ask>): Promise<Answer[]> {
  const response = await ask(...asked);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return ((await response.json()) as { answers: Answer[] }).answers;
}
const namesOf = async (...asked: Parameters<typeof ask>): Promise<string[]> =>
  (await answersOf(...asked)).map((each) => each.name);

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  app = createPool(database.urls.app, 4);
  for (const person of SEED_PEOPLE) {
    const actor = await loadActor(app, person.id, { secondFactor: true });
    if (actor !== undefined) staff.set(person.givenName, actor);
  }
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

let mark = '0';
beforeEach(async () => {
  mark = await owner(async (client) => {
    const { rows } = await client.query<{ last: string }>(
      'select coalesce(max(id), 0)::text as last from data_access_event',
    );
    return rows[0]?.last ?? '0';
  });
});

describe('the people of the season in the frame', () => {
  test('are found by their name, with a line and no number and no address', async () => {
    const [sofia, ...others] = await answersOf(people, 'Ana', 'SOFIA');
    expect(others).toEqual([]);
    expect(sofia).toMatchObject({ name: 'Sofía Example', initials: 'SE' });
    expect(sofia?.value).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(sofia)).not.toMatch(/7700900|@|tel:|mailto:/);
  });

  // docs/slices/P1-24.md, 2.3, rule 5.
  test('are placed and nothing more while the teams are a secret', async () => {
    const [open] = await answersOf(people, 'Ana', 'nadia');
    expect(open?.detail).toContain('Example Village North');
    const [secret] = await whileSecret(database.urls.admin, () =>
      answersOf(people, 'Ana', 'nadia'),
    );
    expect(secret?.name).toBe(open?.name);
    expect(secret?.detail).toMatch(/placed$/);
    expect(JSON.stringify(secret)).not.toContain('Village North');
  });

  test('carry the id the field of the page posts: the person’s, or the application’s', async () => {
    const [person] = await answersOf(people, 'Ana', 'sofia');
    const [application] = await answersOf(people, 'Ana', 'sofia', '?of=application');
    const rows = await owner(
      async (client) =>
        (
          await client.query<{ person: string }>(
            'select person_id::text as person from application where id = $1',
            [application?.value],
          )
        ).rows,
    );
    expect(rows).toEqual([{ person: person?.value }]);
  });

  test('are those of the season its address names, and of none out of reach', async () => {
    expect(await namesOf(people, 'Ana', 'elena')).toEqual(['Elena Example']);
    expect(await namesOf(people, 'Ana', 'elena', `?season=${ELSEWHERE}`)).toEqual([]);
    const id = (await answersOf(people, 'Ana', 'elena', '?of=application'))[0]?.value;
    const move = (to: string): Promise<string> =>
      owner(async (client) => {
        await client.query('begin');
        // What an application is does not change, which a trigger keeps.
        await client.query('set local session_replication_role = replica');
        await client.query('alter table application disable trigger user');
        const { rows } = await client.query<{ before: string }>(
          'select season_id::text as before from application where id = $1',
          [id],
        );
        await client.query('update application set season_id = $2 where id = $1', [id, to]);
        await client.query('alter table application enable trigger user');
        await client.query('commit');
        return rows[0]?.before ?? '';
      });
    const before = await move(ELSEWHERE);
    try {
      expect(await namesOf(people, 'Ana', 'elena', `?season=${ELSEWHERE}`)).toEqual([
        'Elena Example',
      ]);
      // The coordinator of the other season asks for this one, and is answered of their own.
      for (const query of ['', `?season=${ELSEWHERE}`]) {
        expect(await namesOf(people, 'Sam', 'elena', query), query).toEqual([]);
      }
    } finally {
      await move(before);
    }
  });

  test('are no more than a list holds, and leave the record of a search without its words', async () => {
    expect((await answersOf(people, 'Ana', 'example')).length).toBeLessThanOrEqual(MOST_ANSWERS);
    await answersOf(people, 'Ana', 'sofia');
    const left = await owner(
      async (client) =>
        (
          await client.query<{ subject: string; filter: Record<string, unknown> }>(
            'select subject, filter from data_access_event where id > $1 order by id',
            [mark],
          )
        ).rows,
    );
    expect(left.map((each) => each.subject)).toContain('application');
    for (const each of left) expect(each.filter['search']).toBe(true);
    expect(JSON.stringify(left).toLowerCase()).not.toContain('sof');
  });
});

/** A place that has a team in the season elsewhere, and none in this one. */
async function usedElsewhere(name: string): Promise<void> {
  await owner(async (client) => {
    await client.query('begin');
    const { rows } = await client.query<{ id: string }>(
      'insert into location (name) values ($1) returning id::text',
      [name],
    );
    await client.query('alter table team disable trigger user');
    await client.query('insert into team (season_id, location_id, name) values ($1, $2, $3)', [
      ELSEWHERE,
      rows[0]?.id,
      `${name} team`,
    ]);
    await client.query('alter table team enable trigger user');
    await client.query('commit');
  });
}

describe('the places a team can be made for', () => {
  test('are found by their name; one that has a team this season opens it', async () => {
    const [north] = await answersOf(places, 'Ana', 'village north');
    expect(north?.name).toBe('Example Village North');
    expect(north?.detail).toMatch(/has a team already$/i);
    expect(north?.href).toMatch(/^\/teams\/[0-9a-f-]{36}\?season=[0-9a-f-]{36}$/);
  });

  test('that are free come before those that are not, and say when a team was there', async () => {
    const id = await owner(async (client) => {
      await client.query('begin');
      const { rows } = await client.query<{ id: string }>(
        `insert into location (name, place) values ('Example Village Away', 'Far') returning id::text`,
      );
      // Its season is archived, whose teams a trigger keeps as they are.
      await client.query('alter table team disable trigger user');
      await client.query(
        `insert into team (season_id, location_id, name) values ($1, $2, 'Example Away')`,
        [ELSEWHERE, rows[0]?.id],
      );
      await client.query('alter table team enable trigger user');
      await client.query('commit');
      return rows[0]?.id ?? '';
    });
    const answers = await answersOf(places, 'Ana', 'example village');
    expect(answers[0]).toEqual({
      value: id,
      name: 'Example Village Away',
      detail: 'Far, a team was here in 2025',
    });
    const open = answers.map((each) => each.href !== undefined);
    expect(open).toContain(true);
    expect(open).toEqual([...open].sort((one, other) => Number(one) - Number(other)));
    // Whoever does not reach that season is told of no team there.
    const [away] = await answersOf(places, 'Sam', 'village away');
    expect(away).toEqual({ value: id, name: 'Example Village Away', detail: 'Far' });
    await owner((client) =>
      client.query('update location set archived = true where id = $1', [id]),
    );
    expect(await namesOf(places, 'Ana', 'village away')).toEqual([]);
  });

  test('say nothing of a season to come, where no team has been yet', async () => {
    const elsewhere = async (day: string, to: string): Promise<void> => {
      await owner(async (client) => {
        await client.query('begin');
        await client.query('alter table season disable trigger user');
        await client.query('update season set starts_on = $2, ends_on = $3 where id = $1', [
          ELSEWHERE,
          day,
          to,
        ]);
        await client.query('alter table season enable trigger user');
        await client.query('commit');
      });
    };
    const [before] = await owner(
      async (client) =>
        (
          await client.query<{ day: string; to: string }>(
            'select starts_on::text as day, ends_on::text as to from season where id = $1',
            [ELSEWHERE],
          )
        ).rows,
    );
    await usedElsewhere('Example Hill Later');
    const detail = async (): Promise<string | undefined> =>
      (await answersOf(places, 'Ana', 'hill later'))[0]?.detail;
    expect(await detail()).toBe('A team was here in 2025');
    await elsewhere('2099-08-03', '2099-08-09');
    try {
      expect(await detail()).toBeUndefined();
    } finally {
      await elsewhere(before?.day ?? '', before?.to ?? '');
    }
  });

  test('called exactly what was typed come before all others, though a team is there', async () => {
    await owner((client) =>
      client.query(
        `insert into location (name)
         select 'Example Village North ' || n from generate_series(1, $1) as n`,
        [MOST_ANSWERS + 1],
      ),
    );
    const answers = await answersOf(places, 'Ana', 'EXAMPLE village north');
    expect(answers).toHaveLength(MOST_ANSWERS);
    // Cut off, the name would be offered as a new place.
    expect(answers[0]?.name).toBe('Example Village North');
    expect(answers[0]?.href).toBeDefined();
    await owner((client) =>
      client.query(`delete from location where name like 'Example Village North %'`),
    );
  });

  test('the teams of a season have their order from when they were made', async () => {
    const made = await owner(
      async (client) =>
        (
          await client.query<{ id: string; season: string }>(
            `select id::text, season_id::text as season from team
              where season_id <> $1 order by season_id, created_at, id`,
            [ELSEWHERE],
          )
        ).rows,
    );
    const [first] = made;
    const teams = await asStaff(app, actorNamed('Ana'), 'teams.read', (client) =>
      teamsInOrder(client, [first?.season ?? '']),
    );
    expect(teams.map((each) => each.id)).toEqual(
      made.filter((each) => each.season === first?.season).map((each) => each.id),
    );
    expect(teams.map((each) => each.order)).toEqual(teams.map((_, index) => index));
  });
});

describe('a role made in the role editor', () => {
  let made = 0;
  /** Claire, who has no other role, holds `permission` alone in the season, for as long as `work` runs. */
  async function withOnly(permission: string, season: string, work: () => Promise<void>) {
    const claire = SEED_PEOPLE.find((each) => each.givenName === 'Claire');
    if (claire === undefined) throw new Error('Claire is not in the seed');
    made += 1;
    const role = `example_role_${String(made)}`;
    await owner(async (client) => {
      await client.query(`insert into role (key, name) values ($1, 'One thing')`, [role]);
      await client.query(`insert into role_scope (role, scope_type) values ($1, 'season')`, [role]);
      await client.query('insert into role_permission (role, permission) values ($1, $2)', [
        role,
        permission,
      ]);
      await client.query(
        `insert into role_assignment (person_id, role, scope_type, season_id, reason, active)
         values ($1, $2, 'season', $3, 'Helps for a while', true)`,
        [claire.id, role, season],
      );
    });
    try {
      const actor = await loadActor(app, claire.id, { secondFactor: true });
      if (actor === undefined) throw new Error('Claire was not loaded');
      staff.set('Claire', actor);
      await work();
    } finally {
      await owner((client) =>
        client.query('update role_assignment set revoked_at = now() where role = $1', [role]),
      );
    }
  }

  test('that reads applications completes the people of its season and of no other', async () => {
    await withOnly('applications.read', THIS_SEASON, async () => {
      expect(await namesOf(people, 'Claire', 'elena')).toEqual(['Elena Example']);
    });
    await withOnly('applications.read', ELSEWHERE, async () => {
      for (const query of ['', `?season=${THIS_SEASON}`]) {
        expect(await namesOf(people, 'Claire', 'elena', query), query).toEqual([]);
      }
    });
  });

  test('that manages teams completes places, and hears of no team out of its reach', async () => {
    await usedElsewhere('Example Hill Far');
    const far = async (name: string): Promise<Answer | undefined> =>
      (await answersOf(places, name, 'hill far'))[0];
    expect((await far('Ana'))?.detail).toBe('A team was here in 2025');
    await withOnly('teams.manage', THIS_SEASON, async () => {
      expect((await far('Claire'))?.name).toBe('Example Hill Far');
      expect((await far('Claire'))?.detail).toBeUndefined();
    });
  });

  test('that manages teams is not answered with people', async () => {
    await withOnly('teams.manage', THIS_SEASON, async () => {
      expect(await namesOf(people, 'Claire', 'elena')).toEqual([]);
    });
  });
});

describe('a question', () => {
  test('of one letter, or of none, is answered with nothing and reads nothing', async () => {
    const sent = vi.spyOn(pg.Client.prototype, 'query');
    for (const words of ['', 's', ' s ', '%']) {
      expect(await answersOf(people, 'Ana', words), words).toEqual([]);
    }
    expect(sent).not.toHaveBeenCalled();
    sent.mockRestore();
  });

  test('that cannot be answered is not answered with nobody', async () => {
    const down = {
      connect: () => Promise.reject(new Error('The database is not there')),
    } as unknown as pg.Pool;
    for (const route of [people, places]) {
      const response = await ask(route, 'Ana', 'example', '', down);
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ answers: [] });
    }
  });

  test('that is too long is not read', async () => {
    const response = await ask(people, 'Ana', 'a'.repeat(5000));
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ answers: [] });
  });

  test('is asked as often as a person may search, and out of the same measure', async () => {
    const { person } = actorNamed('Ana');
    for (let index = 0; index < 1000 && takeSearch(person).allowed; index += 1);
    const response = await ask(places, 'Ana', 'example');
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await response.json()).toEqual({ answers: [] });
  });
});
