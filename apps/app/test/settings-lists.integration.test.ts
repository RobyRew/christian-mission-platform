/**
 * The lists of Settings and of Money over the seeded database as `app_rw` (docs/slices/P1-23.md, section 5): the seasons
 * a place had a team in and who is told which, a place and a kind of expense put away and brought back, how many came from
 * each church and who may count them, two records of one church merged by name and parted again, a region with the key it
 * is given, a subject of the contact form taken away and put back as it was, and the rates of a day written from one form.
 */
import { mergeChurch, unmergeChurch } from '@platform/apply/people/churches';
import type { Actor } from '@platform/core/access/authorize';
import { actorOf, PERSONAS } from '@platform/core/access/harness';
import { listCategories } from '@platform/season/finance/categories';
import { listRates } from '@platform/season/finance/rates';
import { listRegions } from '@platform/season/store';
import { loadActor } from '@platform/db/actor';
import { createPool, withClient } from '@platform/db/client';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { namesRead, performRegion } from '../src/components/churches/regions.ts';
import { performCategoryAction } from '../src/components/finance/actions.ts';
import { performRateAction } from '../src/components/finance/rates/actions.ts';
import { loadRoutes } from '../src/components/inbox/load.ts';
import { performRouteAction } from '../src/components/inbox/route-actions.ts';
import { performChurch } from '../src/components/people/actions.ts';
import { loadChurchCounts, loadChurchList } from '../src/components/people/load.ts';
import { performPlaceAction } from '../src/components/teams/actions.ts';
import { loadPlaces, type PlaceRow } from '../src/components/teams/load.ts';
import { asStaff } from '../src/staff.ts';

const LONG_TIMEOUT = 180_000;
const SEASON = '5eed0002-0000-4000-8000-000000000001';

let database: MigratedDatabase;
let pool: pg.Pool;
let ana: Actor;

const form = (fields: Record<string, string>): URLSearchParams => new URLSearchParams(fields);
/** What a refusal says, by its code, whatever package it is of. */
const refusal = async (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => 'done',
    (error: unknown) => {
      const { code, reason } = error as { code?: string; reason?: string };
      return code ?? reason ?? error;
    },
  );

/** The acts the record of changes holds about one thing, the first first. */
async function acts(entity: string): Promise<string[]> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ said: string }>(
      `select action || ' ' || array_to_string(fields, ',') as said
         from audit_event where entity_id = $1 order by id`,
      [entity],
    );
    return rows.map(({ said }) => said.trim());
  });
}

/** An actor of the access harness as somebody of the seed, with what they hold in the seed's season or for the whole. */
function standIn(name: string, scope: 'org' | 'season'): Actor {
  const persona = PERSONAS.find((each) => each.name === name);
  const actor = persona === undefined ? undefined : actorOf(persona);
  if (actor === undefined) throw new Error(`The harness has no actor named ${name}`);
  return {
    ...actor,
    person: ana.person,
    secondFactor: true,
    assignments: actor.assignments.map((each) => ({
      ...each,
      scope: scope === 'org' ? { type: 'org' as const } : { type: 'season' as const, id: SEASON },
    })),
  };
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 4);
  const person = SEED_PEOPLE.find((each) => each.givenName === 'Ana')?.id ?? '';
  const loaded = await loadActor(pool, person, { secondFactor: true });
  if (loaded === undefined) throw new Error('The seed has not who the test asks for');
  ana = loaded;
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await database.drop();
}, LONG_TIMEOUT);

describe('a place', () => {
  const post = (fields: Record<string, string>) =>
    asStaff(pool, ana, 'teams.manage', (client) => performPlaceAction(client, form(fields)));
  const placeOf = async (id: string, actor = ana): Promise<PlaceRow> => {
    const place = (await loadPlaces(pool, actor)).find((each) => each.id === id);
    if (place === undefined) throw new Error('The place is not in the list');
    return place;
  };

  test('says the seasons it had a team in, the latest first', async () => {
    const { place } = await post({ action: 'location.add', name: 'Example Hills' });
    expect((await placeOf(place)).seasons).toEqual([]);
    const seasons = await withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `insert into season (slug, name, kind, time_zone, state, starts_on, ends_on,
                             registration_opens_on, registration_closes_on)
         select 'example-later', '{"en": "Example Later"}', kind, time_zone, 'draft', starts_on + 400,
                ends_on + 400, registration_opens_on + 400, registration_closes_on + 400
           from season where id = $1
         returning id::text as id`,
        [SEASON],
      );
      rows.push({ id: SEASON });
      for (const { id } of [...rows].reverse()) {
        await client.query(
          `insert into team (season_id, location_id, name) values ($1, $2, 'Example Hills')`,
          [id, place],
        );
      }
      return rows.map(({ id }) => id);
    });
    expect((await placeOf(place)).seasons.map(({ id }) => id)).toEqual(seasons);
    // Whoever runs one season is told of that one alone: the teams of the others are not in their reach.
    const coordinator = standIn('coordinator of season A', 'season');
    expect((await placeOf(place, coordinator)).seasons.map(({ id }) => id)).toEqual(
      seasons.filter((id) => id === SEASON),
    );
  });

  test('is put away and brought back, and nothing else of it is touched', async () => {
    const { place } = await post({
      action: 'location.add',
      name: 'Example Lake',
      place: 'Example Shore',
      note: 'Two halls',
    });
    const first = await placeOf(place);
    // The button of the row, pressed while something was typed: what was typed is not saved.
    const put = { action: 'location.save', do: 'location.archive', id: place, name: 'Typed' };
    expect(await post({ ...put, expected: String(first.version) })).toEqual({
      done: 'archive',
      place,
    });
    const away = await placeOf(place);
    expect([away.archived, away.name, away.place, away.note]).toEqual([
      true,
      'Example Lake',
      'Example Shore',
      'Two halls',
    ]);
    // Undo, at the version the line over the list was drawn with; pressed twice it changes nothing more.
    const undo = { action: 'location.restore', id: place, expected: String(away.version) };
    expect(await post(undo)).toEqual({ done: 'restore', place });
    expect(await post(undo)).toEqual({ done: 'restore', place });
    const back = await placeOf(place);
    expect([back.archived, back.version]).toEqual([false, away.version + 1]);
    expect((await acts(place)).slice(1)).toEqual([
      'location.change archived',
      'location.change archived',
    ]);
    // Somebody changed it since the page was drawn.
    expect(await refusal(post({ ...put, expected: String(first.version) }))).toBe('stale');
    expect((await placeOf(place)).archived).toBe(false);
  });
});

describe('a kind of expense', () => {
  const post = (fields: Record<string, string>, season: string | null = SEASON) =>
    asStaff(pool, ana, 'budgets.set', (client) =>
      performCategoryAction(client, season, form(fields)),
    );
  const kindOf = async (id: string) => {
    const kinds = await asStaff(pool, ana, 'budgets.set', (client) =>
      listCategories(client, SEASON),
    );
    const kind = kinds.find((each) => each.id === id);
    if (kind === undefined) throw new Error('The kind is not in the catalogue');
    return kind;
  };

  test('is put away under the name it has, and brought back', async () => {
    const { kind } = await post({ action: 'category.add', nameEn: 'Example Buses' });
    const { version } = await kindOf(kind);
    const put = { action: 'category.change', do: 'category.archive', category: kind };
    await post({ ...put, nameEn: 'Typed', expected: String(version) });
    const away = await kindOf(kind);
    expect([away.archived, away.name]).toEqual([true, { en: 'Example Buses' }]);
    const undo = { action: 'category.restore', category: kind, expected: String(away.version) };
    expect(await post(undo)).toEqual({ done: 'restore', kind });
    expect(await post(undo)).toEqual({ done: 'restore', kind });
    expect((await kindOf(kind)).archived).toBe(false);
    expect((await acts(kind)).slice(1)).toEqual([
      'expense_category.change archived',
      'expense_category.change archived',
    ]);
    expect(await refusal(post({ ...put, expected: String(version) }))).toBe('stale');
  });

  test('is left out of one season and stays in the catalogue', async () => {
    const { kind } = await post({ action: 'category.add', nameEn: 'Example Boats' });
    await post({ action: 'category.hide', category: kind });
    expect([(await kindOf(kind)).hidden, (await kindOf(kind)).archived]).toEqual([true, false]);
    await post({ action: 'category.show', category: kind });
    expect((await kindOf(kind)).hidden).toBe(false);
    // With no season in hand there is nothing to leave it out of.
    expect(await refusal(post({ action: 'category.hide', category: kind }, null))).toBe(
      'not_found',
    );
  });
});

describe('a church', () => {
  const list = () => loadChurchList(pool, ana, '');
  const idOf = async (name: string): Promise<string> => {
    const church = (await list()).find((each) => each.name === name);
    if (church === undefined) throw new Error(`No church is named ${name}`);
    return church.id;
  };
  const cameFrom = async (name: string): Promise<number> =>
    (await loadChurchCounts(pool, ana))?.get(await idOf(name)) ?? 0;

  test('has whoever was accepted or took part before counted once, under any of its spellings', async () => {
    const wrote = await withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ people: number }>(
        `select count(distinct coalesce(m.merged_into, m.id))::integer as people
           from person m
          where m.id in (select person_id from participation
                          where church in ('Example Baptist Church', 'Example Baptist')
                         union
                         select a.person_id from application a join season s on s.id = a.season_id
                          where a.status = 'accepted' and s.starts_on <= current_date
                            and a.core ->> 'church' in ('Example Baptist Church', 'Example Baptist'))`,
      );
      return rows[0]?.people ?? 0;
    });
    expect(wrote).toBeGreaterThan(1);
    expect(await cameFrom('Example Baptist Church')).toBe(wrote);
  });

  test('has nobody of a season ahead until it begins', async () => {
    const accepted = await withClient(database.urls.admin, async (client) => {
      const { rows } = await client.query<{ all: number; begun: number }>(
        `select count(*)::integer as all,
                count(*) filter (where s.starts_on <= current_date)::integer as begun
           from application a join season s on s.id = a.season_id
          where a.status = 'accepted' and a.core ->> 'church' = 'Iglesia Ejemplo'`,
      );
      return rows[0];
    });
    expect(accepted?.all).toBe(1);
    expect(await cameFrom('Iglesia Ejemplo')).toBe(accepted?.begun);
  });

  test('is found by the words of its name or of a spelling, whichever comes first', async () => {
    const found = async (typed: string): Promise<string[]> =>
      (await loadChurchList(pool, ana, typed)).map(({ name }) => name);
    expect(await found('BAPTIST exam')).toContain('Example Baptist Church');
    expect(await found('baptist nowhere')).toEqual([]);
    // Not a pattern, and nothing left of it once it is folded: neither is every church.
    expect(await found('%')).toEqual([]);
    expect(await found('\u0301')).toEqual([]);
  });

  test('is counted for whoever reads the applications of the whole organisation, and for nobody else', async () => {
    expect(await loadChurchCounts(pool, standIn('director', 'org'))).toBeDefined();
    // A smaller number, of the seasons in their reach alone, would be taken for the whole.
    expect(await loadChurchCounts(pool, standIn('coordinator of season A', 'season'))).toBe(
      undefined,
    );
    expect(await loadChurchCounts(pool, standIn('editor', 'org'))).toBe(undefined);
  });

  test('is merged into the one that is named, by any of its spellings, and is itself again with Undo', async () => {
    const before = (await list()).map(({ name, aliases }) => [name, aliases.map((a) => a.name)]);
    const church = await idOf('Iglesia Ejemplo');
    // As people write it: a spelling of the other one, in small letters.
    const merged = await performChurch(
      pool,
      ana,
      form({ action: 'merge', church, into: 'example baptist' }),
    );
    expect(merged.outcome).toEqual({ done: 'merge' });
    const baptist = (await list()).find(({ name }) => name === 'Example Baptist Church');
    expect(merged.about?.church).toBe(baptist?.id);
    expect(baptist?.aliases.map(({ name }) => name).sort()).toEqual([
      'Example Baptist',
      'Iglesia Ejemplo',
    ]);
    const back = form({
      action: 'unmerge',
      alias: merged.about?.alias ?? '',
      moved: merged.about?.moved ?? '',
    });
    expect((await performChurch(pool, ana, back)).outcome).toEqual({ done: 'unmerge' });
    expect((await list()).map(({ name, aliases }) => [name, aliases.map((a) => a.name)])).toEqual(
      before,
    );
    // It was taken back once: there is no such spelling any more.
    expect((await performChurch(pool, ana, back)).outcome).toEqual({ refused: 'state' });
  });

  test('is merged on while its merge is taken back, and neither waits for the other for ever', async () => {
    for (const name of ['Example North', 'Example South', 'Example Centre']) {
      await performChurch(pool, ana, form({ action: 'add', name }));
    }
    const [north, south, centre] = await Promise.all(
      ['Example North', 'Example South', 'Example Centre'].map(idOf),
    );
    const change = <T>(work: (client: pg.PoolClient) => Promise<T>) =>
      asStaff(pool, ana, 'seasons.manage', work);
    /** The same client, which stops for a while once its first statement is answered. */
    const slowly = (client: pg.PoolClient, milliseconds: number): pg.PoolClient => {
      let first = true;
      const query = async (text: string, values?: unknown[]) => {
        const answer = await client.query(text, values);
        if (first) await new Promise((resolve) => setTimeout(resolve, milliseconds));
        first = false;
        return answer;
      };
      return { query } as unknown as pg.PoolClient;
    };
    const { alias, moved } = await change((client) =>
      mergeChurch(client, { church: south ?? '', into: north ?? '' }),
    );
    const both = await Promise.all([
      refusal(
        change((client) =>
          mergeChurch(slowly(client, 400), { church: north ?? '', into: centre ?? '' }),
        ),
      ),
      new Promise((resolve) => setTimeout(resolve, 100)).then(() =>
        refusal(change((client) => unmergeChurch(slowly(client, 800), { alias, moved }))),
      ),
    ]);
    expect(both).toEqual(['done', 'done']);
    const left = (await list()).filter(({ name }) => /^Example (North|South|Centre)$/.test(name));
    expect(left.map(({ name, aliases }) => [name, aliases.map((each) => each.name)])).toEqual([
      ['Example Centre', ['Example North']],
      ['Example South', []],
    ]);
  });

  test('is merged into no name the list does not have, and what was typed is kept for its form', async () => {
    const church = await idOf('Iglesia Ejemplo');
    for (const [into, refused] of [
      ['Example Nowhere', 'merge'],
      ['Iglesia Ejemplo', 'same'],
    ] as const) {
      const answer = await performChurch(pool, ana, form({ action: 'merge', church, into }));
      expect(answer.outcome, into).toEqual({ refused });
      expect(answer.typed, into).toEqual({ church, into });
    }
  });

  test('keeps the version a name at fault was read at, and has its own again when it is stale', async () => {
    const church = await idOf('Iglesia Ejemplo');
    const version = (await list()).find(({ id }) => id === church)?.version ?? 0;
    const rename = (name: string, at: number) =>
      performChurch(pool, ana, form({ action: 'rename', church, name, version: String(at) }));
    const wrong = await rename('E', version);
    expect([wrong.outcome, wrong.typed?.version]).toEqual([
      { refused: 'invalid' },
      String(version),
    ]);
    const stale = await rename('Iglesia Ejemplo Nueva', version + 7);
    expect([stale.outcome, stale.typed?.version]).toEqual([{ refused: 'stale' }, undefined]);
  });
});

test('a region is given a key out of its name and the place after the last', async () => {
  const post = (fields: Record<string, string>) =>
    asStaff(pool, ana, 'seasons.manage', (client) => performRegion(client, form(fields)));
  const regions = () => asStaff(pool, ana, 'seasons.manage', (client) => listRegions(client));
  const last = Math.max(...(await regions()).map(({ position }) => position));
  const added = await post({
    action: 'region.save',
    form: '_new',
    'name.en': 'Example Între Râuri',
    country: 'NO',
  });
  expect(added).toEqual({ done: 'region.add', region: 'example-intre-rauri', again: false });
  const region = (await regions()).find(({ key }) => key === added.region);
  expect(region).toMatchObject({ position: last + 10, countries: ['NO'] });
});

test('a region saved from an old page keeps what others did since, and two posts at once are one after the other', async () => {
  const post = (fields: Record<string, string>) =>
    asStaff(pool, ana, 'seasons.manage', (client) => performRegion(client, form(fields)));
  const regions = () => asStaff(pool, ana, 'seasons.manage', (client) => listRegions(client));
  const of = async (key: string) => {
    const region = (await regions()).find((each) => each.key === key);
    if (region === undefined) throw new Error(`No region has the key ${key}`);
    return region;
  };
  const add = (name: string, country: string) =>
    post({ action: 'region.save', form: '_new', 'name.en': name, country });
  const { region: hills } = await add('Example Hills', 'IS');
  const { region: lakes } = await add('Example Lakes', 'FI');
  const opened = await of(hills);
  const own = (fields: Record<string, string>) => ({
    action: 'region.save',
    form: hills,
    key: hills,
    expected: namesRead(opened),
    'name.en': opened.name.en,
    ...fields,
  });
  // Its country went to the other region, and it was moved up, after the page was opened.
  await post({ ...own({ country: '' }), do: 'region.up' });
  const moved = await of(hills);
  expect(moved.position).toBeLessThan(opened.position);
  await post({
    action: 'region.save',
    form: lakes,
    key: lakes,
    expected: namesRead(await of(lakes)),
    'name.en': 'Example Lakes',
    country: 'IS',
  });
  const late = { country: 'EE', countries: 'IS', position: String(opened.position) };
  await post(own(late));
  expect(await of(hills)).toMatchObject({ position: moved.position, countries: ['EE'] });
  expect((await of(lakes)).countries.sort()).toEqual(['FI', 'IS']);

  const both = await Promise.all([
    refusal(post(own({ 'name.en': 'Example High Hills' }))),
    refusal(post(own({ 'name.en': 'Example Low Hills' }))),
  ]);
  expect(both.sort()).toEqual(['done', 'stale']);
  expect(['Example High Hills', 'Example Low Hills']).toContain((await of(hills)).name.en);
});

test('a subject of the contact form that was taken away is put back as it was', async () => {
  const post = (fields: Record<string, string>) =>
    asStaff(pool, ana, 'inbox.manage', (client) => performRouteAction(client, form(fields)));
  const routes = async () =>
    (await asStaff(pool, ana, 'inbox.manage', (client) => loadRoutes(client))).routes;
  const told = `person:${ana.person}`;
  const said = { 'label.en': 'Example Choir', 'label.ro': 'Corul Exemplu', addressee: told };
  await post({ action: 'add', ...said, listed: 'yes' });
  const before = (await routes()).find(({ key }) => key === 'example_choir');
  expect(before?.label).toEqual({ en: 'Example Choir', ro: 'Corul Exemplu' });
  const gone = await post({
    action: 'save',
    do: 'remove',
    key: 'example_choir',
    expected: String(before?.version),
    ...said,
  });
  expect(gone).toMatchObject({ removed: { key: 'example_choir' } });
  expect((await routes()).some(({ key }) => key === 'example_choir')).toBe(false);
  await post({
    action: 'restore',
    key: 'example_choir',
    position: String(before?.position),
    ...said,
    listed: 'yes',
  });
  const back = (await routes()).find(({ key }) => key === 'example_choir');
  expect({ ...back, version: 0 }).toEqual({ ...before, version: 0 });
  // Undo pressed twice adds nothing and says the same.
  const again = { action: 'restore', key: 'example_choir', position: '3', ...said, listed: 'yes' };
  expect(await post(again)).toEqual({ done: 'restore', key: 'example_choir', again: false });
  expect((await routes()).filter(({ label }) => label?.en === 'Example Choir')).toEqual([back]);
});

test('a subject that is moved trades places with its neighbour, and the one the places come by is none', async () => {
  const post = (fields: Record<string, string>) =>
    asStaff(pool, ana, 'inbox.manage', (client) => performRouteAction(client, form(fields)));
  const routes = async () =>
    (await asStaff(pool, ana, 'inbox.manage', (client) => loadRoutes(client))).routes;
  const order = async () =>
    (await routes()).filter(({ key }) => key !== 'location').map(({ key }) => key);
  const told = `person:${ana.person}`;
  await post({ action: 'add', 'label.en': 'Example Band', addressee: told, listed: 'yes' });
  const before = await order();
  expect(before.at(-1)).toBe('example_band');
  // The one the places come by stands right before it in the store, and is passed over.
  await withClient(database.urls.admin, async (client) => {
    await client.query(`update contact_route set position = 90 where key = 'location'`);
    await client.query(`update contact_route set position = 91 where key = 'example_band'`);
  });
  const move = async (by: 'up' | 'down') => {
    const version = (await routes()).find(({ key }) => key === 'example_band')?.version;
    return post({
      action: 'save',
      do: by,
      key: 'example_band',
      expected: String(version),
      'label.en': 'Example Band',
      addressee: told,
      listed: 'yes',
    });
  };
  // Its row stays open for the next press.
  expect(await move('up')).toEqual({ done: 'save', key: 'example_band', again: true });
  expect(await order()).toEqual([...before.slice(0, -2), 'example_band', ...before.slice(-2, -1)]);
  await move('down');
  expect(await order()).toEqual(before);
  // The last one is moved no further.
  await move('down');
  expect(await order()).toEqual(before);
});

test('two people who move neighbours at once are answered one after the other', async () => {
  const post = (fields: Record<string, string>) =>
    asStaff(pool, ana, 'inbox.manage', (client) => performRouteAction(client, form(fields)));
  const routes = async () =>
    (await asStaff(pool, ana, 'inbox.manage', (client) => loadRoutes(client))).routes;
  const told = `person:${ana.person}`;
  for (const name of ['Example Flutes', 'Example Drums']) {
    await post({ action: 'add', 'label.en': name, addressee: told, listed: 'yes' });
  }
  for (let round = 0; round < 5; round += 1) {
    const now = await routes();
    const move = (key: string, by: string) => {
      const route = now.find((each) => each.key === key);
      return refusal(
        post({
          action: 'save',
          do: by,
          key,
          expected: String(route?.version),
          'label.en': route?.label?.en ?? '',
          addressee: told,
          listed: 'yes',
        }),
      );
    };
    const both = await Promise.all([move('example_flutes', 'down'), move('example_drums', 'up')]);
    // The first is moved; the second reads that its subject was changed since its page was drawn.
    expect(both.sort(), String(round)).toEqual(['done', 'stale']);
    const order = (await routes()).map(({ key }) => key);
    expect(order.indexOf('example_drums')).toBeLessThan(order.indexOf('example_flutes'));
    const drums = (await routes()).find(({ key }) => key === 'example_drums');
    await post({
      action: 'save',
      do: 'down',
      key: 'example_drums',
      expected: String(drums?.version),
      'label.en': 'Example Drums',
      addressee: told,
      listed: 'yes',
    });
  }
});

test('a rate is refused to whoever reviews only what the treasurer entered, were the address left open', async () => {
  const rate = { action: 'rate.day', day: '2026-03-04', 'rate-EUR': '1.00', note: 'Example' };
  for (const [name, scope] of [
    ['director', 'org'],
    ['coordinator of season A', 'season'],
    ['team leader of team A', 'season'],
    ['editor', 'org'],
  ] as const) {
    const write = asStaff(pool, standIn(name, scope), 'expenses.review', (client) =>
      performRateAction(client, form(rate)),
    );
    expect(await refusal(write), name).toBe('not_found');
  }
  const rates = await asStaff(pool, ana, 'expenses.review', (client) =>
    listRates(client, '2026-03-04', '2026-03-04'),
  );
  expect(rates).toEqual([]);
});

test('the rates of a day are written from one form, a changed one as the correction of the one it stood for', async () => {
  const DAY = '2026-03-02';
  const post = (fields: Record<string, string>) =>
    asStaff(pool, ana, 'expenses.review', (client) =>
      performRateAction(client, form({ action: 'rate.day', day: DAY, ...fields })),
    );
  const current = async () =>
    (await asStaff(pool, ana, 'expenses.review', (client) => listRates(client, DAY, DAY))).filter(
      (rate) => rate.current,
    );
  expect(await current()).toEqual([]);
  const typed = { 'rate-EUR': '19.70', 'rate-USD': '17.10' };
  expect(await post({ ...typed, note: 'Example: a paper' })).toEqual({ day: DAY, written: 2 });
  const had = await current();
  expect(had.map(({ currency, replaces }) => [currency, replaces])).toEqual([
    ['EUR', null],
    ['USD', null],
  ]);
  const stood = {
    ...typed,
    ...Object.fromEntries(had.map(({ id, currency }) => [`replaces-${currency}`, id])),
  };
  const done = await post({ ...stood, 'rate-EUR': '19,87', note: 'Example: bank site' });
  expect(done).toEqual({ day: DAY, written: 1 });
  const [euro, dollar] = await current();
  expect([Number(euro?.mdlPerUnit), euro?.note, euro?.replaces]).toEqual([
    19.87,
    'Example: bank site',
    had[0]?.id,
  ]);
  // The dollar is as it was, written by nobody again.
  expect(dollar?.id).toBe(had[1]?.id);
  // A form drawn before the correction is refused whole: the dollar typed beside is not written either.
  const late = { ...stood, 'rate-EUR': '20', 'rate-USD': '17.5', note: 'Example' };
  expect(await refusal(post(late))).toBe('stale');
  expect((await current()).map(({ id }) => id)).toEqual([euro?.id, dollar?.id]);
});
