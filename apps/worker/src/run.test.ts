import { EventEmitter } from 'node:events';

import { describe, expect, test } from 'vitest';

import { run } from './run.ts';

function harness(env: Record<string, string>) {
  const lines: string[] = [];
  const signals = new EventEmitter();
  const exit = run({ env, write: (line) => lines.push(line), signals });
  const messages = (): unknown[] => lines.map((line) => JSON.parse(line) as unknown);
  return { exit, signals, messages };
}

describe('run', () => {
  test('logs the start, waits for a stop signal, logs the stop and returns 0', async () => {
    const { exit, signals, messages } = harness({});

    // Without the media settings the worker says once, after `started`, that it processes no image.
    expect(messages()).toMatchObject([
      { level: 'info', service: 'worker', msg: 'started' },
      { level: 'info', service: 'worker', msg: 'media processing off' },
    ]);

    signals.emit('SIGTERM');

    await expect(exit).resolves.toBe(0);
    expect(messages()).toMatchObject([
      { msg: 'started' },
      { msg: 'media processing off' },
      { level: 'info', msg: 'stopped', signal: 'SIGTERM' },
    ]);
  });

  test('applies the configured log level', async () => {
    const { exit, signals, messages } = harness({ LOG_LEVEL: 'error' });

    signals.emit('SIGINT');

    await expect(exit).resolves.toBe(0);
    expect(messages()).toEqual([]);
  });

  test('returns 1 and names the setting, not its value, when a setting cannot be used', async () => {
    const { exit, signals, messages } = harness({ LOG_LEVEL: 'secret-looking-value' });

    await expect(exit).resolves.toBe(1);
    expect(messages()).toMatchObject([
      { level: 'error', service: 'worker', msg: 'invalid settings', settings: 'LOG_LEVEL' },
    ]);
    expect(JSON.stringify(messages())).not.toContain('secret-looking-value');
    expect(signals.listenerCount('SIGTERM')).toBe(0);
  });
});
