import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { type ShutdownSignal, untilEnded, untilShutdownSignal } from './shutdown.ts';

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

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Lets the tasks already due run, so that a promise that is to settle has settled. */
function settle(): Promise<void> {
  return new Promise((done) => setImmediate(done));
}

describe('untilEnded', () => {
  test('a signal first: calls stop, waits for it and gives the signal', async () => {
    const signal = deferred<ShutdownSignal>();
    const overrun = deferred<undefined>();
    const stopped = deferred<undefined>();
    const stop = vi.fn(() => stopped.promise);
    let ending: string | undefined;
    const ended = untilEnded({ signal: signal.promise, overrun: overrun.promise, stop }).then(
      (value) => {
        ending = value;
      },
    );

    await settle();
    expect(stop).not.toHaveBeenCalled();
    signal.resolve('SIGTERM');
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(ending).toBeUndefined();

    stopped.resolve(undefined);
    await ended;
    expect(ending).toBe('SIGTERM');
  });

  test('an overrun first gives overrun and does not call stop', async () => {
    const signal = deferred<ShutdownSignal>();
    const overrun = deferred<undefined>();
    const stop = vi.fn(() => Promise.resolve());
    const ended = untilEnded({ signal: signal.promise, overrun: overrun.promise, stop });

    overrun.resolve(undefined);

    await expect(ended).resolves.toBe('overrun');
    signal.resolve('SIGINT');
    await settle();
    expect(stop).not.toHaveBeenCalled();
  });

  test('an overrun while stop is awaited gives overrun without waiting for stop', async () => {
    const signal = deferred<ShutdownSignal>();
    const overrun = deferred<undefined>();
    // A stop that never ends, as with a handler that never returns.
    const stop = vi.fn(() => new Promise<void>(() => undefined));
    const ended = untilEnded({ signal: signal.promise, overrun: overrun.promise, stop });

    signal.resolve('SIGINT');
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
    overrun.resolve(undefined);

    await expect(ended).resolves.toBe('overrun');
  });
});
