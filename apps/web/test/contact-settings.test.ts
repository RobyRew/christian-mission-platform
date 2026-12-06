/**
 * The settings the contact forms add to the public site (docs/slices/P1-09.md, "The pieces": `src/settings.ts`,
 * acceptance test 7): `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (both or neither), `TURNSTILE_ORIGIN`
 * (an optional origin, the vendor's by default), `WEB_FORM_SECRET` (32 bytes in base64) and
 * `WEB_TRUSTED_PROXIES`. A fault is named by its setting and never by its value; `forms` is set only when
 * the keys, the form secret and `DATABASE_WEB_URL` all are. The trusted proxies are a set beside it,
 * undefined when none is trusted (the lead's ruling).
 */
import { SettingsError } from '@platform/core/settings';
import { describe, expect, test } from 'vitest';

import { loadSettings } from '../src/settings.ts';

const NEEDED = {
  WEB_ORIGIN: 'https://example.org',
  APP_ORIGIN: 'https://app.example.org',
  ORG_NAME: 'Harvest Road Mission',
};

/** Invented values. The site key and the secret are the vendor's published test keys. */
const SITE_KEY = '1x00000000000000000000BB';
const SECRET_KEY = '1x0000000000000000000000000000000AA';
const FORM_SECRET = Buffer.alloc(32, 0x5a).toString('base64');
const DATABASE = 'postgresql://web_ro:secret@db.example.org:5432/platform';

const FORMS = {
  ...NEEDED,
  DATABASE_WEB_URL: DATABASE,
  TURNSTILE_SITE_KEY: SITE_KEY,
  TURNSTILE_SECRET_KEY: SECRET_KEY,
  WEB_FORM_SECRET: FORM_SECRET,
};

type Env = Record<string, string | undefined>;

/** The names of the settings `env` is refused for; empty when it is taken. */
function invalid(env: Env): readonly string[] {
  try {
    loadSettings(env);
  } catch (error) {
    if (error instanceof SettingsError) return error.settings;
    throw error;
  }
  return [];
}

/** The text of the error `env` is refused with; the test fails when it is taken. */
function refusal(env: Env): string {
  try {
    loadSettings(env);
  } catch (error) {
    expect(error).toBeInstanceOf(SettingsError);
    return String(error);
  }
  throw new Error('The settings were taken');
}

function without(env: Env, ...names: string[]): Env {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name)));
}

describe('test 7: forms, set when every part is', () => {
  test('holds the site key, the secret, the default origin and the form secret', () => {
    const forms = loadSettings(FORMS).forms;
    expect(forms).toBeDefined();
    expect(forms?.siteKey).toBe(SITE_KEY);
    expect(forms?.secret).toBe(SECRET_KEY);
    expect(forms?.botCheckOrigin).toBe('https://challenges.cloudflare.com');
    expect(forms?.formSecret).toBeDefined();
  });

  test('takes TURNSTILE_ORIGIN as the origin of the bot check', () => {
    const settings = loadSettings({ ...FORMS, TURNSTILE_ORIGIN: 'https://bot-check.example.org' });
    expect(settings.forms?.botCheckOrigin).toBe('https://bot-check.example.org');
  });

  test('takes a stand-in of the bot check over plain HTTP on the machine itself', () => {
    const settings = loadSettings({ ...FORMS, TURNSTILE_ORIGIN: 'http://127.0.0.1:4410' });
    expect(settings.forms?.botCheckOrigin).toBe('http://127.0.0.1:4410');
  });

  test('reads an empty TURNSTILE_ORIGIN as absent', () => {
    expect(loadSettings({ ...FORMS, TURNSTILE_ORIGIN: '' }).forms?.botCheckOrigin).toBe(
      'https://challenges.cloudflare.com',
    );
  });
});

describe('test 7: forms, undefined when a part is missing', () => {
  test('without the keys of the bot check', () => {
    const env = without(FORMS, 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY');
    expect(invalid(env)).toEqual([]);
    expect(loadSettings(env).forms).toBeUndefined();
  });

  test('without the form secret', () => {
    const env = without(FORMS, 'WEB_FORM_SECRET');
    expect(invalid(env)).toEqual([]);
    expect(loadSettings(env).forms).toBeUndefined();
    expect(loadSettings({ ...FORMS, WEB_FORM_SECRET: '' }).forms).toBeUndefined();
  });

  test('without DATABASE_WEB_URL', () => {
    const env = without(FORMS, 'DATABASE_WEB_URL');
    expect(invalid(env)).toEqual([]);
    expect(loadSettings(env).forms).toBeUndefined();
    expect(loadSettings({ ...FORMS, DATABASE_WEB_URL: '' }).forms).toBeUndefined();
  });

  test('with none of its settings, as a site without forms starts', () => {
    expect(loadSettings(NEEDED).forms).toBeUndefined();
    expect(loadSettings({ ...NEEDED, DATABASE_WEB_URL: DATABASE }).forms).toBeUndefined();
  });
});

describe('test 7: the keys of the bot check, both or neither', () => {
  test('refuses the site key without the secret, naming a key and not its value', () => {
    const env = without(FORMS, 'TURNSTILE_SECRET_KEY');
    const names = invalid(env);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names)
      expect(['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']).toContain(name);
    expect(refusal(env)).not.toContain(SITE_KEY);
  });

  test('refuses the secret without the site key, naming a key and not its value', () => {
    const env = without(FORMS, 'TURNSTILE_SITE_KEY');
    const names = invalid(env);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names)
      expect(['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']).toContain(name);
    expect(refusal(env)).not.toContain(SECRET_KEY);
  });

  test('refuses an empty secret beside a site key', () => {
    const names = invalid({ ...FORMS, TURNSTILE_SECRET_KEY: '' });
    expect(names.length).toBeGreaterThan(0);
    for (const name of names)
      expect(['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']).toContain(name);
  });
});

describe('test 7: WEB_FORM_SECRET, 32 bytes of base64', () => {
  const MALFORMED = [
    ['31 bytes', Buffer.alloc(31, 0x41).toString('base64')],
    ['33 bytes', Buffer.alloc(33, 0x42).toString('base64')],
    ['16 bytes', Buffer.alloc(16, 0x43).toString('base64')],
    ['not base64', 'this-is-not-base64-at-all-!!!!!!!!!!!!!!!!!!'],
    ['32 characters of plain text', 'plain-text-secret-of-32-chars-xx'],
  ] as const;

  test.each(MALFORMED)('refuses %s by its name and never its value', (_what, value) => {
    const env = { ...FORMS, WEB_FORM_SECRET: value };
    expect(invalid(env)).toEqual(['WEB_FORM_SECRET']);
    const text = refusal(env);
    expect(text).toContain('WEB_FORM_SECRET');
    expect(text).not.toContain(value);
  });

  test('takes 32 bytes of base64', () => {
    expect(invalid(FORMS)).toEqual([]);
    expect(Buffer.from(FORM_SECRET, 'base64')).toHaveLength(32);
  });

  test('refuses 32 bytes written with pad bits set, a spelling no base64 encoder writes, by its name', () => {
    // 32 bytes are 43 characters and `=`: the last character carries two bits the bytes do not hold,
    // which RFC 4648 (3.5) has an encoder set to zero. Setting one decodes to the same 32 bytes.
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const last = alphabet.indexOf(FORM_SECRET.charAt(42));
    expect(last % 4).toBe(0);
    const spelled = `${FORM_SECRET.slice(0, 42)}${alphabet.charAt(last + 1)}=`;
    expect(Buffer.from(spelled, 'base64')).toEqual(Buffer.from(FORM_SECRET, 'base64'));

    const env = { ...FORMS, WEB_FORM_SECRET: spelled };
    expect(invalid(env)).toEqual(['WEB_FORM_SECRET']);
    expect(refusal(env)).not.toContain(spelled);
  });
});

describe('test 7: TURNSTILE_ORIGIN, an origin', () => {
  const MALFORMED = [
    ['plain HTTP to another machine', 'http://secret-host-one.example', 'secret-host-one'],
    ['a path after the host', 'https://secret-host-two.example/turnstile', 'secret-host-two'],
    ['a query', 'https://secret-host-three.example/?a=1', 'secret-host-three'],
    ['no scheme', 'secret-host-four.example', 'secret-host-four'],
    ['not an address', 'not an origin at all', 'not an origin'],
  ] as const;

  test.each(MALFORMED)('refuses %s by its name and never its value', (_what, value, secret) => {
    const env = { ...FORMS, TURNSTILE_ORIGIN: value };
    expect(invalid(env)).toEqual(['TURNSTILE_ORIGIN']);
    const text = refusal(env);
    expect(text).toContain('TURNSTILE_ORIGIN');
    expect(text).not.toContain(secret);
  });
});

describe('test 7: the trusted proxies', () => {
  test('are undefined when the setting is missing or empty', () => {
    expect(loadSettings(FORMS).trustedProxies).toBeUndefined();
    expect(loadSettings({ ...FORMS, WEB_TRUSTED_PROXIES: '' }).trustedProxies).toBeUndefined();
  });

  test('are the set of the addresses listed, separated by commas', () => {
    const proxies = loadSettings({
      ...FORMS,
      WEB_TRUSTED_PROXIES: '10.0.0.2, 10.0.0.3',
    }).trustedProxies;
    expect(proxies).toBeInstanceOf(Set);
    expect([...(proxies ?? [])].sort()).toEqual(['10.0.0.2', '10.0.0.3']);
  });

  test('take a range beside an exact address, and answer for the addresses inside it', () => {
    // docs/slices/P0-07.md, decision 12 and ruling 15: the edge network's subnet is trusted as a range,
    // since the proxy's address on it changes when the proxy is recreated. A setting that refused every
    // range again would be refused here by its name.
    const env = { ...FORMS, WEB_TRUSTED_PROXIES: '10.0.0.2, 172.18.0.0/16' };
    expect(invalid(env)).toEqual([]);
    const proxies = loadSettings(env).trustedProxies;
    expect(proxies).toBeDefined();
    expect(proxies?.has('172.18.0.1')).toBe(true);
    expect(proxies?.has('172.18.200.4')).toBe(true);
    expect(proxies?.has('172.19.0.1')).toBe(false);
    expect(proxies?.has('10.0.0.2')).toBe(true);
    expect(proxies?.has('10.0.0.3')).toBe(false);
  });

  test('take a range alone, of either family', () => {
    expect(invalid({ ...FORMS, WEB_TRUSTED_PROXIES: '172.18.0.0/16' })).toEqual([]);
    expect(invalid({ ...FORMS, WEB_TRUSTED_PROXIES: '2001:db8::/32' })).toEqual([]);
    const proxies = loadSettings({ ...FORMS, WEB_TRUSTED_PROXIES: '2001:db8::/32' }).trustedProxies;
    expect(proxies?.has('2001:db8:ffff::1')).toBe(true);
    expect(proxies?.has('2001:db9::1')).toBe(false);
  });

  test.each([
    ['a host name', 'proxy-one.example.org', 'proxy-one'],
    ['an address beside a host name', '10.0.0.2, proxy-two.example.org', 'proxy-two'],
    ['a range longer than an address', '10.0.0.0/33', '10.0.0.0/33'],
    ['an empty entry after a comma', '10.0.0.9,', '10.0.0.9'],
  ] as const)('refuses %s by its name and never its value', (_what, value, secret) => {
    // The setting is addresses and ranges separated by commas (docs/slices/P0-07.md, decision 12).
    const env = { ...FORMS, WEB_TRUSTED_PROXIES: value };
    expect(invalid(env)).toEqual(['WEB_TRUSTED_PROXIES']);
    const text = refusal(env);
    expect(text).toContain('WEB_TRUSTED_PROXIES');
    expect(text).not.toContain(secret);
  });
});
