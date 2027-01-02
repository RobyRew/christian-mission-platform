/**
 * The session of `app` on a migrated database (docs/slices/P0-02c.md, part 2, acceptance test 43; decisions
 * 18 and 19): `createAuth` with the helper's PostgreSQL store on the table `app_session`, signed in through
 * the helper's stand-in provider, which runs in this process. The browser's part is played by a cookie jar:
 * the helper's handlers are called with a context that reads and writes it.
 *
 * The rows are read as the cluster's superuser, so that what the table holds is seen as a backup would see
 * it.
 */
import { createHash } from 'node:crypto';

import { IDENTITY_PATHS } from '@platform/core/identity';
import { createLogger } from '@platform/core/log';
import { type CookieOptions, LOGTO_ACR, type RouteContext } from '@robyrew/astro-logto';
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
import { signedOutMark } from '../src/signed-out.ts';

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

/** Three accounts of the stand-in, invented. */
const LENA = { id: 'user-lena', username: 'lena_example', primaryEmail: 'lena@example.org' };
const OMAR = { id: 'user-omar', username: 'omar_example', primaryEmail: 'omar@example.org' };
const NIA = { id: 'user-nia', username: 'nia_example', primaryEmail: 'nia@example.org' };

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
    users: [LENA, OMAR, NIA],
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

// ---------------------------------------------------------------------------------------------------------
// "Sign out of all" (docs/hardening.md, "Hardening review H7").
// ---------------------------------------------------------------------------------------------------------

describe('an account signed out on every device', () => {
  const MINUTE = 60_000;

  /** Runs `work` with the clock of this process, which the stand-in reads too, `ago` milliseconds back. */
  async function atClock<T>(ago: number, work: () => Promise<T>): Promise<T> {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() - ago);
    try {
      return await work();
    } finally {
      vi.useRealTimers();
    }
  }

  /** A browser of `account` that signed in 20 minutes ago, and whose session at the sign-in service is as old. */
  async function deviceOf(account: string): Promise<Jar> {
    provider.endSession(account);
    return atClock(20 * MINUTE, async () => new Map([[auth.cookieName, await signedIn(account)]]));
  }

  /** The press of the button, in the browser of `jar`. */
  function pressed(jar: Jar, account: string, using: Auth = auth): Promise<Response> {
    const context = contextFor(`${APP_ORIGIN}/account/sessions`, jar);
    const headers = new Headers(context.request.headers);
    headers.set('origin', APP_ORIGIN);
    return using.signOutEverywhere(
      { ...context, request: new Request(context.url, { method: 'POST', headers }) },
      account,
    );
  }

  function readFrom(jar: Jar, using: Auth = auth): ReturnType<typeof readSession> {
    return readSession(using, requestWith(jar.get(auth.cookieName) ?? ''));
  }

  // The devices of the next test signed in 20 minutes ago, before the moment of this one.
  afterEach(async () => {
    await withClient(database.urls.admin, (client) =>
      client.query('delete from signed_out_everywhere'),
    );
  });

  test(
    "the sign-in service's live session opens the account on no device: the callback asks for a new authentication, which stands",
    async () => {
      const stolen = await deviceOf(OMAR.id);
      const own: Jar = new Map([[auth.cookieName, await signedIn(OMAR.id)]]);
      expect((await readFrom(stolen))?.sub).toBe(OMAR.id);

      const left = await pressed(own, OMAR.id);
      // This browser leaves through the sign-in service's end of session, as a sign-out does.
      expect(left.status).toBe(303);
      expect(left.headers.get('location') ?? '').toContain(`${provider.endpoint}/oidc/session/end`);
      expect(own.has(auth.cookieName)).toBe(false);
      expect(await readFrom(stolen)).toBeUndefined();

      // The stolen device's session at the service was never ended: it answers the sign-in at once.
      const start = await auth.signIn(
        contextFor(`${APP_ORIGIN}${IDENTITY_PATHS.signIn}?returnTo=/admin/applications`, stolen),
      );
      const silent = new URL(start.headers.get('location') ?? '');
      expect(silent.searchParams.has('max_age')).toBe(false);
      const before = await sessionIds();
      const asked = await finishSignIn(auth, stolen, silent.href, OMAR.id);

      const again = new URL(asked.headers.get('location') ?? '');
      expect(again.origin).toBe(provider.endpoint);
      expect(again.pathname).toBe('/oidc/auth');
      expect((again.searchParams.get('prompt') ?? '').split(' ')).toContain('login');
      expect(again.searchParams.get('max_age')).toBe('0');
      // What is there is the sign-in that waits, of nobody yet.
      expect((await rowsSince(before)).map((row) => row.user_key)).toEqual([null]);
      expect(await readFrom(stolen)).toBeUndefined();

      // Whoever knows the password is in at once, where they were going, and stays in.
      const done = await finishSignIn(auth, stolen, again.href, OMAR.id);
      expect(done.headers.get('location')).toBe('/admin/applications');
      expect((await readFrom(stolen))?.sub).toBe(OMAR.id);
      expect((await readFrom(stolen))?.sub).toBe(OMAR.id);
    },
    LONG_TIMEOUT,
  );

  test(
    'the second step asked for at once after it stands too, and another account is not touched',
    async () => {
      const other = await deviceOf(LENA.id);
      provider.updateUser(OMAR.id, { secondFactor: true });
      try {
        const own = await deviceOf(OMAR.id);
        await pressed(own, OMAR.id);

        const start = await auth.signIn(
          contextFor(`${APP_ORIGIN}/auth/step-up?returnTo=/admin/roles`, own),
          { fresh: true, acrValues: [LOGTO_ACR.mfa] },
        );
        const done = await finishSignIn(auth, own, start.headers.get('location') ?? '', OMAR.id);
        expect(done.headers.get('location')).toBe('/admin/roles');
        const session = await readFrom(own);
        expect(session?.sub).toBe(OMAR.id);
        expect(session?.acr).toBe(LOGTO_ACR.mfa);
      } finally {
        provider.updateUser(OMAR.id, { secondFactor: false });
      }
      expect((await readFrom(other))?.sub).toBe(LENA.id);
    },
    LONG_TIMEOUT,
  );

  test(
    "an account the office suspended comes back with a new authentication alone, once the suspension is lifted: the sign-in service's live session opens it no more",
    async () => {
      const stolen = await deviceOf(OMAR.id);
      expect((await readFrom(stolen))?.sub).toBe(OMAR.id);
      await auth.endSessions(OMAR.id);
      expect(await readFrom(stolen)).toBeUndefined();

      // Whether the suspension stands is asked of the person, later: what is asked here is of the account alone.
      const { authorization } = await beginSignIn(auth, stolen);
      const asked = await finishSignIn(auth, stolen, authorization, OMAR.id);
      const again = new URL(asked.headers.get('location') ?? '');
      expect(again.origin).toBe(provider.endpoint);
      expect((again.searchParams.get('prompt') ?? '').split(' ')).toContain('login');
      expect(await readFrom(stolen)).toBeUndefined();

      await finishSignIn(auth, stolen, again.href, OMAR.id);
      expect((await readFrom(stolen))?.sub).toBe(OMAR.id);
    },
    LONG_TIMEOUT,
  );

  test(
    'a session being renewed at that moment is not written back',
    async () => {
      const before = await sessionIds();
      const device = await deviceOf(LENA.id);
      const key = (await rowsSince(before))[0]?.user_key;
      expect(key).toEqual(expect.any(String));
      const own: Jar = new Map([[auth.cookieName, await signedIn(LENA.id)]]);
      // The renewal is held before its write, after the service's answer, while the button is pressed elsewhere.
      let writes = 0;
      const answered = Promise.withResolvers<undefined>();
      const released = Promise.withResolvers<undefined>();
      const renewing = createAuth(settingsWith(SESSION_SECRET), {
        query: async (text, values) => {
          if (text.startsWith('INSERT')) {
            writes += 1;
            answered.resolve(undefined);
            await released.promise;
          }
          return pool.query(text, values);
        },
      });

      const grants = tokenRequests();
      const reading = readFrom(device, renewing);
      await answered.promise;
      expect(tokenRequests()).toBeGreaterThan(grants);
      await pressed(own, LENA.id);
      released.resolve(undefined);
      expect(await reading).toBeUndefined();
      expect(writes).toBe(1);
      expect((await sessionRows()).filter((row) => row.user_key === key)).toEqual([]);
      expect(await readFrom(device)).toBeUndefined();
    },
    LONG_TIMEOUT,
  );

  test(
    'a session written by a callback at that moment is refused when it is read, its row alone removed',
    async () => {
      const before = await sessionIds();
      const device = await deviceOf(LENA.id);
      const [old] = await rowsSince(before);
      expect(old).toBeDefined();
      await pressed(await deviceOf(LENA.id), LENA.id);
      const back: Jar = new Map();
      const { authorization } = await beginSignIn(auth, back);
      provider.endSession(LENA.id);
      await finishSignIn(auth, back, authorization, LENA.id);

      // As a callback would leave it whose claims were read before the press and whose row was written after it.
      await withClient(database.urls.admin, (client) =>
        client.query(
          `insert into app_session (id, data, created_at, expires_at, user_key)
           values ($1, $2, $3, $4, $5)`,
          [old?.id, old?.data, old?.created_at, old?.expires_at, old?.user_key],
        ),
      );
      expect((await sessionIds()).has(old?.id ?? '')).toBe(true);
      expect(await readFrom(device)).toBeUndefined();
      expect((await sessionIds()).has(old?.id ?? '')).toBe(false);
      expect((await readFrom(back))?.sub).toBe(LENA.id);
    },
    LONG_TIMEOUT,
  );

  test(
    'the moment is kept under a mark that names no account, and goes with the erasure of its person',
    async () => {
      const kept = async (): Promise<string[]> =>
        withClient(database.urls.admin, async (client) =>
          (
            await client.query<{ account: Buffer }>('select account from signed_out_everywhere')
          ).rows.map((row) => row.account.toString('hex')),
        );
      const before = await kept();
      const device = await deviceOf(NIA.id);
      await pressed(device, NIA.id);
      const [mark, ...more] = (await kept()).filter((each) => !before.includes(each));
      expect(more).toEqual([]);
      expect(mark).toMatch(/^[0-9a-f]{64}$/);
      // No plain digest of the account's id: the key is the deployment's.
      expect(mark).not.toBe(createHash('sha256').update(NIA.id).digest('hex'));
      expect(mark).toBe(Buffer.from(signedOutMark(SESSION_SECRET, NIA.id)).toString('hex'));
      expect(mark).not.toBe(
        Buffer.from(signedOutMark(OTHER_SESSION_SECRET, NIA.id)).toString('hex'),
      );

      provider.endSession(NIA.id);
      const again = await signedIn(NIA.id);
      await auth.forgetAccount(NIA.id);
      expect(await readSession(auth, requestWith(again))).toBeUndefined();
      expect(await kept()).toEqual(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'a moment that cannot be read refuses the session, and its line names nothing of the failure',
    async () => {
      const device = await deviceOf(LENA.id);
      const lines: string[] = [];
      const failing = createAuth(
        settingsWith(SESSION_SECRET),
        {
          query: (text, values) =>
            text.includes('signed_out_since')
              ? Promise.reject(new Error('no connection to db.example.org'))
              : pool.query(text, values),
        },
        createLogger({ service: 'app', write: (line) => lines.push(line) }),
      );
      expect(await readFrom(device, failing)).toBeUndefined();
      expect(lines.join('')).not.toContain('db.example.org');
      // The row stays: the next read, with a database that answers, finds the session.
      expect((await readFrom(device))?.sub).toBe(LENA.id);
    },
    LONG_TIMEOUT,
  );
});
