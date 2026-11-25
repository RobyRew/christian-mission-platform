import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { untilShutdownSignal } from './shutdown.ts';

describe('untilShutdownSignal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each(['SIGTERM', 'SIGINT'] as const)('resolves with %s', async (signal) => {
    const source = new EventEmitter();
    const stopped = untilShutdownSignal(source);

    source.emit(signal);

    await expect(stopped).resolves.toBe(signal);
  });

  test('holds a timer while it waits and releases it, and its listeners, on the signal', async () => {
    const source = new EventEmitter();
    const stopped = untilShutdownSignal(source);

    expect(vi.getTimerCount()).toBe(1);
    expect(source.listenerCount('SIGTERM')).toBe(1);
    expect(source.listenerCount('SIGINT')).toBe(1);

    source.emit('SIGINT');
    await stopped;

    expect(vi.getTimerCount()).toBe(0);
    expect(source.listenerCount('SIGTERM')).toBe(0);
    expect(source.listenerCount('SIGINT')).toBe(0);
  });
});
