import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { withClient } from '@platform/db/client';
import { directoryStore } from '@platform/media/store';
import { acceptUpload } from '@platform/media/upload';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { migratedDatabase } from '../../../packages/db/test/support/database.ts';
import { run } from './run.ts';

type Migrated = Awaited<ReturnType<typeof migratedDatabase>>;

const LONG_TIMEOUT = 60_000;
const FILE_NAME = 'Example-holiday-picture.png';

let database: Migrated;
let privateDir: string;

beforeAll(async () => {
  database = await migratedDatabase();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

beforeEach(async () => {
  privateDir = await mkdtemp(join(tmpdir(), 'worker-media-'));
});

afterEach(async () => {
  await rm(privateDir, { recursive: true, force: true });
});

async function png(): Promise<Buffer> {
  return sharp({
    create: { width: 800, height: 600, channels: 3, background: { r: 30, g: 90, b: 160 } },
  })
    .png()
    .toBuffer();
}

test(
  'run processes an accepted image through the queue, logs it once, and ends with 0',
  async () => {
    const body = await png();
    const accepted = await withClient(database.urls.app, (client) =>
      acceptUpload({
        client,
        store: directoryStore(privateDir),
        body,
        kinds: ['image'],
        name: FILE_NAME,
      }),
    );
    expect(accepted.state).toBe('pending');

    const lines: string[] = [];
    const signals = new EventEmitter();
    const exit = run({
      env: {
        DATABASE_WORKER_URL: database.urls.worker,
        FILES_PRIVATE_DIR: privateDir,
        QUEUE_POLL_SECONDS: '1',
      },
      write: (line) => lines.push(line),
      signals,
    });

    const messages = (): Record<string, unknown>[] =>
      lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    await vi.waitFor(
      () => {
        expect(messages().some((message) => message['msg'] === 'media processed')).toBe(true);
      },
      { timeout: 15_000, interval: 100 },
    );

    signals.emit('SIGTERM');
    await expect(exit).resolves.toBe(0);

    const processed = messages().filter((message) => message['msg'] === 'media processed');
    expect(processed).toHaveLength(1);
    expect(processed[0]).toMatchObject({ asset: accepted.id, state: 'ready' });
    expect(processed[0]).not.toHaveProperty('failure');
    expect(messages().some((message) => message['msg'] === 'media processing failed')).toBe(false);
    expect(messages().some((message) => message['msg'] === 'job dead')).toBe(false);
    expect(messages().some((message) => message['msg'] === 'queue off')).toBe(false);
    expect(messages().some((message) => message['msg'] === 'media processing off')).toBe(false);
    expect(messages().map((message) => message['msg'])).toEqual(
      expect.arrayContaining(['started', 'media processed', 'stopped']),
    );
    expect(messages().at(-1)).toMatchObject({ msg: 'stopped' });
    expect(lines.join('\n')).not.toContain(FILE_NAME);

    const state = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ state: string; width: number }>(
        'select state, width from media_asset where id = $1',
        [accepted.id],
      );
      return result.rows[0];
    });
    expect(state).toEqual({ state: 'ready', width: 800 });

    // The round ran as a job of the queue, queued by the schedule under the system context of its kind.
    const jobs = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{
        state: string;
        actor_system: string | null;
        actor_person: string | null;
      }>("select state, actor_system, actor_person from job where kind = 'media-processing'");
      return result.rows;
    });
    expect(jobs.length).toBeGreaterThanOrEqual(1);
    expect(jobs).toContainEqual({
      state: 'done',
      actor_system: 'media-processing',
      actor_person: null,
    });
    for (const job of jobs) {
      expect(job.actor_system).toBe('media-processing');
      expect(job.actor_person).toBeNull();
    }
  },
  LONG_TIMEOUT,
);

test(
  'run with the database address and no private directory logs media processing off, queues no media job and ends with 0',
  async () => {
    const before = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ n: number }>(
        "select count(*)::int as n from job where kind = 'media-processing'",
      );
      return result.rows[0]?.n ?? 0;
    });

    const lines: string[] = [];
    const signals = new EventEmitter();
    const exit = run({
      env: { DATABASE_WORKER_URL: database.urls.worker, QUEUE_POLL_SECONDS: '1' },
      write: (line) => lines.push(line),
      signals,
    });
    const messages = (): Record<string, unknown>[] =>
      lines.map((line) => JSON.parse(line) as Record<string, unknown>);

    await vi.waitFor(
      () => {
        expect(messages().some((message) => message['msg'] === 'media processing off')).toBe(true);
      },
      { timeout: 5_000, interval: 50 },
    );
    // Long enough for a few turns of the loop, which find no media schedule to fire.
    await new Promise((done) => setTimeout(done, 2_500));

    signals.emit('SIGTERM');
    await expect(exit).resolves.toBe(0);

    const names = messages().map((message) => message['msg']);
    expect(names).toContain('started');
    expect(names).not.toContain('invalid settings');
    expect(names).not.toContain('queue off');
    expect(names.filter((name) => name === 'media processing off')).toHaveLength(1);
    expect(messages().at(-1)).toMatchObject({ msg: 'stopped' });

    const after = await withClient(database.urls.admin, async (client) => {
      const result = await client.query<{ n: number }>(
        "select count(*)::int as n from job where kind = 'media-processing'",
      );
      return result.rows[0]?.n ?? 0;
    });
    expect(after).toBe(before);
  },
  LONG_TIMEOUT,
);
