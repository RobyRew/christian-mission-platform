/**
 * Acceptance test 22 of docs/slices/P1-08.md ("The seed"): the seed writes its archived season of 2025, five
 * resources and the support letter (docs/slices/P1-07.md, part 3) with their tags and link items, writes
 * nothing when run again, and the readiness check of the seeded season lists the seeded untagged game. The
 * rows are found by what the slice says of them, not by their ids.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { readiness } from '../../season/src/readiness.ts';
import { getSeason } from '../../season/src/store.ts';
import { organisationManager } from '../../season/test/support/contexts.ts';
import { withClient } from '../src/client.ts';
import { withContext } from '../src/context.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../src/seed/data.ts';
import { seed } from '../src/seed/seed.ts';
import { type MigratedDatabase, migratedDatabase } from './support/database.ts';

const LONG_TIMEOUT = 120_000;
const PAST_SLUG = 'summer-camps-2025';

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** The seeded featured season of 2027: the first season of the seed that is not the past one. */
function currentSeason(): { id: string; slug: string } {
  const found = SEED_SEASONS.find((row) => row.slug !== PAST_SLUG);
  if (found === undefined) throw new Error('the seed has no current season');
  return { id: found.id, slug: found.slug };
}

function ana(): string {
  const found = SEED_PEOPLE.find((row) => row.givenName === 'Ana');
  if (found === undefined) throw new Error('the seed has no person Ana');
  return found.id;
}

interface ResourceRow {
  id: string;
  kind: string;
  /** Who may read it (docs/slices/P2-05.md): public, missionaries or leaders. */
  level: string;
  published: boolean;
  seasons: string[];
  locales: string[];
  urls: string[];
  assets: number;
}

async function resources(): Promise<ResourceRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<ResourceRow>(
      `select r.id, r.kind, r.access_level as level, r.published_at is not null as published,
              coalesce((select array_agg(s.slug order by s.slug) from resource_season t
                          join season s on s.id = t.season_id where t.resource_id = r.id),
                       '{}') as seasons,
              coalesce((select array_agg(i.locale order by i.locale) from resource_item i
                         where i.resource_id = r.id), '{}') as locales,
              coalesce((select array_agg(i.url order by i.locale) from resource_item i
                         where i.resource_id = r.id and i.url is not null), '{}') as urls,
              (select count(*)::int from resource_item i
                where i.resource_id = r.id and i.asset_id is not null) as assets
         from resource r
        -- The kinds in the order of RESOURCE_KINDS, not in the order of their names.
        order by array_position(array['lesson', 'song', 'planning', 'game', 'support_letter'], r.kind),
                 r.position`,
    );
    return result.rows;
  });
}

/** Every row of the seed's new tables, created and changed times included, as text. */
async function everything(): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ rows: unknown }>(
      `select json_build_array(
                (select json_agg(r order by r.id) from resource r),
                (select json_agg(t order by t.resource_id, t.season_id) from resource_season t),
                (select json_agg(i order by i.resource_id, i.locale) from resource_item i),
                (select json_agg(s order by s.id) from season s)
              ) as rows`,
    );
    return JSON.stringify(result.rows[0]?.rows);
  });
}

describe('22: the seed of the resources', () => {
  test(
    '22: writes the archived season summer-camps-2025, not featured, with an English and a Romanian name',
    async () => {
      const season = await withClient(database.urls.admin, async (client) => {
        const result = await client.query<{
          state: string;
          featured: boolean;
          name: Record<string, string>;
        }>(`select state, featured, name from season where slug = $1`, [PAST_SLUG]);
        return result.rows;
      });
      expect(season).toHaveLength(1);
      expect(season[0]?.state).toBe('archived');
      expect(season[0]?.featured).toBe(false);
      expect(typeof season[0]?.name['en']).toBe('string');
      expect(typeof season[0]?.name['ro']).toBe('string');
    },
    LONG_TIMEOUT,
  );

  test(
    '22: writes the five resources and the support letter with their tags and items, links to example.org only and no file',
    async () => {
      const all = await resources();
      const current = currentSeason().slug;
      // The two resources of P2-05 are read in the portal only, and hold no link of the public site.
      expect(
        all
          .filter((row) => row.level !== 'public')
          .map(({ kind, level, published, seasons }) => ({ kind, level, published, seasons })),
      ).toEqual([
        { kind: 'lesson', level: 'leaders', published: true, seasons: [current] },
        { kind: 'song', level: 'missionaries', published: true, seasons: [current] },
      ]);
      const rows = all.filter((row) => row.level === 'public');
      expect(rows).toHaveLength(6);
      expect(rows.map((row) => row.kind)).toEqual([
        'lesson',
        'song',
        'planning',
        'game',
        'game',
        'support_letter',
      ]);
      for (const row of rows) {
        expect(row.assets).toBe(0);
        expect(row.locales.length).toBeGreaterThan(0);
        expect(row.urls).toHaveLength(row.locales.length);
        for (const url of row.urls) expect(url).toMatch(/^https:\/\/example\.org\//);
      }

      const [lesson, song, planning, ...rest] = rows;
      const games = rest.filter((row) => row.kind === 'game');
      const letter = rest.find((row) => row.kind === 'support_letter');
      expect(lesson).toMatchObject({ published: true, seasons: [current] });
      expect(lesson?.locales).toEqual(expect.arrayContaining(['en', 'ro']));
      expect(song).toMatchObject({ published: true, seasons: [current] });
      expect(planning).toMatchObject({ published: false, seasons: [current] });
      expect(games.map((row) => ({ published: row.published, seasons: row.seasons }))).toEqual(
        expect.arrayContaining([
          { published: true, seasons: [PAST_SLUG] },
          { published: true, seasons: [] },
        ]),
      );
      expect(letter).toMatchObject({
        published: true,
        seasons: [current],
        locales: ['en', 'ro'],
      });
    },
    LONG_TIMEOUT,
  );

  test(
    '22: run twice, writes nothing and changes no row',
    async () => {
      const before = await everything();
      const again = await seed({ adminUrl: database.urls.admin });
      expect(Object.values(again.inserted).every((count) => count === 0)).toBe(true);
      expect(await everything()).toBe(before);
      expect(await resources()).toHaveLength(8);
    },
    LONG_TIMEOUT,
  );

  test(
    '22: the readiness of the seeded season lists the seeded untagged game, and only it',
    async () => {
      const untaggedGame = (await resources()).find(
        (row) => row.kind === 'game' && row.seasons.length === 0,
      );
      if (untaggedGame === undefined) throw new Error('the seed has no untagged game');
      const context = organisationManager(ana());

      const items = await withClient(database.urls.app, (client) =>
        withContext(client, context, async (inner) => {
          const season = await getSeason(inner, currentSeason().id);
          if (season === null) throw new Error('the seeded season is not read');
          return readiness(inner, season, 'preparation');
        }),
      );

      expect(items.filter((item) => item.code === 'resource_untagged')).toEqual([
        { code: 'resource_untagged', weight: 'warning', resource: untaggedGame.id },
      ]);
    },
    LONG_TIMEOUT,
  );
});
