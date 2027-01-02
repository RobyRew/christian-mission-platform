/**
 * 0107_page_visits.sql against a database: how often a page of the site is opened, as `web_ro` adds to it and as
 * `app_rw` reads it (docs/slices/P1-22.md, repair 40), and the one case more of `season_guard`, by which whoever edits
 * the pages writes the opening of Home and nothing else of a season (P1-22, section 7, question 3). Each person is one
 * of the personas of the plan's matrix, in the context a route of `app` makes for them. Rows are prepared and read back
 * through the superuser; the names are invented.
 */
import { plainContext } from '@platform/core/access/authorize';
import type { PermissionKey } from '@platform/core/access/catalogue';
import { actorOf, expectedAccess, PERSONAS } from '@platform/core/access/harness';
import { ORGANISATION } from '@platform/core/access/scopes';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { createPool, withClient } from '../src/client.ts';
import { type Context, withContext } from '../src/context.ts';
import { readPageVisits } from '../src/reports/statistics.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 60_000;
const DENIED = '42501';
/** The constraint the guard of a season's writes answers with (0016). */
const GUARD = 'season_guard';
const INVALID_ARGUMENT = '22023';
const ACCEPTED = 'accepted';

const TOLD = '5eed0108-0001-4000-8000-000000000001';
const DRAFT = '5eed0108-0001-4000-8000-000000000002';
const PAST = '5eed0108-0001-4000-8000-000000000003';
const PICTURE = '5eed0108-0002-4000-8000-000000000001';

let database: MigratedDatabase;
let app: pg.Pool;

async function admin<T extends object = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query<T>(text, values)).rows,
  );
}

/** What became of a statement: `accepted`, the constraint that refused it, or the code it is refused with. */
async function outcome(work: Promise<unknown>): Promise<string> {
  return work.then(
    () => ACCEPTED,
    (error: unknown) => {
      const { constraint, code } = error as { constraint?: string; code?: string };
      return constraint ?? code ?? String(error);
    },
  );
}

const onItsOwn = (url: string, text: string, values: unknown[] = []): Promise<string> =>
  outcome(withClient(url, (client) => client.query(text, values)));

/** The context a route of `app` makes for this persona and this permission. */
function contextOf(name: string, permission: PermissionKey): Context {
  const who = PERSONAS.find((each) => each.name === name);
  const actor = who === undefined ? undefined : actorOf(who);
  if (actor === undefined) throw new Error(`No persona ${name} with a session`);
  return { actor: plainContext(actor, permission) };
}

/** Everybody who can hold a session. */
const PEOPLE = PERSONAS.filter((who) => who.person !== undefined);

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  app = createPool(database.urls.app, 2);
  for (const who of PEOPLE)
    await admin(
      `insert into person (id, given_name, family_name, source) values ($1, $2, 'Example', 'staff')`,
      [who.person, who.name.slice(0, 40)],
    );
  await admin(`insert into page (key) values ('home'), ('about') on conflict do nothing`);
}, LONG_TIMEOUT);

afterAll(async () => {
  await app.end();
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// The visits of a page
// ---------------------------------------------------------------------------------------------------------

describe('count_page_visit', () => {
  const rows = (): Promise<{ today: boolean; page: string; count: number }[]> =>
    admin(
      `select day = (now() at time zone 'UTC')::date as today, page, count::int as count
         from page_visit order by day, page`,
    );
  const count = (...pages: string[]): Promise<void> =>
    withClient(database.urls.web, async (client) => {
      for (const page of pages) await client.query('select count_page_visit($1)', [page]);
    });

  beforeEach(async () => {
    await admin('delete from page_visit');
  });

  test('adds one to the row of today and of the page', async () => {
    await count('home', 'about', 'home');
    expect(await rows()).toEqual([
      { today: true, page: 'about', count: 1 },
      { today: true, page: 'home', count: 2 },
    ]);
  });

  test('visits that arrive together are each counted', async () => {
    await Promise.all(Array.from({ length: 8 }, () => count('home')));
    expect(await rows()).toEqual([{ today: true, page: 'home', count: 8 }]);
  });

  test('a name that is no page of the site counts nothing, and none at all is refused', async () => {
    await count('example-page', '');
    expect(await rows()).toEqual([]);
    expect(await onItsOwn(database.urls.web, 'select count_page_visit(null)')).toBe(
      INVALID_ARGUMENT,
    );
  });

  test('a row holds a day, a page and a count, and no other column', async () => {
    const columns = await admin<{ name: string }>(
      `select column_name::text as name from information_schema.columns
        where table_schema = 'public' and table_name = 'page_visit' order by ordinal_position`,
    );
    expect(columns.map((column) => column.name)).toEqual(['day', 'page', 'count']);
  });

  test('the public site counts and reads nothing; the other services do not count', async () => {
    for (const text of [
      'select * from page_visit',
      `insert into page_visit (day, page) values (current_date, 'home')`,
      'delete from page_visit',
      'select * from page_visit_figures(current_date, current_date)',
    ])
      expect(await onItsOwn(database.urls.web, text), text).toBe(DENIED);
    for (const url of [database.urls.app, database.urls.worker])
      for (const text of [`select count_page_visit('home')`, 'select * from page_visit'])
        expect(await onItsOwn(url, text), text).toBe(DENIED);
    expect(await rows()).toEqual([]);
  });
});

describe('page_visit_figures', () => {
  const NOON = new Date('2027-03-10T12:00:00Z');

  beforeAll(async () => {
    await admin('delete from page_visit');
    await admin(
      `insert into page_visit (day, page, count) values
         ('2027-03-10', 'home', 5), ('2027-03-04', 'home', 2), ('2027-03-03', 'home', 90),
         ('2027-03-11', 'home', 70), ('2027-03-09', 'about', 1)`,
    );
  });

  const read = (context: Context): Promise<Record<string, number>> =>
    withContext(app, context, async (client) =>
      Object.fromEntries(await readPageVisits(client, 7, NOON)),
    );

  test('the visits of a page are those of the seven days up to today', async () => {
    expect(await read(contextOf('director', 'statistics.visits'))).toEqual({ home: 7, about: 1 });
  });

  test('answers whoever the plan lets see the visits of the site, and nobody else', async () => {
    for (const who of PEOPLE) {
      const allowed = expectedAccess(who, 'statistics.visits', ORGANISATION);
      const plainly = allowed.allowed && allowed.conditions.length === 0 && who.secondFactor;
      const figures = await read(contextOf(who.name, 'statistics.visits'));
      expect(figures, who.name).toEqual(plainly ? { home: 7, about: 1 } : {});
    }
    // Holding another permission opens nothing, for whoever may see them too.
    expect(await read(contextOf('director', 'content.manage'))).toEqual({});
  });
});

// ---------------------------------------------------------------------------------------------------------
// Home's opening, which belongs to a season
// ---------------------------------------------------------------------------------------------------------

describe('a season written by whoever edits the pages', () => {
  beforeAll(async () => {
    await admin(
      `insert into media_asset (id, kind, content_type, hash, byte_size, uploaded_by)
       values ($1, 'image', 'image/png', repeat('a', 64), 2048, $2)`,
      [PICTURE, PEOPLE[0]?.person],
    );
  });

  beforeEach(async () => {
    await admin('delete from season_state_text where season_id = any ($1)', [[TOLD, DRAFT, PAST]]);
    await admin('delete from season where id = any ($1)', [[TOLD, DRAFT, PAST]]);
    for (const [id, slug, state] of [
      [TOLD, 'example-told', 'registration_open'],
      [DRAFT, 'example-draft', 'draft'],
      [PAST, 'example-past', 'archived'],
    ])
      await admin(
        `insert into season (id, slug, name, time_zone, state, registration_opens_on, registration_closes_on,
                             starts_on, ends_on)
         values ($1, $2, '{"en":"Example"}', 'Europe/Bucharest', $3, '2027-01-06', '2027-05-01',
                 '2027-07-01', '2027-07-20')`,
        [id, slug, state],
      );
  });

  const write = (context: Context, set: string, id = TOLD, by = 1): Promise<string> =>
    outcome(
      withContext(app, context, async (client) => {
        const { rowCount } = await client.query(
          `update season set ${set}, version = version + $2 where id = $1`,
          [id, by],
        );
        if (rowCount !== 1) throw new Error('no row');
      }),
    );

  /** The picture with its description, and the version that a write of the words raises. */
  const OPENING = [
    `hero_asset_id = '${PICTURE}', hero_alt = '{"en":"Example hills"}'`,
    'updated_at = now()',
  ] as const;
  /** One of each other thing a season holds. */
  const REST = [
    `name = '{"en":"Another"}'`,
    `place = '{"en":"Example place"}'`,
    `starts_on = '2027-07-06'`,
    `registration_closes_on = '2027-06-01'`,
    `state = 'preparation'`,
    `featured = true`,
    `auto_advance = not auto_advance`,
    `time_zone = 'Europe/Madrid'`,
    `training_venue = 'Example hall'`,
    `hero_asset_id = '${PICTURE}', name = '{"en":"Another"}'`,
  ] as const;

  test('the opening is written by each role the plan lets edit the pages, and by no other', async () => {
    for (const who of PEOPLE) {
      const allowed = expectedAccess(who, 'content.manage', ORGANISATION);
      const plainly = allowed.allowed && allowed.conditions.length === 0 && who.secondFactor;
      for (const set of OPENING)
        expect(await write(contextOf(who.name, 'content.manage'), set), `${who.name}: ${set}`).toBe(
          plainly ? ACCEPTED : GUARD,
        );
    }
  });

  test('nothing else of the season is, whoever it is that edits the pages', async () => {
    for (const name of ['editor', 'director', 'coordinator of the organisation', 'system admin'])
      for (const set of REST)
        expect(await write(contextOf(name, 'content.manage'), set), `${name}: ${set}`).toBe(GUARD);
    expect(
      await admin(
        'select version, name, state::text as state, featured from season where id = $1',
        [TOLD],
      ),
    ).toEqual([
      { version: 1, name: { en: 'Example' }, state: 'registration_open', featured: false },
    ]);
  });

  test('a season visitors were not told of, and one that is put away, are not there for them', async () => {
    for (const id of [DRAFT, PAST]) {
      expect(await write(contextOf('editor', 'content.manage'), OPENING[0], id)).toBe(GUARD);
      expect(await write(contextOf('director', 'content.manage'), OPENING[0], id)).toBe(GUARD);
    }
    // Whoever prepares the season writes it under the permission of the seasons, as before.
    expect(await write(contextOf('director', 'seasons.manage'), OPENING[0], DRAFT)).toBe(ACCEPTED);
  });

  test('a write raises the version by one, as every write of a season', async () => {
    for (const by of [0, 2])
      expect(
        await write(contextOf('editor', 'content.manage'), OPENING[0], TOLD, by),
        String(by),
      ).toBe(GUARD);
  });

  test('the permission of the seasons opens what it opened', async () => {
    expect(await write(contextOf('director', 'seasons.manage'), REST[0])).toBe(ACCEPTED);
    expect(await write(contextOf('editor', 'seasons.manage'), OPENING[0])).toBe(GUARD);
  });
});
