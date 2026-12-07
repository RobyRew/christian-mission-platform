/**
 * The session of `app` on a migrated database (docs/slices/P0-02c.md, part 2, acceptance test 43; decisions
 * 18 and 19): `createAuth` with the helper's PostgreSQL store on the table `app_session`, signed in through
 * the helper's stand-in provider, which runs in this process. The browser's part is played by a cookie jar:
 * the helper's handlers are called with a context that reads and writes it.
 *
 * The rows are read as the cluster's superuser, so that what the table holds is seen as a backup would see
 * it.
 */
import { IDENTITY_PATHS } from '@platform/core/identity';
import { type CookieOptions, type RouteContext } from '@robyrew/astro-logto';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { createPool, withClient } from '../../../packages/db/src/client.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { loadSettings } from '../src/settings.ts';
import { createAuth, readSession } from '../src/session.ts';

const LONG_TIMEOUT = 60_000;

/** Invented values only: the origins are of example.org, the secrets are made for this test. */
const APP_ORIGIN = 'https://app.example.org';
const WEB_ORIGIN = 'https://mission.example.org';
const APP_ID = 'session-test-app';
const APP_SECRET = 'session-test-app-secret';
const READER_ID = 'session-test-reader';
const READER_SECRET = 'session-test-reader-secret';
const SESSION_SECRET = 'an-invented-session-secret-of-the-test-0001';
const OTHER_SESSION_SECRET = 'another-invented-session-secret-of-the-test-02';

/** Two accounts of the stand-in, invented. */
const LENA = { id: 'user-lena', username: 'lena_example', primaryEmail: 'lena@example.org' };
const OMAR = { id: 'user-omar', username: 'omar_example', primaryEmail: 'omar@example.org' };

let database: MigratedDatabase;
let provider: FakeLogto;
let pool: pg.Pool;

/** The settings of `app` for this test, every required one given an invented value. */
function settingsWith(
  sessionSecret: string,
  extra: Readonly<Record<string, string>> = {},
): ReturnType<typeof loadSettings> {
  return loadSettings({
    ...extra,
    APP_ORIGIN,
    WEB_ORIGIN,
    ORG_NAME: 'Example Missions',
    APP_SESSION_SECRET: sessionSecret,
    IDP_ENDPOINT: provider.endpoint,
    IDP_APP_ID: APP_ID,
    IDP_APP_SECRET: APP_SECRET,
    IDP_WEBHOOK_SIGNING_KEY: 'session-test-signing-key',
    IDP_READER_APP_ID: READER_ID,
    IDP_READER_APP_SECRET: READER_SECRET,
    DATABASE_APP_URL: database.urls.app,
  });
}

type Auth = ReturnType<typeof createAuth>;

let auth: Auth;

beforeAll(async () => {
  database = await migratedDatabase();
  provider = await startFakeLogto({
    apps: { [APP_ID]: APP_SECRET },
    m2mApps: { [READER_ID]: READER_SECRET },
    users: [LENA, OMAR],
  });
  pool = createPool(database.urls.app, 4);
  auth = createAuth(settingsWith(SESSION_SECRET), pool);
}, LONG_TIMEOUT);

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await pool.end();
  await provider.close();
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// The browser's part.
// ---------------------------------------------------------------------------------------------------------

/** The cookies a browser holds for `app`: a cookie set with no lifetime left is deleted. */
type Jar = Map<string, string>;

/** The part of a route's context the helper reads, over a jar. */
function contextFor(address: string, jar: Jar): RouteContext {
  const url = new URL(address);
  const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  return {
    url,
    request: new Request(url, { headers: cookie === '' ? {} : { cookie } }),
    cookies: {
      get: (name) => {
        const value = jar.get(name);
        return value === undefined ? undefined : { value };
      },
      set: (name: string, value: string, options: CookieOptions) => {
        if (options.maxAge <= 0) jar.delete(name);
        else jar.set(name, value);
      },
    },
    redirect: (path, status = 302) => new Response(null, { status, headers: { location: path } }),
  };
}

/** A request of a page of `app` carrying the session cookie `value`. */
function requestWith(value: string): Request {
  return new Request(`${APP_ORIGIN}/account`, {
    headers: { cookie: `${auth.cookieName}=${value}` },
  });
}

interface Row {
  id: string;
  data: string;
  created_at: string;
  expires_at: string;
  user_key: string | null;
}

async function sessionRows(): Promise<Row[]> {
  return withClient(
    database.urls.admin,
    async (client) =>
      (
        await client.query<Row>(
          'select id, data, created_at, expires_at, user_key from app_session',
        )
      ).rows,
  );
}

async function sessionIds(): Promise<Set<string>> {
  return new Set((await sessionRows()).map((row) => row.id));
}

/** The rows of the table that were not in `before`. */
async function rowsSince(before: ReadonlySet<string>): Promise<Row[]> {
  return (await sessionRows()).filter((row) => !before.has(row.id));
}

/** The first step of a sign-in: the helper's `signIn`, and the address of the provider it sends to. */
async function beginSignIn(
  using: Auth,
  jar: Jar,
): Promise<{ response: Response; authorization: string }> {
  const response = await using.signIn(contextFor(`${APP_ORIGIN}${IDENTITY_PATHS.signIn}`, jar));
  const authorization = response.headers.get('location') ?? '';
  return { response, authorization };
}

/** The second step: the provider approves `account`, and the helper's `callback` takes its answer. */
async function finishSignIn(
  using: Auth,
  jar: Jar,
  authorization: string,
  account: string,
): Promise<Response> {
  return using.callback(contextFor(provider.authorize(authorization, account), jar));
}

/** A whole sign-in of `account`: the value of the session cookie it leaves. */
async function signedIn(account: string, using: Auth = auth): Promise<string> {
  const jar: Jar = new Map();
  const { authorization } = await beginSignIn(using, jar);
  const response = await finishSignIn(using, jar, authorization, account);
  expect(response.headers.get('location') ?? '').not.toContain('auth_error');
  const value = jar.get(using.cookieName);
  if (value === undefined) throw new Error('the sign-in left no session cookie');
  return value;
}

function tokenRequests(): number {
  return provider.requests.filter((each) => each.path === '/oidc/token').length;
}

// ---------------------------------------------------------------------------------------------------------
// The tests.
// ---------------------------------------------------------------------------------------------------------

describe('43. the session of app in app_session', () => {
  test(
    '43. a sign-in writes a row with no user key; the callback writes another row with one and drops the first',
    async () => {
      const jar: Jar = new Map();
      const before = await sessionIds();

      const { response, authorization } = await beginSignIn(auth, jar);
      expect(response.status).toBe(302);
      expect(authorization.startsWith(`${provider.endpoint}/oidc/auth`)).toBe(true);
      const pending = await rowsSince(before);
      expect(pending).toHaveLength(1);
      expect(pending[0]?.user_key).toBeNull();
      const pendingId = pending[0]?.id ?? '';

      const done = await finishSignIn(auth, jar, authorization, LENA.id);
      expect(done.status).toBe(302);
      expect(done.headers.get('location') ?? '').not.toContain('auth_error');
      const after = await rowsSince(before);
      expect(after).toHaveLength(1);
      expect(after[0]?.id).not.toBe(pendingId);
      expect(after[0]?.user_key).toEqual(expect.any(String));
      expect(after[0]?.user_key).not.toBe('');
      expect((await sessionIds()).has(pendingId)).toBe(false);

      const value = jar.get(auth.cookieName);
      expect(value).toBeDefined();
      expect((await readSession(auth, requestWith(value ?? '')))?.sub).toBe(LENA.id);
    },
    LONG_TIMEOUT,
  );

  test(
    "43. the session's signedInAt is the callback's moment, and is the same after a refresh grant",
    async () => {
      const jar: Jar = new Map();
      const { authorization } = await beginSignIn(auth, jar);
      const earliest = Date.now();
      await finishSignIn(auth, jar, authorization, LENA.id);
      const latest = Date.now();
      const value = jar.get(auth.cookieName) ?? '';

      const first = await readSession(auth, requestWith(value));
      expect(first?.sub).toBe(LENA.id);
      const signedInAt = first?.signedInAt ?? 0;
      expect(signedInAt).toBeGreaterThanOrEqual(earliest);
      expect(signedInAt).toBeLessThanOrEqual(latest);

      const grantsBefore = tokenRequests();

      // Past the helper's ten minutes, the next read runs a refresh grant. Only the clock is moved: the
      // stand-in in this process reads the same clock for the tokens it issues.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(latest + 11 * 60_000);
      const refreshed = await readSession(auth, requestWith(value));
      expect(tokenRequests()).toBeGreaterThan(grantsBefore);
      expect(refreshed?.sub).toBe(LENA.id);
      expect(refreshed?.signedInAt).toBe(signedInAt);
    },
    LONG_TIMEOUT,
  );

  test(
    '43. revokeUser drops every row of the account and no row of another',
    async () => {
      const first = await signedIn(LENA.id);
      const second = await signedIn(LENA.id);
      const other = await signedIn(OMAR.id);
      expect((await readSession(auth, requestWith(first)))?.sub).toBe(LENA.id);
      expect((await readSession(auth, requestWith(second)))?.sub).toBe(LENA.id);
      const before = await sessionRows();

      await auth.revokeUser(LENA.id);

      const after = await sessionRows();
      // Every row of Lena's carries one user key; that key is gone, and every other row stays.
      const lenaKeys = new Set(
        before
          .filter((row) => !after.some((kept) => kept.id === row.id))
          .map((row) => row.user_key),
      );
      expect(lenaKeys.size).toBe(1);
      expect(after.some((row) => lenaKeys.has(row.user_key))).toBe(false);
      expect(before.length - after.length).toBeGreaterThanOrEqual(2);
      expect(await readSession(auth, requestWith(first))).toBeUndefined();
      expect(await readSession(auth, requestWith(second))).toBeUndefined();
      expect((await readSession(auth, requestWith(other)))?.sub).toBe(OMAR.id);
    },
    LONG_TIMEOUT,
  );

  test(
    '43. a session made before the list was set loses its row when it is read with the list (ruling 11)',
    async () => {
      const outsider = await signedIn(OMAR.id);
      const listedOne = await signedIn(LENA.id);
      const before = await sessionRows();
      const listed = createAuth(
        settingsWith(SESSION_SECRET, { APP_SIGNIN_ALLOWED_SUBS: LENA.id }),
        pool,
      );

      expect(await readSession(listed, requestWith(outsider))).toBeUndefined();

      const after = await sessionRows();
      const dropped = before.filter((row) => !after.some((kept) => kept.id === row.id));
      expect(dropped.length).toBeGreaterThanOrEqual(1);
      // Every row dropped is the outsider's: one user key, and none of its rows is left.
      const keys = new Set(dropped.map((row) => row.user_key));
      expect(keys.size).toBe(1);
      expect(after.some((row) => keys.has(row.user_key))).toBe(false);
      expect(await readSession(auth, requestWith(outsider))).toBeUndefined();
      // The listed account's session reads as before, through the list.
      expect((await readSession(listed, requestWith(listedOne)))?.sub).toBe(LENA.id);
    },
    LONG_TIMEOUT,
  );

  test(
    '43. a row sealed under another secret is dropped when it is read',
    async () => {
      const otherAuth = createAuth(settingsWith(OTHER_SESSION_SECRET), pool);

      let before = await sessionIds();
      await signedIn(OMAR.id);
      const sealedHere = (await rowsSince(before))[0];
      expect(sealedHere).toBeDefined();

      before = await sessionIds();
      const value = await signedIn(OMAR.id, otherAuth);
      const sealedThere = (await rowsSince(before))[0];
      expect(sealedThere).toBeDefined();
      expect((await readSession(otherAuth, requestWith(value)))?.sub).toBe(OMAR.id);

      // The other secret's row takes the blob this secret sealed.
      await withClient(database.urls.admin, async (client) => {
        await client.query('update app_session set data = $2 where id = $1', [
          sealedThere?.id,
          sealedHere?.data,
        ]);
      });

      expect(await readSession(otherAuth, requestWith(value))).toBeUndefined();
      expect((await sessionIds()).has(sealedThere?.id ?? '')).toBe(false);
      expect((await sessionIds()).has(sealedHere?.id ?? '')).toBe(true);
    },
    LONG_TIMEOUT,
  );

  test(
    '43. a cookie of a session sealed under another secret reads no session, and its row is left',
    async () => {
      const otherAuth = createAuth(settingsWith(OTHER_SESSION_SECRET), pool);
      const before = await sessionIds();
      const value = await signedIn(OMAR.id);
      const sealedHere = (await rowsSince(before))[0];
      expect(sealedHere).toBeDefined();

      // The settings' secret keys the row a cookie names: under another one the cookie names no row.
      expect(await readSession(otherAuth, requestWith(value))).toBeUndefined();
      // The user key follows the secret too: a drop under another secret leaves this session's row.
      await otherAuth.revokeUser(OMAR.id);
      expect((await sessionIds()).has(sealedHere?.id ?? '')).toBe(true);
      expect((await readSession(auth, requestWith(value)))?.sub).toBe(OMAR.id);
    },
    LONG_TIMEOUT,
  );

  test(
    "43. no row holds the cookie's value or the account's id, handle or email in clear",
    async () => {
      const before = await sessionIds();
      const jar: Jar = new Map();
      const { authorization } = await beginSignIn(auth, jar);
      const pendingValue = jar.get(auth.cookieName) ?? '';
      const pending = await rowsSince(before);
      await finishSignIn(auth, jar, authorization, LENA.id);
      const value = jar.get(auth.cookieName) ?? '';
      const signed = await rowsSince(before);
      expect(pendingValue).not.toBe('');
      expect(value).not.toBe('');
      expect(pending).toHaveLength(1);
      expect(signed).toHaveLength(1);

      for (const row of [...pending, ...signed]) {
        const written = [row.id, row.data, row.user_key ?? ''].join('\n');
        for (const secret of [
          pendingValue,
          value,
          LENA.id,
          LENA.username,
          LENA.primaryEmail,
          SESSION_SECRET,
        ]) {
          expect(written.includes(secret), 'a row holds a value in clear').toBe(false);
        }
      }
    },
    LONG_TIMEOUT,
  );
});
