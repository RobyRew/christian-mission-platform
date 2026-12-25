// The one word the public site is told (src/site-word.ts, src/site-domain.ts; docs/slices/P1-23.md, section 2, "How the
// site knows"): for which domain, when, until when, and that it never stands without the setting.
import { describe, expect, test } from 'vitest';

import { loadSettings } from '../src/settings.ts';
import { siteDomainIn, siteDomainProblem } from '../src/site-domain.ts';
import {
  dropSiteWord,
  keepSiteWord,
  SESSION_LIFE_MS,
  SITE_WORD_COOKIE,
  siteWordOf,
} from '../src/site-word.ts';

const ORIGINS = { APP_ORIGIN: 'https://app.example.org', WEB_ORIGIN: 'https://example.org' };

describe('SITE_COOKIE_DOMAIN', () => {
  test('is no setting when it is not there, or empty', () => {
    for (const env of [ORIGINS, { ...ORIGINS, SITE_COOKIE_DOMAIN: '  ' }]) {
      expect(siteDomainIn(env)).toBeUndefined();
      expect(siteDomainProblem(env)).toBeUndefined();
    }
  });

  test('is a domain both hosts end with', () => {
    const env = { ...ORIGINS, SITE_COOKIE_DOMAIN: ' Example.org ' };
    expect(siteDomainProblem(env)).toBeUndefined();
    expect(siteDomainIn(env)).toBe('example.org');
    const deeper = {
      APP_ORIGIN: 'https://app.camp.example.org',
      WEB_ORIGIN: 'https://camp.example.org',
      SITE_COOKIE_DOMAIN: 'camp.example.org',
    };
    expect(siteDomainProblem(deeper)).toBeUndefined();
  });

  test.each([
    ['one name', 'localhost'],
    ['a whole ending', 'org'],
    ['an address', '192.0.2.10'],
    ['an address of the sixth version', '[2001:db8::1]'],
    ['a dot before it', '.example.org'],
    ['a dot after it', 'example.org.'],
    ['an origin', 'https://example.org'],
    ['a port', 'example.org:8443'],
    ['a path', 'example.org/app'],
    ['two of them', 'example.org,example.net'],
    ['a hyphen at the end of a name', 'example-.org'],
  ])('%s is out of form, and the sentence says what is asked', (_name, value) => {
    const problem = siteDomainProblem({ ...ORIGINS, SITE_COOKIE_DOMAIN: value });
    expect(problem).toContain('at least one dot');
  });

  test.each([
    ['another domain', { ...ORIGINS, SITE_COOKIE_DOMAIN: 'example.net' }],
    ['the app’s host alone', { ...ORIGINS, SITE_COOKIE_DOMAIN: 'app.example.org' }],
    [
      'the end of a name and not of a domain',
      { ...ORIGINS, WEB_ORIGIN: 'https://notexample.org', SITE_COOKIE_DOMAIN: 'example.org' },
    ],
  ])('%s is no end of both hosts', (_name, env) => {
    const problem = siteDomainProblem(env);
    expect(problem).toContain('both hosts');
    expect(problem).not.toContain(env.SITE_COOKIE_DOMAIN);
  });

  const FULL = {
    ...ORIGINS,
    ORG_NAME: 'Example Missions',
    APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
    IDP_ENDPOINT: 'https://id.example.org',
    IDP_APP_ID: 'example-app-id',
    IDP_APP_SECRET: 'example-app-secret-0001',
    IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
    IDP_READER_APP_ID: 'example-reader-id',
    IDP_READER_APP_SECRET: 'example-reader-secret-0001',
    DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
  };

  test('is among the settings, and stops them with its sentence when it is wrong', () => {
    expect(loadSettings(FULL).siteCookieDomain).toBeUndefined();
    expect(loadSettings({ ...FULL, SITE_COOKIE_DOMAIN: 'example.org' }).siteCookieDomain).toBe(
      'example.org',
    );
    expect(() => loadSettings({ ...FULL, SITE_COOKIE_DOMAIN: 'example.net' })).toThrow(
      /SITE_COOKIE_DOMAIN has to be the end of both hosts/,
    );
  });
});

interface Written {
  name: string;
  value: string | undefined;
  options: Record<string, unknown>;
}

/** A browser's cookies, and what was written to them. */
function browser(held?: string) {
  const written: Written[] = [];
  let value = held;
  return {
    written,
    cookies: {
      get: (name: string) =>
        (name === SITE_WORD_COOKIE && value !== undefined ? { value } : undefined) as never,
      set: (name: string, given: unknown, options: unknown) => {
        value = String(given);
        written.push({ name, value, options: options as Record<string, unknown> });
      },
      delete: (name: string, options: unknown) => {
        value = undefined;
        written.push({ name, value, options: options as Record<string, unknown> });
      },
    },
  };
}

const SETTINGS = { secure: true, siteCookieDomain: 'example.org' };
const NOW = 1_800_000_000_000;
const SESSION = { signedInAt: NOW - 86_400_000 };
const SHARED = { path: '/', domain: 'example.org', httpOnly: true, sameSite: 'lax', secure: true };

describe('the word', () => {
  const keep = (
    held: string | undefined,
    given: {
      session?: { signedInAt: number } | undefined;
      edits?: boolean;
      again?: boolean;
      settings?: { secure: boolean; siteCookieDomain: string | undefined };
    },
  ) => {
    const { cookies, written } = browser(held);
    let asked = 0;
    return keepSiteWord({
      cookies,
      settings: given.settings ?? SETTINGS,
      session: 'session' in given ? given.session : SESSION,
      edits: () => {
        asked += 1;
        return Promise.resolve(given.edits ?? false);
      },
      again: given.again ?? false,
      now: NOW,
    }).then(() => ({ written, asked }));
  };

  test('is written beside a session, for the shared domain, until the session itself ends', async () => {
    const left = (SESSION_LIFE_MS - 86_400_000) / 1000;
    expect((await keep(undefined, {})).written).toEqual([
      { name: 'signed-in', value: 'yes', options: { ...SHARED, maxAge: left } },
    ]);
    expect((await keep(undefined, { edits: true })).written).toMatchObject([{ value: 'edit' }]);
  });

  test('is asked again where it is told to, and written when it changed', async () => {
    expect(await keep('yes', {})).toEqual({ written: [], asked: 0 });
    expect(await keep('yes', { again: true })).toEqual({ written: [], asked: 1 });
    expect((await keep('yes', { again: true, edits: true })).written).toMatchObject([
      { value: 'edit' },
    ]);
    expect((await keep('edit', { again: true })).written).toMatchObject([{ value: 'yes' }]);
    // A word nobody of here wrote counts for none.
    expect((await keep('admin', {})).written).toMatchObject([{ value: 'yes' }]);
  });

  test('is taken away when a page finds no session, for the domain it was written for', async () => {
    expect(await keep('yes', { session: undefined })).toEqual({
      written: [{ name: 'signed-in', value: undefined, options: SHARED }],
      asked: 0,
    });
    expect((await keep(undefined, { session: undefined })).written).toEqual([]);
  });

  test('is not written for a session past its end', async () => {
    const session = { signedInAt: NOW - SESSION_LIFE_MS };
    expect((await keep(undefined, { session })).written).toEqual([]);
  });

  test('is never there without the setting', async () => {
    const settings = { secure: true, siteCookieDomain: undefined };
    expect(await keep(undefined, { settings, edits: true, again: true })).toEqual({
      written: [],
      asked: 0,
    });
    const { cookies, written } = browser('yes');
    dropSiteWord(cookies, settings);
    expect(written).toEqual([]);
  });

  test('is one of two words', () => {
    expect(['yes', 'edit', 'no', '', undefined].map(siteWordOf)).toEqual([
      'yes',
      'edit',
      undefined,
      undefined,
      undefined,
    ]);
  });
});
