/**
 * Acceptance test 23 of docs/slices/P1-08.md ("apps/web — part 1"): `publicResources()` reads the seeded
 * resources through `web_ro` on the process's one pool of `webDatabase()`, gives `[]` without
 * `DATABASE_WEB_URL`, and logs a refused statement by its name and code before it throws a
 * `ResourceReadError` that holds nothing of the driver's message.
 *
 * Each case loads the modules afresh, so that the shared database of `database.ts` is read from the
 * settings the case gives.
 */
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { withClient } from '../../../packages/db/src/client.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import type { WebPool } from '../src/database.ts';

const LONG_TIMEOUT = 60_000;

let database: MigratedDatabase;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/**
 * The settings `loadSettings` asks for, with `address` as `DATABASE_WEB_URL` (empty counts as not set);
 * every optional setting is empty, so a value in the environment of the run changes nothing here.
 */
function stubSettings(address: string): void {
  vi.stubEnv('WEB_ORIGIN', 'https://mission.example.org');
  vi.stubEnv('APP_ORIGIN', 'https://app.mission.example.org');
  vi.stubEnv('ORG_NAME', 'Example Mission');
  vi.stubEnv('DATABASE_WEB_URL', address);
  for (const name of [
    'WEB_ROBOTS',
    'WEB_PREVIEW',
    'ANALYTICS_SCRIPT_URL',
    'ANALYTICS_WEBSITE_ID',
    'DONATE_PAYPAL_BUTTON_ID',
    'FILES_PUBLIC_DIR',
    'TURNSTILE_SITE_KEY',
    'TURNSTILE_SECRET_KEY',
    'TURNSTILE_ORIGIN',
    'WEB_FORM_SECRET',
    'WEB_TRUSTED_PROXIES',
  ]) {
    vi.stubEnv(name, '');
  }
}

interface Line {
  level: string;
  msg: string;
  [field: string]: unknown;
}

/** The lines the process's logger writes to standard output while `work` runs, as written and as read. */
async function linesOf<T>(
  work: () => Promise<T>,
): Promise<{ value: T; lines: Line[]; raw: string[] }> {
  const raw: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    raw.push(String(chunk));
    return true;
  });
  try {
    const value = await work();
    const lines = raw
      .flatMap((text) => text.split('\n'))
      .filter((text) => text.startsWith('{'))
      .map((text) => JSON.parse(text) as Line);
    return { value, lines, raw };
  } finally {
    write.mockRestore();
  }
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

describe('23: publicResources()', () => {
  test(
    '23: reads the seeded published resources through web_ro on the one pool of webDatabase()',
    async () => {
      const published = await withClient(database.urls.admin, async (client) => {
        const result = await client.query<{ id: string }>(
          // The public site shows the public level alone (docs/slices/P2-05.md, choice 3).
          `select id from resource where published_at is not null and access_level = 'public'`,
        );
        return result.rows.map((row) => row.id).sort();
      });
      expect(published).toHaveLength(5);

      stubSettings(database.urls.web);
      vi.resetModules();
      let pool: WebPool | undefined;
      try {
        const { webDatabase } = await import('../src/database.ts');
        const { publicResources } = await import('../src/resources.ts');
        pool = webDatabase().pool?.();
        if (pool === undefined)
          throw new Error('The process has no pool with DATABASE_WEB_URL set');
        const role = await pool.query<{ name: string }>('select current_user as name');
        expect(role.rows[0]?.name).toBe('web_ro');
        // A query of the pool takes its connection through `connect`, so either way of reading counts.
        const connect = vi.spyOn(pool, 'connect');

        const { value: resources, lines } = await linesOf(() => publicResources());

        expect(resources.map((resource) => resource.id).sort()).toEqual(published);
        const lesson = resources.find((resource) => resource.kind === 'lesson');
        expect(lesson?.items.map((item) => item.locale)).toEqual(
          expect.arrayContaining(['en', 'ro']),
        );
        for (const item of lesson?.items ?? []) {
          expect(item).toMatchObject({ type: 'link' });
          expect(item.href).toMatch(/^https:\/\/example\.org\//);
        }
        // The support letter (docs/slices/P1-07.md, ruling 19) is read as any other kind is.
        const letter = resources.find((resource) => resource.kind === 'support_letter');
        expect(letter?.items.map((item) => [item.locale, item.type]).sort()).toEqual([
          ['en', 'link'],
          ['ro', 'link'],
        ]);
        const past = resources.find((resource) =>
          resource.seasons.some((season) => season.slug === 'summer-camps-2025'),
        );
        expect(past?.kind).toBe('game');
        expect(past?.seasons.find((season) => season.slug === 'summer-camps-2025')?.archived).toBe(
          true,
        );
        expect(lines.filter((line) => line.level === 'error')).toEqual([]);

        // One pool for the process: the reader read through it and made none beside it.
        expect(connect).toHaveBeenCalled();
        expect(webDatabase().pool?.()).toBe(pool);
      } finally {
        await pool?.end();
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
    LONG_TIMEOUT,
  );

  test(
    '23: without DATABASE_WEB_URL gives [] and opens no pool',
    async () => {
      stubSettings('');
      vi.resetModules();
      try {
        const { webDatabase } = await import('../src/database.ts');
        const { publicResources } = await import('../src/resources.ts');

        const { value, lines } = await linesOf(() => publicResources());

        expect(value).toEqual([]);
        expect(webDatabase().pool).toBeUndefined();
        expect(lines).toEqual([]);
      } finally {
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
    LONG_TIMEOUT,
  );

  test(
    "23: a refused statement is logged by name and code and thrown as ResourceReadError without the driver's message",
    async () => {
      // The worker's role has no right on the views: the server refuses its read.
      stubSettings(database.urls.worker);
      vi.resetModules();
      let pool: WebPool | undefined;
      try {
        const { webDatabase } = await import('../src/database.ts');
        const { publicResources, ResourceReadError } = await import('../src/resources.ts');
        pool = webDatabase().pool?.();

        const { value: error, lines, raw } = await linesOf(() => failureOf(publicResources()));

        expect(error).toBeInstanceOf(ResourceReadError);
        expect(error).toMatchObject({ code: '42501' });
        expect('cause' in error).toBe(false);
        const address = new URL(database.urls.worker);
        const secrets = [
          database.urls.worker,
          address.hostname,
          address.pathname.slice(1),
          decodeURIComponent(address.password),
          decodeURIComponent(address.username),
        ].filter((value) => value !== '');
        const own = Object.getOwnPropertyNames(error).map((property) => {
          const value: unknown = Reflect.get(error, property);
          return `${property}=${typeof value === 'string' ? value : JSON.stringify(value)}`;
        });
        const text = [error.message, String(error.stack), ...own].join('\n');
        for (const secret of secrets) expect(text).not.toContain(secret);
        expect(text).not.toMatch(
          /permission denied|resource_public|resource_season_public|resource_item_public/i,
        );

        const errors = lines.filter((line) => line.level === 'error');
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatchObject({ code: '42501' });
        expect(typeof errors[0]?.['error']).toBe('string');
        const written = raw.join('\n');
        expect(written).not.toMatch(/permission denied|resource_public/i);
        expect(written).not.toContain(decodeURIComponent(address.password));
      } finally {
        await pool?.end();
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
    LONG_TIMEOUT,
  );
});
