import type { APIContext } from 'astro';
import { describe, expect, test } from 'vitest';

import type { Access, Session } from '../src/guard.ts';
import { GET } from '../src/pages/index.ts';
import { loadSettings } from '../src/settings.ts';

// docs/slices/P0-02c.md, part 2, decision 22 and acceptance 40: `/` sends the browser to the public site,
// with a 303 that no cache keeps, whether or not the request is signed in. The provider returns there
// after a sign-out and after a failed callback.

const WEB_ORIGIN = 'https://example.org';

const SETTINGS = loadSettings({
  APP_ORIGIN: 'https://app.example.org',
  ORG_NAME: 'Example Missions',
  APP_SESSION_SECRET: 'session-secret-of-an-example-0001',
  IDP_ENDPOINT: 'https://id.example.org',
  IDP_APP_ID: 'example-app-id',
  IDP_APP_SECRET: 'example-app-secret-0001',
  IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
  IDP_READER_APP_ID: 'example-reader-id',
  IDP_READER_APP_SECRET: 'example-reader-secret-0001',
  WEB_ORIGIN,
  DATABASE_APP_URL: 'postgresql://app_rw:database-password-0001@db.example.org:5432/platform',
});

const SIGNED_OUT: Access = {
  session: undefined,
  person: undefined,
  actor: undefined,
  decision: undefined,
};

const SESSION = {
  sub: 'user-example',
  signedInAt: 1_800_000_000_000,
  handle: 'example-handle',
  verifiedEmail: undefined,
} as Session;

const SIGNED_IN: Access = { ...SIGNED_OUT, session: SESSION };

/** The context the middleware hands the route of `/`, with what the guard read. */
function contextOf(access: Access, cookie?: string, search = ''): APIContext {
  const url = new URL(`/${search}`, SETTINGS.origin);
  const headers = new Headers(cookie === undefined ? {} : { cookie });
  return {
    request: new Request(url, { headers }),
    url,
    params: {},
    locals: { settings: SETTINGS, requestId: 'example-request-id', access },
  } as unknown as APIContext;
}

/** The address an answer sends the browser to, read against the public site when it is relative. */
function locationOf(response: Response): string {
  const location = response.headers.get('location');
  if (location === null) throw new Error('The answer names no location.');
  return new URL(location, WEB_ORIGIN).href;
}

describe('the route / (P0-02c acceptance 40)', () => {
  test.each([
    ['signed out', contextOf(SIGNED_OUT)],
    ['signed in', contextOf(SIGNED_IN, '__Host-sid=example-cookie-value')],
    ['after a sign-out', contextOf(SIGNED_OUT, undefined, '?state=example')],
    ['after a failed callback', contextOf(SIGNED_OUT, undefined, '?auth_error=1')],
  ])('40: answers 303 to WEB_ORIGIN with cache-control no-store, %s', async (_, context) => {
    const response = await Promise.resolve(GET(context));
    expect(response.status).toBe(303);
    expect(locationOf(response)).toBe(`${WEB_ORIGIN}/`);
    expect(new URL(locationOf(response)).origin).toBe(WEB_ORIGIN);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  test('40: carries nothing of the request on to the public site', async () => {
    const response = await Promise.resolve(
      GET(contextOf(SIGNED_IN, '__Host-sid=example-cookie-value', '?auth_error=1')),
    );
    const location = response.headers.get('location') ?? '';
    expect(location).not.toContain('auth_error');
    expect(location).not.toContain('example-cookie-value');
    expect(location).not.toContain('user-example');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  test('40: follows the setting, not a fixed address', async () => {
    const other = { ...SETTINGS, webOrigin: 'https://www.example.org' };
    const url = new URL('/', SETTINGS.origin);
    const context = {
      request: new Request(url),
      url,
      params: {},
      locals: { settings: other, requestId: 'example-request-id', access: SIGNED_OUT },
    } as unknown as APIContext;
    const response = await Promise.resolve(GET(context));
    expect(response.status).toBe(303);
    expect(
      new URL(response.headers.get('location') ?? '', 'https://unset.example.org').origin,
    ).toBe('https://www.example.org');
  });
});
