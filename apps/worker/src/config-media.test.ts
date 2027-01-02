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

describe('loadConfig, the queue settings', () => {
  test('gives no queue and no media when neither the database address nor the private directory is set', () => {
    const config = loadConfig({});

    expect(config.queue).toBeUndefined();
    expect(config.media).toBeUndefined();
    expect(loadConfig({ LOG_LEVEL: 'debug' }).queue).toBeUndefined();
  });

  test('gives the queue with a poll of 5 seconds, and no media, for the database address alone', () => {
    const config = loadConfig({ DATABASE_WORKER_URL: DATABASE });

    expect(config.queue).toEqual({ databaseUrl: DATABASE, pollSeconds: 5 });
    expect(config.media).toBeUndefined();
  });

  test('gives media beside the queue when the private directory is set too', () => {
    const config = loadConfig({ DATABASE_WORKER_URL: DATABASE, FILES_PRIVATE_DIR: DIRECTORY });

    expect(config.queue).toEqual({ databaseUrl: DATABASE, pollSeconds: 5 });
    expect(config.media).toEqual({ privateDir: DIRECTORY });
  });

  test('keeps the log level beside the queue', () => {
    const config = loadConfig({ LOG_LEVEL: 'warn', DATABASE_WORKER_URL: DATABASE });

    expect(config.logLevel).toBe('warn');
    expect(config.queue).toBeDefined();
  });

  test.each(['1', '5', '30', '60'])('reads the poll of %s seconds', (poll) => {
    const config = loadConfig({ DATABASE_WORKER_URL: DATABASE, QUEUE_POLL_SECONDS: poll });

    expect(config.queue?.pollSeconds).toBe(Number(poll));
  });

  test.each(['0', '61', '2.5', ' 5', '5 ', 'abc', '-1', '100', '1e1'])(
    'refuses the poll %j, names the setting and not its value',
    (poll) => {
      const error = failure({ DATABASE_WORKER_URL: DATABASE, QUEUE_POLL_SECONDS: poll });

      expect(error.settings).toEqual(['QUEUE_POLL_SECONDS']);
      expect(error.message).toContain('QUEUE_POLL_SECONDS');
      expect(error.message).not.toContain(`'${poll}'`);
    },
  );

  test('does not refuse MEDIA_PROCESS_INTERVAL_SECONDS, which it no longer reads', () => {
    const config = loadConfig({
      DATABASE_WORKER_URL: DATABASE,
      FILES_PRIVATE_DIR: DIRECTORY,
      MEDIA_PROCESS_INTERVAL_SECONDS: '120',
    });

    expect(config.queue).toEqual({ databaseUrl: DATABASE, pollSeconds: 5 });
    expect(config.media).toEqual({ privateDir: DIRECTORY });
    expect(() => loadConfig({ MEDIA_PROCESS_INTERVAL_SECONDS: 'abc' })).not.toThrow();
  });

  test('names the database address when only the private directory is set', () => {
    expect(failure({ FILES_PRIVATE_DIR: DIRECTORY }).settings).toEqual(['DATABASE_WORKER_URL']);
  });

  test('counts a setting left empty as not set', () => {
    expect(failure({ DATABASE_WORKER_URL: '', FILES_PRIVATE_DIR: DIRECTORY }).settings).toEqual([
      'DATABASE_WORKER_URL',
    ]);
    const config = loadConfig({ DATABASE_WORKER_URL: DATABASE, FILES_PRIVATE_DIR: '' });
    expect(config.queue).toBeDefined();
    expect(config.media).toBeUndefined();
    expect(loadConfig({ DATABASE_WORKER_URL: '', FILES_PRIVATE_DIR: '' }).queue).toBeUndefined();
  });

  test.each(['postgres://u:p@host/db', 'postgresql://u:p@host:5432/db'])(
    'accepts the database address %s',
    (address) => {
      const config = loadConfig({ DATABASE_WORKER_URL: address });

      expect(config.queue?.databaseUrl).toBe(address);
    },
  );

  test.each(['mysql://u:p@host/db', 'http://host/db', 'not an address', 'host/db'])(
    'refuses the database address %s without repeating it',
    (address) => {
      const error = failure({ DATABASE_WORKER_URL: address });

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
      QUEUE_POLL_SECONDS: 'abc',
    });

    expect([...error.settings].sort()).toEqual([
      'DATABASE_WORKER_URL',
      'FILES_PRIVATE_DIR',
      'QUEUE_POLL_SECONDS',
    ]);
  });

  test('does not repeat the database address, which holds a password, in a refusal', () => {
    const error = failure({
      FILES_PRIVATE_DIR: DIRECTORY,
      DATABASE_WORKER_URL: 'mysql://u:pw-placeholder@h/d',
    });

    expect(error.message).not.toContain('pw-placeholder');
  });
});

// docs/slices/P1-21.md, "The worker's store".
describe('loadConfig, the pictures people share', () => {
  const PICTURES = {
    DATABASE_WORKER_URL: DATABASE,
    FILES_PRIVATE_DIR: DIRECTORY,
    FILES_PUBLIC_DIR: '/srv/files/public',
    ORG_NAME: ' Example Mission ',
    WEB_ORIGIN: 'https://www.example.org/',
  };

  test('gives both directories, the name and the origin when all are set beside the queue', () => {
    expect(loadConfig(PICTURES).pictures).toEqual({
      privateDir: DIRECTORY,
      publicDir: '/srv/files/public',
      organisation: 'Example Mission',
      origin: 'https://www.example.org',
    });
  });

  test.each(['FILES_PRIVATE_DIR', 'FILES_PUBLIC_DIR', 'ORG_NAME', 'WEB_ORIGIN'] as const)(
    'gives none with %s empty, and what else runs is as before',
    (name) => {
      const config = loadConfig({ ...PICTURES, [name]: '' });

      expect(config.pictures).toBeUndefined();
      expect(config.queue).toBeDefined();
    },
  );

  test('gives none without the queue, and the public directory alone is no fault', () => {
    const config = loadConfig({ FILES_PUBLIC_DIR: '/srv/files/public' });

    expect(config.pictures).toBeUndefined();
    expect(config.publicDir).toBeUndefined();
    expect(config.queue).toBeUndefined();
  });

  // docs/hardening.md, "Hardening review H7": the erasures delete public copies, whether or not pictures are drawn.
  test('gives the public directory beside the queue, whatever else is set, and none when it is empty', () => {
    const { DATABASE_WORKER_URL, FILES_PUBLIC_DIR } = PICTURES;

    expect(loadConfig({ DATABASE_WORKER_URL, FILES_PUBLIC_DIR }).publicDir).toBe(FILES_PUBLIC_DIR);
    expect(loadConfig(PICTURES).publicDir).toBe(FILES_PUBLIC_DIR);
    expect(loadConfig({ DATABASE_WORKER_URL, FILES_PUBLIC_DIR: '' }).publicDir).toBeUndefined();
  });

  test.each([
    ['FILES_PUBLIC_DIR', 'files/public'],
    ['WEB_ORIGIN', 'http://www.example.org'],
    ['ORG_NAME', 'Example\nMission'],
  ])('names %s out of form, and not its value', (name, value) => {
    const error = failure({ ...PICTURES, [name]: value });

    expect(error.settings).toEqual([name]);
    expect(error.message).not.toContain(value);
  });
});
