import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadConfig } from './config.ts';

const DATABASE = 'postgres://worker_rw:pw-placeholder@127.0.0.1:5432/platform';
const DIRECTORY = '/srv/files/private';

function failure(env: Record<string, string>): SettingsError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof SettingsError) return error;
    throw error;
  }
  throw new Error('loadConfig did not throw');
}

describe('loadConfig, the media settings', () => {
  test('gives no media when neither the database address nor the private directory is set', () => {
    expect(loadConfig({}).media).toBeUndefined();
    expect(loadConfig({ LOG_LEVEL: 'debug' }).media).toBeUndefined();
  });

  test('gives media with the interval of 30 seconds when both are set and the interval is absent', () => {
    const config = loadConfig({ DATABASE_WORKER_URL: DATABASE, FILES_PRIVATE_DIR: DIRECTORY });

    expect(config.media).toEqual({
      databaseUrl: DATABASE,
      privateDir: DIRECTORY,
      intervalSeconds: 30,
    });
  });

  test('keeps the log level beside media', () => {
    const config = loadConfig({
      LOG_LEVEL: 'warn',
      DATABASE_WORKER_URL: DATABASE,
      FILES_PRIVATE_DIR: DIRECTORY,
    });

    expect(config.logLevel).toBe('warn');
    expect(config.media).toBeDefined();
  });

  test('reads the interval as a whole number of seconds', () => {
    const config = loadConfig({
      DATABASE_WORKER_URL: DATABASE,
      FILES_PRIVATE_DIR: DIRECTORY,
      MEDIA_PROCESS_INTERVAL_SECONDS: '120',
    });

    expect(config.media?.intervalSeconds).toBe(120);
  });

  test.each(['5', '3600'])('accepts the interval %s at the edge of its range', (interval) => {
    const config = loadConfig({
      DATABASE_WORKER_URL: DATABASE,
      FILES_PRIVATE_DIR: DIRECTORY,
      MEDIA_PROCESS_INTERVAL_SECONDS: interval,
    });

    expect(config.media?.intervalSeconds).toBe(Number(interval));
  });

  test.each(['4', '3601', 'abc', '0', '-30', '10.5', '1e2', '30 seconds'])(
    'refuses the interval %s and names the setting',
    (interval) => {
      const error = failure({
        DATABASE_WORKER_URL: DATABASE,
        FILES_PRIVATE_DIR: DIRECTORY,
        MEDIA_PROCESS_INTERVAL_SECONDS: interval,
      });

      expect(error.settings).toEqual(['MEDIA_PROCESS_INTERVAL_SECONDS']);
    },
  );

  test('names the private directory when only the database address is set', () => {
    expect(failure({ DATABASE_WORKER_URL: DATABASE }).settings).toEqual(['FILES_PRIVATE_DIR']);
  });

  test('names the database address when only the private directory is set', () => {
    expect(failure({ FILES_PRIVATE_DIR: DIRECTORY }).settings).toEqual(['DATABASE_WORKER_URL']);
  });

  test('counts a setting left empty as not set', () => {
    expect(failure({ DATABASE_WORKER_URL: DATABASE, FILES_PRIVATE_DIR: '' }).settings).toEqual([
      'FILES_PRIVATE_DIR',
    ]);
    expect(loadConfig({ DATABASE_WORKER_URL: '', FILES_PRIVATE_DIR: '' }).media).toBeUndefined();
  });

  test.each(['postgres://u:p@host/db', 'postgresql://u:p@host:5432/db'])(
    'accepts the database address %s',
    (address) => {
      const config = loadConfig({ DATABASE_WORKER_URL: address, FILES_PRIVATE_DIR: DIRECTORY });

      expect(config.media?.databaseUrl).toBe(address);
    },
  );

  test.each(['mysql://u:p@host/db', 'http://host/db', 'not an address', 'host/db'])(
    'refuses the database address %s without repeating it',
    (address) => {
      const error = failure({ DATABASE_WORKER_URL: address, FILES_PRIVATE_DIR: DIRECTORY });

      expect(error.settings).toEqual(['DATABASE_WORKER_URL']);
      expect(error.message).not.toContain(address);
    },
  );

  test.each(['files/private', '/srv/../etc', '/srv/my files'])(
    'refuses the private directory %s through the rule of the media package',
    (directory) => {
      const error = failure({ DATABASE_WORKER_URL: DATABASE, FILES_PRIVATE_DIR: directory });

      expect(error.settings).toEqual(['FILES_PRIVATE_DIR']);
      expect(error.message).not.toContain(directory);
    },
  );

  test('names every setting at fault when several are', () => {
    const error = failure({
      DATABASE_WORKER_URL: 'mysql://host/db',
      FILES_PRIVATE_DIR: 'relative',
      MEDIA_PROCESS_INTERVAL_SECONDS: 'abc',
    });

    expect([...error.settings].sort()).toEqual([
      'DATABASE_WORKER_URL',
      'FILES_PRIVATE_DIR',
      'MEDIA_PROCESS_INTERVAL_SECONDS',
    ]);
  });

  test('does not repeat the database address, which holds a password, in a refusal', () => {
    const error = failure({ DATABASE_WORKER_URL: DATABASE });

    expect(error.message).not.toContain('pw-placeholder');
  });
});
