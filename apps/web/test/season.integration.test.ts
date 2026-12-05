import { isPageKey } from '@platform/content/store';
import { createLogger } from '@platform/core/log';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { withClient } from '../../../packages/db/src/client.ts';
import {
  SEED_PAGE_REVISIONS,
  SEED_PAGES,
  SEED_REGIONS,
  SEED_SEASON_COSTS,
  SEED_SEASON_STATE_TEXTS,
  SEED_SEASONS,
} from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import type { WebPool } from '../src/database.ts';
import { SeasonReadError, seasonReader } from '../src/season.ts';

// docs/slices/P1-01.md, "apps/web — part 1", acceptance test 25: what the public site reads of the seasons,
// on a seeded database and through the role `web_ro`, and what it does when the database refuses.

const LONG_TIMEOUT = 60_000;

interface Line {
  level: string;
  msg: string;
  [field: string]: unknown;
}

/** A logger whose lines are kept, as written and as read back. */
function recorder(): { log: ReturnType<typeof createLogger>; lines: Line[]; raw: string[] } {
  const lines: Line[] = [];
  const raw: string[] = [];
  const log = createLogger({
    service: 'web',
    write: (line) => {
      raw.push(line);
      lines.push(JSON.parse(line) as Line);
    },
  });
  return { log, lines, raw };
}

/** The error `promise` rejects with; the test fails when it resolves. */
async function failureOf(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error;
    throw new Error('The read rejected with something other than an error', { cause: error });
  }
  throw new Error('The read resolved');
}

/**
 * `error` holds none of `secrets` in its message, its stack or any property of its own, and has no cause:
 * what the framework logs of a thrown error is all there is of it.
 */
function expectNothingOf(error: Error, secrets: readonly string[]): void {
  expect('cause' in error).toBe(false);
  const own = Object.getOwnPropertyNames(error).map((property) => {
    const value: unknown = Reflect.get(error, property);
    return `${property}=${typeof value === 'string' ? value : JSON.stringify(value)}`;
  });
  const text = [error.message, String(error.stack), ...own].join('\n');
  for (const secret of secrets.filter((value) => value !== '')) {
    expect(text).not.toContain(secret);
  }
}

const [SEEDED] = SEED_SEASONS;

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('test 25: the season reader without a database address', () => {
  test('finds no season and no region, and neither connects nor logs', async () => {
    const { log, lines } = recorder();
    const reader = seasonReader(undefined, log);

    expect(await reader.featuredSeason()).toBeNull();
    expect(await reader.publicSeasons()).toEqual([]);
    expect(await reader.regions()).toEqual([]);
    expect(lines).toEqual([]);
  });
});

describe('test 25: the season reader on a seeded database, as web_ro', () => {
  test(
    'the address it is given connects as web_ro',
    async () => {
      const role = await withClient(database.urls.web, async (client) => {
        const found = await client.query<{ name: string }>('select current_user as name');
        return found.rows[0]?.name;
      });
      expect(role).toBe('web_ro');
    },
    LONG_TIMEOUT,
  );

  test(
    'featuredSeason() reads the seeded season with its dates, costs and words',
    async () => {
      if (SEEDED === undefined) throw new Error('The seed has no season');
      const { log, lines } = recorder();
      const reader = seasonReader(database.urls.web, log);

      const season = await reader.featuredSeason();

      expect(season).toMatchObject({
        id: SEEDED.id,
        slug: SEEDED.slug,
        name: SEEDED.name,
        state: SEEDED.state,
        featured: true,
        timeZone: SEEDED.timeZone,
        registrationOpensOn: SEEDED.registrationOpensOn,
        registrationClosesOn: SEEDED.registrationClosesOn,
        startsOn: SEEDED.startsOn,
        endsOn: SEEDED.endsOn,
        startHour: null,
      });
      // 10:00 in Bucharest on 2 August (UTC+3): the start hour is left null by the seed.
      expect(season?.startsAt?.toISOString()).toBe('2027-08-02T07:00:00.000Z');

      const words = SEED_SEASON_STATE_TEXTS.find((row) => row.state === SEEDED.state);
      expect(season?.words?.headline).toEqual(words?.headline);

      const keyOf = (id: string): string | undefined =>
        SEED_REGIONS.find((region) => region.id === id)?.key;
      expect(season?.costs.map((cost) => cost.region).sort()).toEqual(
        SEED_SEASON_COSTS.map((cost) => keyOf(cost.regionId)).sort(),
      );
      expect(season?.costs.find((cost) => cost.region === 'americas')).toMatchObject({
        amountMinor: 30000,
        currency: 'USD',
      });
      expect(lines).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'publicSeasons() and regions() read the seeded season and regions',
    async () => {
      const { log, lines } = recorder();
      const reader = seasonReader(database.urls.web, log);

      expect((await reader.publicSeasons()).map((season) => season.slug)).toEqual([SEEDED?.slug]);
      expect((await reader.regions()).map((region) => region.key).sort()).toEqual(
        SEED_REGIONS.map((region) => region.key).sort(),
      );
      expect(lines).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

describe('test 25: the season reader when the database fails', () => {
  test(
    "logs a refused statement by its name and code, and throws a SeasonReadError without the driver's message",
    async () => {
      // The worker's role has no right on the views: the server refuses its read.
      const { log, lines, raw } = recorder();
      const reader = seasonReader(database.urls.worker, log);

      const error = await failureOf(reader.featuredSeason());

      expect(error).toBeInstanceOf(SeasonReadError);
      expect(error).toMatchObject({ code: '42501' });
      const address = new URL(database.urls.worker);
      expectNothingOf(error, [
        database.urls.worker,
        address.hostname,
        address.pathname.slice(1),
        decodeURIComponent(address.password),
        decodeURIComponent(address.username),
      ]);
      expect(`${error.message}\n${String(error.stack)}`).not.toMatch(
        /permission denied|season_public/i,
      );

      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ level: 'error', code: '42501' });
      expect(typeof lines[0]?.['error']).toBe('string');
      expect(raw.join('\n')).not.toMatch(/permission denied|season_public/i);
      expect(raw.join('\n')).not.toContain(decodeURIComponent(address.password));
    },
    LONG_TIMEOUT,
  );

  test(
    'logs a refused connection by its code, and throws a SeasonReadError without the address',
    async () => {
      const { log, lines, raw } = recorder();
      const reader = seasonReader('postgres://web_ro:not-a-real-password@127.0.0.1:1/nowhere', log);

      const error = await failureOf(reader.featuredSeason());

      expect(error).toBeInstanceOf(SeasonReadError);
      expect(error).toMatchObject({ code: 'ECONNREFUSED' });
      expectNothingOf(error, ['not-a-real-password', '127.0.0.1', 'nowhere', ':1/']);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ level: 'error', code: 'ECONNREFUSED' });
      const text = raw.join('\n');
      expect(text).not.toContain('not-a-real-password');
      expect(text).not.toContain('127.0.0.1');
      expect(text).not.toContain('nowhere');
    },
    LONG_TIMEOUT,
  );
});

describe('test 25: the readers of the process, with its settings', () => {
  test(
    "featuredSeason(), publicSeasons(), regions() and pageContent() read the seeded rows on webDatabase()'s one pool",
    async () => {
      if (SEEDED === undefined) throw new Error('The seed has no season');
      const [revision] = SEED_PAGE_REVISIONS;
      const key = SEED_PAGES.find((row) => row.id === revision?.pageId)?.key;
      if (revision === undefined || key === undefined || !isPageKey(key))
        throw new Error('The seed has no published page');

      // The settings loadSettings asks for, the address of web_ro among them; every optional one is empty,
      // which counts as not set, so a value in the environment of the run changes nothing here.
      vi.stubEnv('WEB_ORIGIN', 'https://mission.example.org');
      vi.stubEnv('APP_ORIGIN', 'https://app.mission.example.org');
      vi.stubEnv('ORG_NAME', 'Example Mission');
      vi.stubEnv('DATABASE_WEB_URL', database.urls.web);
      for (const name of [
        'WEB_ROBOTS',
        'WEB_PREVIEW',
        'ANALYTICS_SCRIPT_URL',
        'ANALYTICS_WEBSITE_ID',
        'DONATE_PAYPAL_BUTTON_ID',
        'FILES_PUBLIC_DIR',
      ]) {
        vi.stubEnv(name, '');
      }
      // Modules of their own: the shared database, and the readers made on it, are this test's alone.
      vi.resetModules();
      let pool: WebPool | undefined;
      try {
        const { webDatabase } = await import('../src/database.ts');
        const season = await import('../src/season.ts');
        const content = await import('../src/content.ts');

        pool = webDatabase().pool?.();
        if (pool === undefined)
          throw new Error('The process has no pool with DATABASE_WEB_URL set');
        const query = vi.spyOn(pool, 'query');

        expect((await season.featuredSeason())?.slug).toBe(SEEDED.slug);
        expect((await season.publicSeasons()).map((row) => row.slug)).toEqual([SEEDED.slug]);
        expect((await season.regions()).map((region) => region.key).sort()).toEqual(
          SEED_REGIONS.map((region) => region.key).sort(),
        );
        const seasonQueries = query.mock.calls.length;
        expect(seasonQueries).toBeGreaterThan(0);

        expect((await content.pageContent(key))?.blocks).toEqual(revision.blocks);
        expect(query.mock.calls.length).toBeGreaterThan(seasonQueries);

        // One pool for the process: the readers made none beside it.
        expect(webDatabase().pool?.()).toBe(pool);
        expect(pool.totalCount).toBeLessThanOrEqual(content.CONTENT_POOL_SIZE);
      } finally {
        await pool?.end();
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
    LONG_TIMEOUT,
  );
});
