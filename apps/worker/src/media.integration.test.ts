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
  'run processes an accepted image within one interval, logs it once, and ends with 0',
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
        MEDIA_PROCESS_INTERVAL_SECONDS: '5',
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
      { timeout: 5_000 + 10_000, interval: 100 },
    );

    signals.emit('SIGTERM');
    await expect(exit).resolves.toBe(0);

    const processed = messages().filter((message) => message['msg'] === 'media processed');
    expect(processed).toHaveLength(1);
    expect(processed[0]).toMatchObject({ asset: accepted.id, state: 'ready' });
    expect(processed[0]).not.toHaveProperty('failure');
    expect(messages().some((message) => message['msg'] === 'media processing failed')).toBe(false);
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
  },
  LONG_TIMEOUT,
);
