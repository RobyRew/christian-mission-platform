import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadConfig } from './config.ts';
import { readMailConfig } from './mail/config.ts';

const DATABASE = 'postgres://worker_rw:pw-placeholder@127.0.0.1:5432/platform';

const MAIL = {
  MAIL_SMTP_HOST: 'smtp.example.org',
  MAIL_FROM: 'missions@example.org',
  ORG_NAME: 'Example Mission',
  DATABASE_WORKER_URL: DATABASE,
};

function without(env: Record<string, string>, name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter(([key]) => key !== name));
}

function failure(read: () => unknown): SettingsError {
  try {
    read();
  } catch (error) {
    if (error instanceof SettingsError) return error;
    throw error;
  }
  throw new Error('nothing was thrown');
}

function faults(env: Record<string, string>): string[] {
  return [...failure(() => readMailConfig(env)).settings].sort();
}

describe('readMailConfig', () => {
  test('gives nothing without MAIL_SMTP_HOST, whatever else is set', () => {
    expect(readMailConfig({})).toBeUndefined();
    expect(readMailConfig(without(MAIL, 'MAIL_SMTP_HOST'))).toBeUndefined();
    expect(readMailConfig({ ...MAIL, MAIL_SMTP_HOST: '' })).toBeUndefined();
    expect(readMailConfig({ MAIL_SMTP_PORT: 'abc', MAIL_RATE_PER_MINUTE: '0' })).toBeUndefined();
  });

  test('gives port 587, STARTTLS, a reserve of 20, a rate of 60 and no cap by default', () => {
    const settings = readMailConfig(MAIL);

    expect(settings?.smtp).toMatchObject({ host: 'smtp.example.org', port: 587, secure: false });
    expect(settings?.smtp.user).toBeUndefined();
    expect(settings?.smtp.password).toBeUndefined();
    expect(settings?.from).toEqual({ name: 'Example Mission', address: 'missions@example.org' });
    expect(settings?.signinReserve).toBe(20);
    expect(settings?.ratePerMinute).toBe(60);
    expect(settings?.dailyCap).toBeUndefined();
  });

  test('reads every setting it is given', () => {
    const settings = readMailConfig({
      ...MAIL,
      MAIL_SMTP_PORT: '465',
      MAIL_SMTP_SECURE: 'true',
      MAIL_SMTP_USER: 'sender',
      MAIL_SMTP_PASSWORD: 'pw-placeholder',
      MAIL_DAILY_CAP: '100',
      MAIL_SIGNIN_RESERVE: '30',
      MAIL_RATE_PER_MINUTE: '120',
    });

    expect(settings?.smtp).toEqual({
      host: 'smtp.example.org',
      port: 465,
      secure: true,
      user: 'sender',
      password: 'pw-placeholder',
    });
    expect(settings?.dailyCap).toBe(100);
    expect(settings?.signinReserve).toBe(30);
    expect(settings?.ratePerMinute).toBe(120);
  });

  test('trims the organisation name, which signs the messages', () => {
    expect(readMailConfig({ ...MAIL, ORG_NAME: '  Example Mission  ' })?.from.name).toBe(
      'Example Mission',
    );
  });

  test.each(['MAIL_FROM', 'ORG_NAME', 'DATABASE_WORKER_URL'])(
    'names %s when it is missing',
    (name) => {
      expect(faults(without(MAIL, name))).toEqual([name]);
      expect(faults({ ...MAIL, [name]: '' })).toEqual([name]);
    },
  );

  test('names every one of them when all three are missing', () => {
    expect(faults({ MAIL_SMTP_HOST: 'smtp.example.org' })).toEqual([
      'DATABASE_WORKER_URL',
      'MAIL_FROM',
      'ORG_NAME',
    ]);
  });

  test('names the missing half of the account', () => {
    expect(faults({ ...MAIL, MAIL_SMTP_USER: 'sender' })).toEqual(['MAIL_SMTP_PASSWORD']);
    expect(faults({ ...MAIL, MAIL_SMTP_PASSWORD: 'pw-placeholder' })).toEqual(['MAIL_SMTP_USER']);
  });

  test('names both the cap and the reserve when the reserve is at or above the cap', () => {
    expect(faults({ ...MAIL, MAIL_DAILY_CAP: '100', MAIL_SIGNIN_RESERVE: '100' })).toEqual([
      'MAIL_DAILY_CAP',
      'MAIL_SIGNIN_RESERVE',
    ]);
    expect(faults({ ...MAIL, MAIL_DAILY_CAP: '10', MAIL_SIGNIN_RESERVE: '50' })).toEqual([
      'MAIL_DAILY_CAP',
      'MAIL_SIGNIN_RESERVE',
    ]);
    expect(
      readMailConfig({ ...MAIL, MAIL_DAILY_CAP: '101', MAIL_SIGNIN_RESERVE: '100' })?.dailyCap,
    ).toBe(101);
  });

  test.each(['0', '601', '-1', '1.5', 'abc', ' 5'])('names MAIL_RATE_PER_MINUTE for %j', (rate) => {
    expect(faults({ ...MAIL, MAIL_RATE_PER_MINUTE: rate })).toEqual(['MAIL_RATE_PER_MINUTE']);
  });

  test.each(['1', '600'])('accepts a rate of %s a minute', (rate) => {
    expect(readMailConfig({ ...MAIL, MAIL_RATE_PER_MINUTE: rate })?.ratePerMinute).toBe(
      Number(rate),
    );
  });

  test.each([
    ['MAIL_SMTP_PORT', '0'],
    ['MAIL_SMTP_PORT', '65536'],
    ['MAIL_SMTP_PORT', 'smtp'],
    ['MAIL_SMTP_SECURE', 'yes'],
    ['MAIL_SMTP_SECURE', 'TRUE'],
    ['MAIL_SMTP_HOST', 'smtp host.example.org'],
    ['MAIL_SMTP_HOST', 'smtp.example.org/path'],
    ['MAIL_SMTP_HOST', 'a'.repeat(254)],
    ['MAIL_FROM', 'missions'],
    ['MAIL_FROM', 'a@b@example.org'],
    ['MAIL_FROM', 'Missions <missions@example.org>'],
    ['ORG_NAME', '   '],
    ['ORG_NAME', 'x'.repeat(81)],
    ['ORG_NAME', 'Example\nMission'],
    ['MAIL_DAILY_CAP', '0'],
    ['MAIL_DAILY_CAP', '1000001'],
    ['MAIL_DAILY_CAP', 'many'],
    ['MAIL_SIGNIN_RESERVE', '100001'],
    ['MAIL_SIGNIN_RESERVE', '-1'],
  ])('names %s for the value %j', (name, value) => {
    expect(faults({ ...MAIL, [name]: value })).toEqual([name]);
  });

  test.each(['65535', '1', '25'])('accepts the port %s', (port) => {
    expect(readMailConfig({ ...MAIL, MAIL_SMTP_PORT: port })?.smtp.port).toBe(Number(port));
  });

  test('accepts a host that is an address, and a reserve of 0', () => {
    expect(readMailConfig({ ...MAIL, MAIL_SMTP_HOST: '127.0.0.1' })?.smtp.host).toBe('127.0.0.1');
    expect(readMailConfig({ ...MAIL, MAIL_SMTP_HOST: '::1' })?.smtp.host).toBe('::1');
    expect(readMailConfig({ ...MAIL, MAIL_SIGNIN_RESERVE: '0' })?.signinReserve).toBe(0);
  });

  test('takes MAIL_ADDRESS_SECRET absent or empty: no secret, and the other settings read', () => {
    const absent = readMailConfig(MAIL);
    expect(absent).toBeDefined();
    expect(absent).not.toHaveProperty('addressSecret');
    const empty = readMailConfig({ ...MAIL, MAIL_ADDRESS_SECRET: '' });
    expect(empty).toBeDefined();
    expect(empty).not.toHaveProperty('addressSecret');
  });

  test('reads MAIL_ADDRESS_SECRET of 32 bytes in base64 into those bytes', () => {
    const bytes = randomBytes(32);
    const settings = readMailConfig({ ...MAIL, MAIL_ADDRESS_SECRET: bytes.toString('base64') });
    expect(settings?.addressSecret).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(settings?.addressSecret ?? new Uint8Array()).equals(bytes)).toBe(true);
  });

  const SECRET = randomBytes(32);
  const REFUSED_SECRETS: readonly [string, string][] = [
    ['31 bytes', randomBytes(31).toString('base64')],
    ['33 bytes', randomBytes(33).toString('base64')],
    ['16 bytes', randomBytes(16).toString('base64')],
    ['64 bytes', randomBytes(64).toString('base64')],
    ['32 bytes in hex', SECRET.toString('hex')],
    ['32 bytes in base64url without padding', SECRET.toString('base64url')],
    ['32 bytes in base64 without its padding', SECRET.toString('base64').replace(/=+$/, '')],
    ['32 bytes in base64 with a line break after it', `${SECRET.toString('base64')}\n`],
    ['32 bytes in base64 with a space before it', ` ${SECRET.toString('base64')}`],
    ['text that is not base64', `${SECRET.toString('base64').slice(0, 40)}!!!=`],
  ];

  test.each(REFUSED_SECRETS)(
    'refuses MAIL_ADDRESS_SECRET of %s, naming it alone and never its value',
    (_, value) => {
      const error = failure(() => readMailConfig({ ...MAIL, MAIL_ADDRESS_SECRET: value }));
      expect(error.settings).toEqual(['MAIL_ADDRESS_SECRET']);
      const shown = [error.message, error.stack ?? '', JSON.stringify(error)].join('\n');
      expect(shown).not.toContain(value.trim());
      expect(shown).not.toContain(value.trim().slice(0, 16));
    },
  );

  test('names every setting at fault when several are', () => {
    expect(
      faults({
        ...MAIL,
        MAIL_SMTP_PORT: '0',
        MAIL_FROM: 'missions',
        MAIL_RATE_PER_MINUTE: '601',
      }),
    ).toEqual(['MAIL_FROM', 'MAIL_RATE_PER_MINUTE', 'MAIL_SMTP_PORT']);
  });

  test('holds no value in the message of an error', () => {
    const error = failure(() =>
      readMailConfig({
        MAIL_SMTP_HOST: 'bad host value',
        MAIL_SMTP_PORT: 'port-value-secret',
        MAIL_SMTP_PASSWORD: 'pw-secret-placeholder',
        MAIL_FROM: 'from-value-secret',
        ORG_NAME: 'x'.repeat(81),
        MAIL_RATE_PER_MINUTE: 'rate-value-secret',
        MAIL_DAILY_CAP: 'cap-value-secret',
        DATABASE_WORKER_URL: DATABASE,
      }),
    );

    for (const value of [
      'bad host value',
      'port-value-secret',
      'pw-secret-placeholder',
      'from-value-secret',
      'rate-value-secret',
      'cap-value-secret',
      'pw-placeholder',
      'x'.repeat(81),
    ]) {
      expect(error.message).not.toContain(value);
    }
  });
});

describe('loadConfig, the mail settings', () => {
  test('gives the queue and the mail, and no media, for the database address and the mail settings without the private directory', () => {
    const config = loadConfig({
      ...MAIL,
      MAIL_SMTP_PORT: '1025',
      MAIL_SMTP_HOST: '127.0.0.1',
    });

    expect(config.queue).toEqual({ databaseUrl: DATABASE, pollSeconds: 5 });
    expect(config.media).toBeUndefined();
    expect(config.mail).toMatchObject({
      databaseUrl: DATABASE,
      smtp: { host: '127.0.0.1', port: 1025, secure: false },
      from: { name: 'Example Mission', address: 'missions@example.org' },
      signinReserve: 20,
      ratePerMinute: 60,
    });
  });

  test('gives the mail beside the media when the private directory is set too', () => {
    const config = loadConfig({ ...MAIL, FILES_PRIVATE_DIR: '/srv/files/private' });

    expect(config.mail?.databaseUrl).toBe(DATABASE);
    expect(config.media).toEqual({ privateDir: '/srv/files/private' });
  });

  test('gives no mail without MAIL_SMTP_HOST', () => {
    expect(loadConfig({ DATABASE_WORKER_URL: DATABASE }).mail).toBeUndefined();
    expect(loadConfig({}).mail).toBeUndefined();
    expect(loadConfig({ ...MAIL, MAIL_SMTP_HOST: '' }).mail).toBeUndefined();
  });

  test('names DATABASE_WORKER_URL when the mail settings are set without it', () => {
    const error = failure(() => loadConfig(without(MAIL, 'DATABASE_WORKER_URL')));

    expect(error.settings).toEqual(['DATABASE_WORKER_URL']);
  });

  test('names DATABASE_WORKER_URL once when the private directory is set without it too', () => {
    const error = failure(() =>
      loadConfig({
        ...without(MAIL, 'DATABASE_WORKER_URL'),
        FILES_PRIVATE_DIR: '/srv/files/private',
      }),
    );

    expect(error.settings).toEqual(['DATABASE_WORKER_URL']);
  });

  test('names the mail setting at fault beside the settings of the queue', () => {
    const error = failure(() =>
      loadConfig({ ...without(MAIL, 'MAIL_FROM'), QUEUE_POLL_SECONDS: 'abc' }),
    );

    expect([...error.settings].sort()).toEqual(['MAIL_FROM', 'QUEUE_POLL_SECONDS']);
  });

  test('does not repeat the account password in a refusal', () => {
    const error = failure(() =>
      loadConfig({
        ...MAIL,
        MAIL_SMTP_USER: 'sender',
        MAIL_SMTP_PASSWORD: 'pw-secret-placeholder',
        MAIL_SMTP_PORT: '0',
      }),
    );

    expect(error.message).not.toContain('pw-secret-placeholder');
    expect(error.settings).toEqual(['MAIL_SMTP_PORT']);
  });
});

describe('infra/.env.example, the mail settings', () => {
  const example = readFileSync(
    fileURLToPath(new URL('../../../infra/.env.example', import.meta.url)),
    'utf8',
  );

  // The settings `readMailConfig` reads of its own: the others it reads, `DATABASE_WORKER_URL` and
  // `ORG_NAME`, belong to other parts of the file.
  const OWN = [
    'MAIL_SMTP_HOST',
    'MAIL_SMTP_PORT',
    'MAIL_SMTP_SECURE',
    'MAIL_SMTP_USER',
    'MAIL_SMTP_PASSWORD',
    'MAIL_FROM',
    'MAIL_DAILY_CAP',
    'MAIL_SIGNIN_RESERVE',
    'MAIL_RATE_PER_MINUTE',
  ];

  function section(): string {
    const all = example.split('\n');
    const start = all.findIndex((line) => line.startsWith('# --- worker: email'));
    if (start < 0) return '';
    const end = all.findIndex((line, index) => index > start && line.startsWith('# ---'));
    return all.slice(start, end < 0 ? undefined : end).join('\n');
  }

  test('has a part for the mail lane that names docs/slices/P0-08.md', () => {
    expect(section()).toContain('docs/slices/P0-08.md');
  });

  test.each(OWN)('names %s as a setting of that part, with a comment above it', (name) => {
    const part = section().split('\n');
    const at = part.findIndex((line) => line.startsWith(`${name}=`));
    expect(at).toBeGreaterThan(0);
    expect(part[at - 1]?.startsWith('#')).toBe(true);
  });

  test('gives the defaults the lane reads', () => {
    const part = section();
    expect(part).toMatch(/^MAIL_SMTP_PORT=587$/m);
    expect(part).toMatch(/^MAIL_SMTP_SECURE=false$/m);
    expect(part).toMatch(/^MAIL_SIGNIN_RESERVE=20$/m);
    expect(part).toMatch(/^MAIL_RATE_PER_MINUTE=60$/m);
    expect(part).toMatch(/^MAIL_SMTP_HOST=$/m);
  });

  test('says in the comments of DATABASE_WORKER_URL and ORG_NAME that the mail lane reads them', () => {
    for (const name of ['DATABASE_WORKER_URL', 'ORG_NAME']) {
      const all = example.split('\n');
      const at = all.findIndex((line) => line.startsWith(`${name}=`));
      let first = at;
      while (first > 0 && all[first - 1]?.startsWith('#') === true) first -= 1;
      const comment = all.slice(first, at).join('\n').toLowerCase();
      expect(comment).toMatch(/outbox|mail lane/);
    }
  });
});
