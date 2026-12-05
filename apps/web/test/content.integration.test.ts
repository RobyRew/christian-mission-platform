import { PAGE_KEYS } from '@platform/content/blocks';
import { createLogger } from '@platform/core/log';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { withClient } from '../../../packages/db/src/client.ts';
import {
  SEED_PAGE_REVISIONS,
  SEED_PAGES,
  SEED_PEOPLE,
} from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import {
  CONTENT_POOL_SIZE,
  ContentReadError,
  contentReader,
  NAMED_BLOCKS_MAX,
} from '../src/content.ts';

// docs/slices/P1-04.md, "apps/web — part 1": what the public site reads of its pages, on a seeded database
// and through the role `web_ro`.

const LONG_TIMEOUT = 60_000;

/** A text only a stored block holds: no line of the log may carry it. */
const WORDS = 'WORDS-OF-A-BLOCK-THAT-NO-LONGER-PASSES';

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

async function until(condition: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function idOf(key: string): string {
  const page = SEED_PAGES.find((row) => row.key === key);
  if (page === undefined) throw new Error(`The seed has no page ${key}`);
  return page.id;
}

let database: MigratedDatabase;
/** The name `web_ro` connects under: its sessions are found by it. */
let webRole = '';

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  webRole = await withClient(database.urls.web, async (client) => {
    const found = await client.query<{ name: string }>('select current_user as name');
    return found.rows[0]?.name ?? '';
  });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

describe('the content reader without a database address', () => {
  test('finds no page, and neither connects nor logs', async () => {
    const { log, lines } = recorder();
    const reader = contentReader(undefined, log);

    expect(await reader.pageContent('home')).toBeNull();
    expect(await reader.pageContent('about')).toBeNull();
    expect(lines).toEqual([]);
  });
});

describe('the content reader on a seeded database, as web_ro', () => {
  test(
    'connects as the role that reads the published views',
    () => {
      expect(webRole).toBe('web_ro');
    },
    LONG_TIMEOUT,
  );

  test(
    'gives the current published revision of a page: its blocks, its time, nothing skipped',
    async () => {
      const { log, lines } = recorder();
      const reader = contentReader(database.urls.web, log);

      for (const revision of SEED_PAGE_REVISIONS) {
        const stored = SEED_PAGES.find((row) => row.id === revision.pageId)?.key;
        const key = PAGE_KEYS.find((one) => one === stored);
        if (key === undefined) throw new Error('A seeded revision names no page of the site');
        const page = await reader.pageContent(key);

        expect(page?.key).toBe(key);
        expect(page?.blocks).toEqual(revision.blocks);
        expect(page?.skipped).toEqual([]);
        expect(page?.publishedAt).toEqual(revision.publishedAt);
        expect(page?.images.size).toBe(0);
      }
      expect(lines).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'gives null for a page that has no published revision',
    async () => {
      const { log, lines } = recorder();
      const reader = contentReader(database.urls.web, log);

      // The seed writes a revision of every page key but resources (docs/slices/P1-07.md, decision 16;
      // docs/slices/P1-09.md, decision 20).
      expect(await reader.pageContent('resources')).toBeNull();
      expect(lines).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'leaves out a stored block that no longer passes and names it in the log once, never by its words',
    async () => {
      const [ana] = SEED_PEOPLE;
      if (ana === undefined) throw new Error('The seed has no person');
      const kept = { key: 'bkeptblock1', type: 'rich_text', body: { en: 'Still a block.' } };
      // A type of the library with a field that fails as published: it is named whichever way the
      // library names a type it does not know.
      const gone = { key: 'bgoneblock1', type: 'hero', headline: { en: '' } };
      // Neither its key nor its type is in form: it is named by neither.
      const unnamed = { key: WORDS, type: `${WORDS} with spaces`, headline: WORDS };
      await withClient(database.urls.admin, (client) =>
        client.query(
          `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
           values ($1, 2, 'published', $2::jsonb, $3, now(), $3)`,
          [idOf('about'), JSON.stringify([gone, kept, unnamed]), ana.id],
        ),
      );
      const { log, lines, raw } = recorder();
      const reader = contentReader(database.urls.web, log);

      const page = await reader.pageContent('about');
      // A page is read at every visit: the blocks left out are named at the first.
      await reader.pageContent('about');
      await reader.pageContent('about');

      expect(page?.blocks).toEqual([kept]);
      expect(page?.skipped).toEqual([
        { key: 'bgoneblock1', type: 'hero' },
        { key: '', type: '' },
      ]);
      expect(
        lines.map(({ level, msg, page: of, block, type }) => ({ level, msg, of, block, type })),
      ).toEqual([
        {
          level: 'warn',
          msg: 'content block skipped',
          of: 'about',
          block: 'bgoneblock1',
          type: 'hero',
        },
        { level: 'warn', msg: 'content block skipped', of: 'about', block: '', type: '' },
      ]);
      expect(raw.join('\n')).not.toContain(WORDS);

      // Another reader, as after a restart of the service, names them again.
      const again = recorder();
      await contentReader(database.urls.web, again.log).pageContent('about');
      expect(again.lines).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );

  test(
    'remembers a bounded number of blocks it has named',
    async () => {
      // More blocks left out than the reader remembers, each with a key of its own, over revisions of a
      // page; every reading names the ones it has not named since its memory was last emptied.
      const [ana] = SEED_PEOPLE;
      if (ana === undefined) throw new Error('The seed has no person');
      const blocks = (from: number): unknown[] =>
        Array.from({ length: 30 }, (_, index) => ({
          key: `b${String(from + index).padStart(10, '0')}`,
          type: 'carousel',
        }));
      const revisions = Math.ceil((NAMED_BLOCKS_MAX + 30) / 30);
      const { log, lines } = recorder();
      const reader = contentReader(database.urls.web, log);

      for (let number = 1; number <= revisions; number += 1) {
        await withClient(database.urls.admin, (client) =>
          client.query(
            `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
             values ((select id from page where key = 'home'), $1, 'published', $2::jsonb, $3, now(), $3)`,
            [number + 1, JSON.stringify(blocks(number * 30)), ana.id],
          ),
        );
        await reader.pageContent('home');
        await reader.pageContent('home');
      }

      // Every block was named, and more blocks went by than the reader remembers.
      expect(new Set(lines.map((line) => line['block'])).size).toBe(revisions * 30);
      expect(revisions * 30).toBeGreaterThan(NAMED_BLOCKS_MAX);
      // Its memory was emptied once on the way, so the blocks of one revision at most were named twice.
      expect(lines.length).toBeLessThanOrEqual(revisions * 30 + 30);
      // And the page as it stands is not named again, however often it is read.
      const named = lines.length;
      for (let visit = 0; visit < 5; visit += 1) await reader.pageContent('home');
      expect(lines).toHaveLength(named);

      // The first blocks named are forgotten by now: published again, they are named again, once.
      await withClient(database.urls.admin, (client) =>
        client.query(
          `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
           values ((select id from page where key = 'home'), $1, 'published', $2::jsonb, $3, now(), $3)`,
          [revisions + 2, JSON.stringify(blocks(30)), ana.id],
        ),
      );
      await reader.pageContent('home');
      await reader.pageContent('home');
      expect(lines).toHaveLength(named + 30);
    },
    LONG_TIMEOUT,
  );

  test(
    'holds at most its number of connections as web_ro, however many pages are asked for at once',
    async () => {
      const { log } = recorder();
      // The reader's own sessions carry a name of their own, so that no other connection is counted.
      const name = 'content-pool-test';
      const address = new URL(database.urls.web);
      address.searchParams.set('application_name', name);
      const reader = contentReader(address.toString(), log);
      /** The reader's sessions, whatever their state, each by its role and what it waits on. */
      const sessions = async (): Promise<{ role: string; waits: string | null }[]> =>
        withClient(database.urls.admin, async (client) => {
          const found = await client.query<{ role: string; waits: string | null }>(
            `select usename as role, wait_event_type as waits from pg_stat_activity
              where datname = current_database() and application_name = $1`,
            [name],
          );
          return found.rows;
        });

      await withClient(database.urls.admin, async (holder) => {
        // While the table is held, every read of the view waits: the connections in use can be counted.
        await holder.query('begin');
        await holder.query('lock table page in access exclusive mode');
        let settled = 0;
        const asked = Array.from({ length: CONTENT_POOL_SIZE * 3 }, () =>
          reader.pageContent('home').finally(() => {
            settled += 1;
          }),
        );
        const seen: number[] = [];
        const roles = new Set<string>();
        // Each check is awaited before the next: the pool fills, and every session it opened waits on the
        // lock, which leaves no read that could open another.
        await until(async () => {
          const found = await sessions();
          seen.push(found.length);
          for (const session of found) roles.add(session.role);
          return (
            found.length >= CONTENT_POOL_SIZE && found.every((session) => session.waits === 'Lock')
          );
        }, 'the pool to fill and wait on the lock');
        const last = await sessions();
        seen.push(last.length);

        expect(Math.max(...seen)).toBe(CONTENT_POOL_SIZE);
        expect([...roles]).toEqual(['web_ro']);
        expect(settled).toBe(0);

        await holder.query('rollback');
        const pages = await Promise.all(asked);
        expect(pages.map((page) => page?.key)).toEqual(asked.map(() => 'home'));
      });
      expect(CONTENT_POOL_SIZE).toBe(4);
    },
    LONG_TIMEOUT,
  );

  test(
    'logs a connection the server ends while it waits in the pool, and reads again afterwards',
    async () => {
      const { log, lines, raw } = recorder();
      const reader = contentReader(database.urls.web, log);
      // A page without a published revision: the read opens a connection and logs nothing.
      expect(await reader.pageContent('resources')).toBeNull();
      expect(lines).toEqual([]);

      await withClient(database.urls.admin, (client) =>
        client.query(
          `select pg_terminate_backend(pid) from pg_stat_activity
            where datname = current_database() and usename = $1`,
          [webRole],
        ),
      );
      await until(() => lines.length > 0, 'the line of the ended connection');

      expect(lines[0]).toMatchObject({ level: 'error', msg: 'content pool error', code: '57P01' });
      expect(Object.keys(lines[0] ?? {}).sort()).toEqual(
        ['code', 'error', 'level', 'msg', 'service', 'time'].sort(),
      );
      expect(raw.join('\n')).not.toMatch(/terminating connection/i);
      expect(await reader.pageContent('resources')).toBeNull();
      expect((await reader.pageContent('about'))?.key).toBe('about');
    },
    LONG_TIMEOUT,
  );
});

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

describe('the content reader when the database fails', () => {
  test(
    'logs a refused connection by its name and code, and throws an error of its own without the address',
    async () => {
      const { log, lines, raw } = recorder();
      const reader = contentReader(
        'postgres://web_ro:not-a-real-password@127.0.0.1:1/nowhere',
        log,
      );

      const error = await failureOf(reader.pageContent('home'));
      expect(error).toBeInstanceOf(ContentReadError);
      expect(error).toMatchObject({ page: 'home', code: 'ECONNREFUSED' });
      expectNothingOf(error, ['not-a-real-password', '127.0.0.1', 'nowhere', ':1/']);

      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: 'error',
        msg: 'content read failed',
        page: 'home',
        code: 'ECONNREFUSED',
      });
      expect(Object.keys(lines[0] ?? {}).sort()).toEqual(
        ['code', 'error', 'level', 'msg', 'page', 'service', 'time'].sort(),
      );
      const text = raw.join('\n');
      expect(text).not.toContain('not-a-real-password');
      expect(text).not.toContain('127.0.0.1');
      expect(text).not.toContain('nowhere');
    },
    LONG_TIMEOUT,
  );

  test(
    "logs a statement the server refuses by its code, and throws an error of its own without the server's message",
    async () => {
      // The worker's role has no right on the view: the server refuses its read.
      const { log, lines, raw } = recorder();
      const reader = contentReader(database.urls.worker, log);

      const error = await failureOf(reader.pageContent('home'));
      expect(error).toBeInstanceOf(ContentReadError);
      expect(error).toMatchObject({ page: 'home', code: '42501' });
      const address = new URL(database.urls.worker);
      expectNothingOf(error, [
        database.urls.worker,
        address.hostname,
        address.pathname.slice(1),
        decodeURIComponent(address.password),
        decodeURIComponent(address.username),
      ]);
      expect(`${error.message}\n${String(error.stack)}`).not.toMatch(
        /permission denied|page_public/i,
      );

      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: 'error',
        msg: 'content read failed',
        page: 'home',
        code: '42501',
      });
      expect(raw.join('\n')).not.toMatch(/permission denied|page_public/i);
    },
    LONG_TIMEOUT,
  );
});
