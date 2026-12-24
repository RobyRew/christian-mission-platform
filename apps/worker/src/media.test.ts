import { EventEmitter } from 'node:events';

import { createLogger } from '@platform/core/log';
import { PendingError } from '@platform/media/errors';
import type * as ProcessModule from '@platform/media/process';
import { type ProcessOutcome, processPending } from '@platform/media/process';
import pg from 'pg';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { mediaHandler } from './media.ts';
import { run } from './run.ts';

vi.mock('@platform/media/process', async (importOriginal) => {
  const original = await importOriginal<typeof ProcessModule>();
  return { ...original, processPending: vi.fn() };
});

type Line = Record<string, unknown>;

function capture(): { lines: Line[]; log: ReturnType<typeof createLogger> } {
  const lines: Line[] = [];
  const log = createLogger({
    service: 'worker',
    level: 'debug',
    write: (line) => lines.push(JSON.parse(line) as Line),
  });
  return { lines, log };
}

/** The fields of a line beyond those the logger sets on every line. */
function ownFields(line: Line): string[] {
  return Object.keys(line)
    .filter((key) => !['time', 'level', 'service', 'msg'].includes(key))
    .sort();
}

const READY: ProcessOutcome = { id: '11111111-1111-4111-8111-111111111111', state: 'ready' };
const FAILED: ProcessOutcome = {
  id: '22222222-2222-4222-8222-222222222222',
  state: 'failed',
  failure: 'decode',
};
const MISSING: ProcessOutcome = {
  id: '33333333-3333-4333-8333-333333333333',
  state: 'failed',
  failure: 'missing',
};

const JOB = { id: '7', payload: {}, attempt: 1 };
const CONTEXT = { system: 'media-processing' };
// The handler passes the connection on; nothing here reads from it.
const CLIENT = { query: vi.fn() } as unknown as pg.PoolClient;

describe('mediaHandler', () => {
  beforeEach(() => {
    vi.mocked(processPending).mockReset();
  });

  test('is the handler of the media-processing job', () => {
    expect(mediaHandler('/srv/files/private').kind.kind).toBe('media-processing');
  });

  test('calls processPending on the connection it is given with a limit of 10 and a store', async () => {
    const { log } = capture();
    vi.mocked(processPending).mockResolvedValue([]);

    await mediaHandler('/srv/files/private').handle(JOB, {
      client: CLIENT,
      context: CONTEXT,
      log,
    });

    expect(processPending).toHaveBeenCalledTimes(1);
    const options = vi.mocked(processPending).mock.calls[0]?.[0];
    expect(options?.client).toBe(CLIENT);
    expect(options?.limit).toBe(10);
    expect(options?.store).toBeDefined();
  });

  test('writes one line per outcome with the asset, the state and, when failed, the failure', async () => {
    const { lines, log } = capture();
    vi.mocked(processPending).mockResolvedValue([READY, FAILED, MISSING]);

    await mediaHandler('/srv/files/private').handle(JOB, {
      client: CLIENT,
      context: CONTEXT,
      log,
    });

    expect(lines.map((line) => line['msg'])).toEqual([
      'media processed',
      'media processed',
      'media processed',
    ]);
    expect(lines[0]).toMatchObject({ asset: READY.id, state: 'ready' });
    expect(ownFields(lines[0] ?? {})).toEqual(['asset', 'state']);
    expect(lines[1]).toMatchObject({ asset: FAILED.id, state: 'failed', failure: 'decode' });
    expect(ownFields(lines[1] ?? {})).toEqual(['asset', 'failure', 'state']);
    expect(lines[2]).toMatchObject({ asset: MISSING.id, state: 'failed', failure: 'missing' });
    expect(ownFields(lines[2] ?? {})).toEqual(['asset', 'failure', 'state']);
  });

  test('writes no line for a round that processed nothing', async () => {
    const { lines, log } = capture();
    vi.mocked(processPending).mockResolvedValue([]);

    await mediaHandler('/srv/files/private').handle(JOB, {
      client: CLIENT,
      context: CONTEXT,
      log,
    });

    expect(lines).toEqual([]);
  });

  test('logs the outcomes a PendingError carries and throws the error that stopped the round', async () => {
    const { lines, log } = capture();
    const stopped = new pg.DatabaseError('terminating connection', 0, 'error');
    stopped.code = '57P01';
    vi.mocked(processPending).mockRejectedValue(new PendingError([READY, MISSING], stopped));

    await expect(
      mediaHandler('/srv/files/private').handle(JOB, { client: CLIENT, context: CONTEXT, log }),
    ).rejects.toBe(stopped);

    expect(lines.map((line) => line['msg'])).toEqual(['media processed', 'media processed']);
    expect(lines[0]).toMatchObject({ asset: READY.id, state: 'ready' });
    expect(lines[1]).toMatchObject({ asset: MISSING.id, state: 'failed', failure: 'missing' });
    // The line `media processing failed` is gone: the dead job's line takes its place.
    expect(lines.some((line) => line['msg'] === 'media processing failed')).toBe(false);
  });

  test('throws an error that is not a PendingError as it is', async () => {
    const { log } = capture();
    const failure = new TypeError('the store is away');
    vi.mocked(processPending).mockRejectedValue(failure);

    await expect(
      mediaHandler('/srv/files/private').handle(JOB, { client: CLIENT, context: CONTEXT, log }),
    ).rejects.toBe(failure);
  });
});

describe('run, the media settings', () => {
  function harness(env: Record<string, string>) {
    const lines: string[] = [];
    const signals = new EventEmitter();
    const exit = run({ env, write: (line) => lines.push(line), signals });
    const messages = (): Line[] => lines.map((line) => JSON.parse(line) as Line);
    return { exit, signals, messages, lines };
  }

  test('without the media settings logs started, queue off, media processing off, notices off, season pictures off and, at a signal, stopped', async () => {
    const { exit, signals, messages } = harness({});
    await vi.waitFor(() => {
      expect(messages().map((line) => line['msg'])).toEqual([
        'started',
        'queue off',
        'media processing off',
        'notices off',
        'season pictures off',
        'mail lane off',
      ]);
    });

    signals.emit('SIGTERM');

    await expect(exit).resolves.toBe(0);
    expect(messages().map((line) => line['msg'])).toEqual([
      'started',
      'queue off',
      'media processing off',
      'notices off',
      'season pictures off',
      'mail lane off',
      'stopped',
    ]);
    expect(messages().at(-1)).toMatchObject({ msg: 'stopped', signal: 'SIGTERM' });
  });

  test('logs media processing off once', async () => {
    const { exit, signals, messages } = harness({ LOG_LEVEL: 'info' });
    await vi.waitFor(() => {
      expect(messages().length).toBeGreaterThanOrEqual(3);
    });
    signals.emit('SIGINT');
    await exit;

    expect(messages().filter((line) => line['msg'] === 'media processing off')).toHaveLength(1);
  });

  test('with a private directory that does not exist logs invalid settings naming it and returns 1', async () => {
    const directory = '/nonexistent-media-directory-for-a-test/private';
    const { exit, signals, lines, messages } = harness({
      DATABASE_WORKER_URL: 'postgres://worker_rw:pw-placeholder@127.0.0.1:1/none',
      FILES_PRIVATE_DIR: directory,
    });

    await expect(exit).resolves.toBe(1);

    const invalid = messages().filter((line) => line['msg'] === 'invalid settings');
    expect(invalid).toHaveLength(1);
    expect(invalid[0]).toMatchObject({
      level: 'error',
      service: 'worker',
      settings: 'FILES_PRIVATE_DIR',
    });
    expect(lines.join('\n')).not.toContain(directory);
    expect(lines.join('\n')).not.toContain('pw-placeholder');
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });

  test('with a private directory that is a file logs invalid settings naming it and returns 1', async () => {
    const { exit, messages } = harness({
      DATABASE_WORKER_URL: 'postgres://worker_rw:pw-placeholder@127.0.0.1:1/none',
      FILES_PRIVATE_DIR: '/etc/hosts',
    });

    await expect(exit).resolves.toBe(1);

    expect(messages().filter((line) => line['msg'] === 'invalid settings')).toMatchObject([
      { settings: 'FILES_PRIVATE_DIR' },
    ]);
  });

  test('with the private directory alone logs invalid settings naming the database address and returns 1', async () => {
    const { exit, messages } = harness({ FILES_PRIVATE_DIR: '/srv/files/private' });

    await expect(exit).resolves.toBe(1);

    expect(messages()).toMatchObject([
      { level: 'error', msg: 'invalid settings', settings: 'DATABASE_WORKER_URL' },
    ]);
  });
});
