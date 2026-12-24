import { SettingsError } from '@platform/core/settings';
import type pg from 'pg';
import { afterAll, describe, expect, test } from 'vitest';

import { appPool } from '../src/database.ts';
import { loadSettings } from '../src/settings.ts';

// docs/slices/P0-10.md, part A, and docs/slices/P0-02c.md, part 2 (decisions 25 and 32, acceptance 27):
// the settings of `app`. A missing or malformed one is named, never shown.

const SESSION_SECRET = 'session-secret-of-an-example-0001';
const DATABASE = 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform';
const ORG_NAME = 'Example Missions';

/**
 * Every required setting of decision 25, with invented values in form, and the organisation's name, which
 * `app` requires as `web` does (docs/slices/P1-12.md, ruling 30).
 */
const FULL: Readonly<Record<string, string>> = {
  APP_ORIGIN: 'https://app.example.org',
  APP_SESSION_SECRET: SESSION_SECRET,
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN: 'https://example.org',
  DATABASE_APP_URL: DATABASE,
  ORG_NAME,
};

/** The settings of decision 25 and ruling 30 that `loadSettings` cannot do without. */
const REQUIRED = [
  'APP_ORIGIN',
  'APP_SESSION_SECRET',
  'IDP_ENDPOINT',
  'IDP_APP_ID',
  'IDP_APP_SECRET',
  'IDP_WEBHOOK_SIGNING_KEY',
  'IDP_READER_APP_ID',
  'IDP_READER_APP_SECRET',
  'WEB_ORIGIN',
  'DATABASE_APP_URL',
  'ORG_NAME',
] as const;

/** The value of the self-hosted provider's Management API resource (infra/.env.example). */
const SELF_HOSTED_RESOURCE = 'https://default.logto.app/api';

/** The environment `FULL` with `changes` over it; a change to `undefined` removes the setting. */
function envWith(changes: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const env: Record<string, string> = { ...FULL };
  for (const [name, value] of Object.entries(changes)) {
    if (value === undefined) Reflect.deleteProperty(env, name);
    else env[name] = value;
  }
  return env;
}

/** The error `loadSettings` throws for `env`; the test fails when it throws none or another. */
function refusalOf(env: Record<string, string>): SettingsError {
  try {
    loadSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) return error;
    throw error;
  }
  throw new Error('loadSettings took the settings.');
}

function faults(env: Record<string, string>): readonly string[] {
  try {
    loadSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) return error.settings;
    throw error;
  }
  return [];
}

/** The texts of a refusal a log or an answer could show. */
function textsOf(error: SettingsError): string {
  return [error.message, String(error), JSON.stringify(error.settings)].join('\n');
}

describe('the settings of app', () => {
  test('take the origins, and know an https origin as secure', () => {
    const settings = loadSettings(FULL);
    expect(settings.origin).toBe('https://app.example.org');
    expect(settings.secure).toBe(true);
    expect(settings.identityOrigin).toBe('https://id.example.org');
    expect(settings.webOrigin).toBe('https://example.org');
    expect(settings.chatOrigin).toBeUndefined();
  });

  test('take an origin written with the slash that ends it, and keep it without', () => {
    const settings = loadSettings(
      envWith({
        APP_ORIGIN: 'https://app.example.org/',
        IDP_ENDPOINT: 'https://id.example.org/',
        CHAT_ORIGIN: 'https://chat.example.org/',
        WEB_ORIGIN: 'https://example.org/',
      }),
    );
    expect(settings.origin).toBe('https://app.example.org');
    expect(settings.identityOrigin).toBe('https://id.example.org');
    expect(settings.idp.endpoint).toBe('https://id.example.org');
    expect(settings.chatOrigin).toBe('https://chat.example.org');
    expect(settings.webOrigin).toBe('https://example.org');
  });

  test('know a local origin over http as not secure', () => {
    expect(loadSettings(envWith({ APP_ORIGIN: 'http://127.0.0.1:4402' }))).toMatchObject({
      origin: 'http://127.0.0.1:4402',
      secure: false,
    });
  });

  test('name the origin when it is missing, empty or out of form', () => {
    expect(faults(envWith({ APP_ORIGIN: undefined }))).toEqual(['APP_ORIGIN']);
    expect(faults(envWith({ APP_ORIGIN: '' }))).toEqual(['APP_ORIGIN']);
    for (const value of [
      'app.example.org',
      'http://app.example.org',
      'https://app.example.org/x',
    ]) {
      expect(faults(envWith({ APP_ORIGIN: value })), value).toEqual(['APP_ORIGIN']);
    }
  });

  test('name each origin that is out of form, and never a value', () => {
    const env = envWith({
      IDP_ENDPOINT: 'https://id.example.org/secret-path',
      CHAT_ORIGIN: 'chat.example.org',
    });
    expect(faults(env)).toEqual(['CHAT_ORIGIN', 'IDP_ENDPOINT']);
    expect(textsOf(refusalOf(env))).not.toContain('secret-path');
  });
});

describe('the session settings of app (P0-02c acceptance 27)', () => {
  test('27: take every setting of decision 25 into its place', () => {
    const settings = loadSettings(
      envWith({
        IDP_MANAGEMENT_ENDPOINT: 'https://idp-internal.example.org',
        IDP_MANAGEMENT_RESOURCE: 'https://management.example.org/api',
      }),
    );
    expect(settings.sessionSecret).toBe(SESSION_SECRET);
    expect(settings.webOrigin).toBe('https://example.org');
    expect(settings.database).toBe(DATABASE);
    expect(settings.identityOrigin).toBe('https://id.example.org');
    expect(settings.idp).toEqual({
      endpoint: 'https://id.example.org',
      appId: 'example-app-id',
      appSecret: 'example-app-secret-0001',
      webhookSigningKey: 'example-signing-key-0001',
      reader: {
        endpoint: 'https://idp-internal.example.org',
        appId: 'example-reader-id',
        appSecret: 'example-reader-secret-0001',
        resource: 'https://management.example.org/api',
      },
    });
  });

  test('27: name all the required settings when the environment is empty', () => {
    expect([...faults({})].sort()).toEqual([...REQUIRED].sort());
  });

  test.each(REQUIRED)('27: name %s alone when it is missing, and when it is empty', (name) => {
    expect(faults(envWith({ [name]: undefined }))).toEqual([name]);
    expect(faults(envWith({ [name]: '' }))).toEqual([name]);
  });

  test("ruling 30: take the organisation's name as it is written, trimmed", () => {
    expect(loadSettings(FULL).organisation).toBe(ORG_NAME);
    expect(loadSettings(envWith({ ORG_NAME: `  ${ORG_NAME} ` })).organisation).toBe(ORG_NAME);
  });

  test.each([
    ['81 characters', 'E'.repeat(81)],
    ['a line break', 'Example\nMissions'],
    ['a control character', 'Example\u0007Missions'],
  ])(
    'ruling 30: refuse an organisation name of %s, naming ORG_NAME and not its value',
    (_, value) => {
      const error = refusalOf(envWith({ ORG_NAME: value }));
      expect(error.settings).toEqual(['ORG_NAME']);
      expect(textsOf(error)).not.toContain(value);
    },
  );

  test('32 of P1-09: take the address of MAIL_REPLY_TO, and none without it', () => {
    expect(loadSettings(envWith({ MAIL_REPLY_TO: 'team@example.org' })).replyTo).toBe(
      'team@example.org',
    );
    expect(loadSettings(envWith({ MAIL_REPLY_TO: undefined })).replyTo).toBeUndefined();
    expect(loadSettings(envWith({ MAIL_REPLY_TO: '' })).replyTo).toBeUndefined();
  });

  test.each(['not an address', 'team@example.org, other@example.org', 'Team <team@example.org>'])(
    '32 of P1-09: refuse %s, naming MAIL_REPLY_TO and not its value',
    (value) => {
      const error = refusalOf(envWith({ MAIL_REPLY_TO: value }));
      expect(error.settings).toEqual(['MAIL_REPLY_TO']);
      expect(textsOf(error)).not.toContain(value);
    },
  );

  test('53 of P1-12: each secret of applying is 32 bytes in base64, and is refused by its name otherwise', () => {
    const secrets = ['APP_FORM_SECRET', 'RATE_COUNTER_SECRET', 'MAIL_ADDRESS_SECRET'];
    const whole = Buffer.alloc(32, 5).toString('base64');
    const all = Object.fromEntries(secrets.map((name) => [name, whole]));
    const bytes = new Uint8Array(32).fill(5);
    expect(loadSettings(envWith(all)).applySecrets).toEqual({
      form: bytes,
      counter: bytes,
      address: bytes,
    });
    for (const name of secrets) {
      for (const value of [
        Buffer.alloc(31, 5).toString('base64'),
        'this is no base64, whatever its length is!!',
      ]) {
        const refusal = refusalOf(envWith({ ...all, [name]: value }));
        expect(refusal.settings, `${name} ${value}`).toEqual([name]);
        expect(textsOf(refusal)).not.toContain(value);
      }
      // One left out leaves applying out, and the service starts.
      expect(loadSettings(envWith({ ...all, [name]: undefined })).applySecrets, name).toBe(
        undefined,
      );
    }
  });

  test('rule 4 of P1-19: the bot check is on with both keys, off without them, and one alone names the other', () => {
    const keys = { TURNSTILE_SITE_KEY: 'example-site-key', TURNSTILE_SECRET_KEY: 'example-secret' };
    expect(loadSettings(envWith({})).botCheck).toBeUndefined();
    expect(loadSettings(envWith(keys)).botCheck).toEqual({
      siteKey: 'example-site-key',
      secret: 'example-secret',
      origin: 'https://challenges.cloudflare.com',
    });
    const own = { ...keys, TURNSTILE_ORIGIN: 'https://bots.example.org/' };
    expect(loadSettings(envWith(own)).botCheck?.origin).toBe('https://bots.example.org');
    expect(faults(envWith({ TURNSTILE_SITE_KEY: 'example-site-key' }))).toEqual([
      'TURNSTILE_SECRET_KEY',
    ]);
    expect(faults(envWith({ TURNSTILE_SECRET_KEY: 'example-secret' }))).toEqual([
      'TURNSTILE_SITE_KEY',
    ]);
    expect(faults(envWith({ ...keys, TURNSTILE_ORIGIN: 'no origin' }))).toEqual([
      'TURNSTILE_ORIGIN',
    ]);
  });

  test('27: refuse a session secret of 31 characters and take one of 32', () => {
    expect(faults(envWith({ APP_SESSION_SECRET: 's'.repeat(31) }))).toEqual(['APP_SESSION_SECRET']);
    expect(loadSettings(envWith({ APP_SESSION_SECRET: 's'.repeat(32) })).sessionSecret).toBe(
      's'.repeat(32),
    );
  });

  test.each([
    ['IDP_APP_ID', 128],
    ['IDP_READER_APP_ID', 128],
    ['IDP_APP_SECRET', 256],
    ['IDP_READER_APP_SECRET', 256],
    ['IDP_WEBHOOK_SIGNING_KEY', 256],
  ] as const)('27: take %s of 1 to %i printable characters and name it otherwise', (name, most) => {
    expect(faults(envWith({ [name]: 'a' }))).toEqual([]);
    expect(faults(envWith({ [name]: 'a'.repeat(most) }))).toEqual([]);
    expect(faults(envWith({ [name]: 'a'.repeat(most + 1) }))).toEqual([name]);
    for (const value of ['line\nbreak', 'tab\there', 'bell\u0007', 'nul\u0000']) {
      expect(faults(envWith({ [name]: value })), JSON.stringify(value)).toEqual([name]);
    }
  });

  test.each(['IDP_ENDPOINT', 'WEB_ORIGIN', 'IDP_MANAGEMENT_ENDPOINT'])(
    '27: name %s when it is no origin',
    (name) => {
      for (const value of [
        'id.example.org',
        'https://id.example.org/path',
        'https://id.example.org/?a=1',
        'ftp://id.example.org',
      ]) {
        expect(faults(envWith({ [name]: value })), value).toEqual([name]);
      }
    },
  );

  test('27: name IDP_MANAGEMENT_RESOURCE when it is no absolute URL', () => {
    for (const value of ['management/api', '/api', 'not a url']) {
      expect(faults(envWith({ IDP_MANAGEMENT_RESOURCE: value })), value).toEqual([
        'IDP_MANAGEMENT_RESOURCE',
      ]);
    }
  });

  test('27: name IDP_MANAGEMENT_RESOURCE when it is not over HTTP or HTTPS, and take one that is', () => {
    for (const value of [
      'ftp://management.example.org/api',
      'ws://management.example.org/api',
      'file:///management/api',
      'urn:example:management-api',
      'mailto:management@example.org',
    ]) {
      expect(faults(envWith({ IDP_MANAGEMENT_RESOURCE: value })), value).toEqual([
        'IDP_MANAGEMENT_RESOURCE',
      ]);
    }
    for (const value of ['https://management.example.org/api', 'http://127.0.0.1:4411/api']) {
      expect(loadSettings(envWith({ IDP_MANAGEMENT_RESOURCE: value })).idp.reader.resource).toBe(
        value,
      );
    }
  });

  test('27: name DATABASE_APP_URL when it is a PostgreSQL address the driver cannot read', () => {
    for (const value of [
      'postgresql://app_rw:p@db.example.org:99999/platform',
      'postgresql://app_rw:p@[not-an-address]/platform',
      'postgresql://app_rw:p@db.example.org/platform?sslrootcert=/nonexistent/example-root.crt',
    ]) {
      expect(faults(envWith({ DATABASE_APP_URL: value })), value).toEqual(['DATABASE_APP_URL']);
    }
  });

  test('27: name DATABASE_APP_URL when it is no PostgreSQL address', () => {
    for (const value of [
      'mysql://app_rw:p@db.example.org/x',
      'https://db.example.org/x',
      'not an address',
    ]) {
      expect(faults(envWith({ DATABASE_APP_URL: value })), value).toEqual(['DATABASE_APP_URL']);
    }
  });

  test('27: a refusal names the settings at fault and holds none of their values', () => {
    const env = envWith({
      APP_SESSION_SECRET: 'short-secret-value-x',
      IDP_APP_SECRET: 'app-secret-hidden\nvalue',
      IDP_WEBHOOK_SIGNING_KEY: 'k'.repeat(257),
      IDP_READER_APP_SECRET: 'reader-secret-hidden\u0007',
      DATABASE_APP_URL: 'mysql://app_rw:hunter2@db-hidden.example.org/x',
    });
    const error = refusalOf(env);
    expect([...error.settings].sort()).toEqual([
      'APP_SESSION_SECRET',
      'DATABASE_APP_URL',
      'IDP_APP_SECRET',
      'IDP_READER_APP_SECRET',
      'IDP_WEBHOOK_SIGNING_KEY',
    ]);
    const texts = textsOf(error);
    for (const name of error.settings) expect(texts).toContain(name);
    for (const value of [
      'short-secret-value-x',
      'app-secret-hidden',
      'k'.repeat(40),
      'reader-secret-hidden',
      'hunter2',
      'db-hidden.example.org',
    ]) {
      expect(texts, value).not.toContain(value);
    }
  });

  test('27: an empty IDP_MANAGEMENT_ENDPOINT gives IDP_ENDPOINT, and so does none', () => {
    expect(loadSettings(envWith({ IDP_MANAGEMENT_ENDPOINT: '' })).idp.reader.endpoint).toBe(
      'https://id.example.org',
    );
    expect(loadSettings(FULL).idp.reader.endpoint).toBe('https://id.example.org');
    expect(
      loadSettings(envWith({ IDP_MANAGEMENT_ENDPOINT: 'http://127.0.0.1:4411' })).idp.reader
        .endpoint,
    ).toBe('http://127.0.0.1:4411');
  });

  test('27: an empty IDP_MANAGEMENT_RESOURCE gives the self-hosted value, and so does none', () => {
    expect(loadSettings(envWith({ IDP_MANAGEMENT_RESOURCE: '' })).idp.reader.resource).toBe(
      SELF_HOSTED_RESOURCE,
    );
    expect(loadSettings(FULL).idp.reader.resource).toBe(SELF_HOSTED_RESOURCE);
  });

  test('27: APP_TRUSTED_PROXIES gives a set of its entries', () => {
    const settings = loadSettings(envWith({ APP_TRUSTED_PROXIES: '192.0.2.10, 198.51.100.0/24' }));
    expect(settings.trustedProxies.size).toBe(2);
    expect(settings.trustedProxies.has('192.0.2.10')).toBe(true);
    expect(settings.trustedProxies.has('198.51.100.77')).toBe(true);
    expect(settings.trustedProxies.has('203.0.113.5')).toBe(false);
  });

  test('27: an empty or missing APP_TRUSTED_PROXIES gives an empty set, which trusts no address', () => {
    for (const env of [envWith({ APP_TRUSTED_PROXIES: '' }), FULL]) {
      const proxies = loadSettings(env).trustedProxies;
      expect(proxies.size).toBe(0);
      expect(proxies.has('192.0.2.10')).toBe(false);
      expect(proxies.has('127.0.0.1')).toBe(false);
    }
  });

  test('27: name APP_TRUSTED_PROXIES when an entry is no address or range', () => {
    for (const value of ['proxy.example.org', '192.0.2.10,,198.51.100.1', '0.0.0.0/0']) {
      expect(faults(envWith({ APP_TRUSTED_PROXIES: value })), value).toEqual([
        'APP_TRUSTED_PROXIES',
      ]);
    }
  });
});

describe('the accounts a deployment admits (P0-02c decision 32, the lead ruling 1)', () => {
  const LISTED = ['user-ana', 'abc123def456'];

  /**
   * The setting that holds the listed ids, by its name in the settings: the one place whose collection
   * of texts is the list given. The specification names the variable and not the field, so the field is
   * found by what it holds.
   */
  function admittedField(settings: object): string {
    const found = Object.entries(settings).filter(([name, value]) => {
      if (name === 'trustedProxies') return false;
      if (!(value instanceof Set) && !Array.isArray(value)) return false;
      return (
        [...(value as Iterable<unknown>)].map(String).sort().join(',') ===
        [...LISTED].sort().join(',')
      );
    });
    expect(found.map(([name]) => name)).toHaveLength(1);
    const [entry] = found;
    if (entry === undefined) throw new Error('No setting holds the listed accounts.');
    return entry[0];
  }

  test('32: APP_SIGNIN_ALLOWED_SUBS gives the listed ids', () => {
    const settings = loadSettings(envWith({ APP_SIGNIN_ALLOWED_SUBS: LISTED.join(',') }));
    expect(admittedField(settings)).not.toBe('');
  });

  test('32: unset or empty, no list is kept, so every account is admitted', () => {
    const field = admittedField(
      loadSettings(envWith({ APP_SIGNIN_ALLOWED_SUBS: LISTED.join(',') })),
    );
    for (const env of [FULL, envWith({ APP_SIGNIN_ALLOWED_SUBS: '' })]) {
      const settings: Record<string, unknown> = { ...loadSettings(env) };
      expect(settings[field]).toBeUndefined();
    }
  });

  test('32: a value out of form is refused by the name of the setting, never with the value', () => {
    for (const value of ['user ana', 'user-ana,,user-ben', 'user-ana\nuser-ben']) {
      const error = refusalOf(envWith({ APP_SIGNIN_ALLOWED_SUBS: value }));
      expect(error.settings, JSON.stringify(value)).toEqual(['APP_SIGNIN_ALLOWED_SUBS']);
      expect(textsOf(error)).not.toContain('user-ana');
    }
  });

  test('32: an id is 1 to 128 letters, digits, hyphens or underscores (the lead ruling 12)', () => {
    for (const id of [
      'user-ana;drop',
      'user-ana<b>',
      'user.ana',
      'user@ana',
      'user:ana',
      'user/ana',
      'user+ana',
      'usér-ana',
      'a'.repeat(129),
    ]) {
      const error = refusalOf(envWith({ APP_SIGNIN_ALLOWED_SUBS: `user-ben,${id}` }));
      expect(error.settings, JSON.stringify(id)).toEqual(['APP_SIGNIN_ALLOWED_SUBS']);
      expect(textsOf(error)).not.toContain('user-ben');
    }
    const longest = 'A'.repeat(64) + 'z_9-'.repeat(16);
    const settings = loadSettings(envWith({ APP_SIGNIN_ALLOWED_SUBS: `${longest},abc_DEF-123,x` }));
    expect([...(settings.allowedSubs ?? [])].sort()).toEqual(['abc_DEF-123', longest, 'x'].sort());
  });
});

describe("app's pool (P0-02c decision 25)", () => {
  const pools = new Set<pg.Pool>();

  afterAll(async () => {
    for (const pool of pools) await pool.end();
  });

  test('25: one pool of 10 connections per process, to DATABASE_APP_URL, made at first use', () => {
    const settings = loadSettings(FULL);
    const first = appPool(settings);
    pools.add(first);

    expect(first.options.max).toBe(10);
    expect(first.options.connectionString).toBe(DATABASE);
    // Made, it has opened no connection: the probe of /healthz reaches the database through none.
    expect(first.totalCount).toBe(0);

    // A later call, with the settings read again, is handed the same pool.
    const again = appPool(loadSettings(FULL));
    pools.add(again);
    expect(again).toBe(first);
    expect(appPool(settings)).toBe(first);
  });
});
