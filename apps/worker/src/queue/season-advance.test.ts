/**
 * Acceptance test 24 of docs/slices/P1-01.md, part 1 ("The job", decision 8): the worker holds the handler
 * of `season-advance` whenever it runs the queue (it runs the queue only with a database), a schedule
 * queues it every 300 seconds, and the kind is declared once. The handler hands its connection and its
 * logger to `advanceSeasons` (the lead's ruling 1), which is replaced here so that no database is needed.
 */
import { createLogger } from '@platform/core/log';
import type { PoolClient } from '@platform/db/client';
import { JOB_KINDS, MEDIA_PROCESSING_JOB, SEASON_ADVANCE_JOB } from '@platform/db/queue';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { handlersFor, SCHEDULES, schedulesFor } from './kinds.ts';

const advanceSeasons = vi.hoisted(() =>
  vi.fn<(options: { client: unknown; log: unknown }) => Promise<unknown>>(),
);

vi.mock('@platform/season/advance', () => ({ advanceSeasons }));

beforeEach(() => {
  advanceSeasons.mockReset();
  advanceSeasons.mockResolvedValue({ advanced: [], held: [] });
});

const PRIVATE_DIR = '/srv/files/private';

function seasonHandlerOf(privateDir: string | undefined) {
  const handler = handlersFor({ privateDir }).find(
    (candidate) => candidate.kind.kind === 'season-advance',
  );
  if (handler === undefined) throw new Error('The worker has no season-advance handler');
  return handler;
}

describe('test 24: handlersFor', () => {
  test('holds the season handler without a private directory', () => {
    const handlers = handlersFor({ privateDir: undefined });

    // The scheduled publications of pages need the database alone too (docs/slices/P2-10.md), and so do
    // the two lanes of the data lifecycle (docs/slices/P4-02.md).
    expect(handlers.map((handler) => handler.kind.kind)).toEqual([
      'season-advance',
      'page-schedule',
      'task-due',
      'event-reminders',
      'retention',
      'erasure',
    ]);
    expect(handlers[0]?.kind).toBe(SEASON_ADVANCE_JOB);
  });

  test('holds the season handler beside the media handler, each kind once', () => {
    const kinds = handlersFor({ privateDir: PRIVATE_DIR }).map((handler) => handler.kind);

    expect(kinds.map((kind) => kind.kind).sort()).toEqual([
      'erasure',
      'event-reminders',
      'media-processing',
      'money-pack',
      'money-pack-expiry',
      'page-schedule',
      'retention',
      'season-advance',
      'social-sync',
      'task-due',
    ]);
    expect(kinds).toContain(SEASON_ADVANCE_JOB);
    expect(kinds).toContain(MEDIA_PROCESSING_JOB);
    expect(kinds.filter((kind) => kind.kind === 'season-advance')).toHaveLength(1);
  });

  test('keeps the season-advance schedule for the handlers it gives', () => {
    for (const privateDir of [undefined, PRIVATE_DIR]) {
      const names = schedulesFor(handlersFor({ privateDir })).map((schedule) => schedule.name);
      expect(names).toContain('season-advance');
    }
  });
});

describe('test 24: SCHEDULES', () => {
  test('holds season-advance every 300 seconds, once', () => {
    const found = SCHEDULES.filter((schedule) => schedule.name === 'season-advance');

    expect(found).toHaveLength(1);
    expect(found[0]?.kind).toBe(SEASON_ADVANCE_JOB);
    expect(found[0]?.everySeconds).toBe(300);
    expect(found[0]?.atUtc).toBeUndefined();
  });
});

describe('test 24: JOB_KINDS', () => {
  test('holds the season-advance kind once', () => {
    const found = JOB_KINDS.filter((kind) => kind.kind === 'season-advance');

    expect(found).toHaveLength(1);
    expect(found[0]).toBe(SEASON_ADVANCE_JOB);
  });

  test('declares the kind as decision 8 and "The job" give it', () => {
    expect(SEASON_ADVANCE_JOB).toMatchObject({
      kind: 'season-advance',
      runsAs: 'season-advance',
      maxAttempts: 1,
      leaseSeconds: 120,
      transaction: 'own',
    });
  });
});

describe('test 24: the season handler', () => {
  test("hands the job's connection and a logger to advanceSeasons, once", async () => {
    const handler = seasonHandlerOf(undefined);
    // The handler passes the connection on and opens nothing on it itself: an object stands for it.
    const client = { query: vi.fn() } as unknown as PoolClient;
    const log = createLogger({ service: 'worker', write: () => undefined });

    await handler.handle(
      { id: '1', payload: {}, attempt: 1 },
      { client, context: { system: 'season-advance' }, log },
    );

    expect(advanceSeasons).toHaveBeenCalledTimes(1);
    const [options] = advanceSeasons.mock.calls[0] ?? [];
    expect(options).toMatchObject({ client });
    expect(options).toHaveProperty('log');
  });

  test("writes the round's line only when a season moved or was held (ruling 19)", async () => {
    const handler = seasonHandlerOf(undefined);
    const client = { query: vi.fn() } as unknown as PoolClient;
    const rounds = async (outcome: unknown): Promise<Record<string, unknown>[]> => {
      advanceSeasons.mockResolvedValue(outcome);
      const lines: string[] = [];
      const log = createLogger({
        service: 'worker',
        write: (line) => {
          lines.push(line);
        },
      });
      await handler.handle(
        { id: '1', payload: {}, attempt: 1 },
        { client, context: { system: 'season-advance' }, log },
      );
      return lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((line) => line['msg'] === 'season advance round');
    };

    expect(await rounds({ advanced: [], held: [] })).toEqual([]);
    const step = { season: 'a', from: 'announced', to: 'registration_open' };
    expect(await rounds({ advanced: [step], held: [] })).toMatchObject([{ advanced: 1, held: 0 }]);
    const hold = { season: 'b', to: 'registration_open', codes: ['form_unpublished'] };
    expect(await rounds({ advanced: [], held: [hold] })).toMatchObject([{ advanced: 0, held: 1 }]);
  });
});
