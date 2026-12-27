import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { withClient } from '@platform/db/client';
import { readPublicPictures } from '@platform/season/pictures/public';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import { migratedDatabase } from '../../../packages/db/test/support/database.ts';
import { run } from './run.ts';

// docs/slices/P1-21.md, "The job": the worker as it is started, on a database with no season. The one picture that
// should be there is the organisation's card.

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;

let database: Migrated;
let root: string;

beforeAll(async () => {
  database = await migratedDatabase();
  root = await mkdtemp(join(tmpdir(), 'worker-pictures-'));
  await Promise.all(['private', 'public'].map((name) => mkdir(join(root, name))));
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
  await rm(root, { recursive: true, force: true });
}, LONG_TIMEOUT);

test(
  'run draws through the queue under the context of the job, logs the round, and ends with 0',
  async () => {
    const lines: string[] = [];
    const signals = new EventEmitter();
    const exit = run({
      env: {
        DATABASE_WORKER_URL: database.urls.worker,
        FILES_PRIVATE_DIR: join(root, 'private'),
        FILES_PUBLIC_DIR: join(root, 'public'),
        ORG_NAME: 'Example Mission',
        WEB_ORIGIN: 'https://www.example.org',
        QUEUE_POLL_SECONDS: '1',
      },
      write: (line) => lines.push(line),
      signals,
    });
    const messages = (): Record<string, unknown>[] =>
      lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    await vi.waitFor(
      () => {
        expect(messages().map((message) => message['msg'])).toContain('season pictures round');
      },
      { timeout: 20_000, interval: 100 },
    );
    signals.emit('SIGTERM');
    await expect(exit).resolves.toBe(0);

    const rounds = messages().filter((message) => message['msg'] === 'season pictures round');
    expect(rounds).toHaveLength(1);
    expect(rounds[0]).toMatchObject({ drawn: 1, failed: 0, left: 0, removed: 0 });
    const names = messages().map((message) => message['msg']);
    expect(names).not.toContain('season pictures off');
    expect(names).not.toContain('season picture failed');
    expect(names).not.toContain('job dead');

    const pictures = await withClient(database.urls.web, (client) => readPublicPictures(client));
    expect(pictures.map(({ season, format, language }) => [season, format, language])).toEqual([
      [null, 'link', 'en'],
    ]);
    const files = (await readdir(join(root, 'public'))).filter((name) => name.endsWith('.jpg'));
    expect(files).toEqual(pictures.map(({ name }) => name));

    const jobs = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ state: string; actor_system: string | null }>(
        `select distinct state, actor_system from job where kind = 'season-pictures'`,
      );
      return result.rows;
    });
    // The round of the next minutes may join the queue while this one is drawn; it waits its turn.
    expect(jobs.filter(({ state }) => state !== 'pending')).toEqual([
      { state: 'done', actor_system: 'season-pictures' },
    ]);
    expect(new Set(jobs.map((job) => job.actor_system))).toEqual(new Set(['season-pictures']));
  },
  LONG_TIMEOUT,
);
