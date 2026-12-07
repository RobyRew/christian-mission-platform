/**
 * The loaders of a request on the seeded database (docs/slices/P0-02c.md, part 2, acceptance test 44;
 * decisions 19 and 24): a session made by `createAuth` through the helper's stand-in provider, which runs in
 * this process, then `requestLoaders` over `app`'s pool, as `app_rw`. The seeded System Admin Ana holds the
 * account `user-ana` (packages/db/src/seed/data.ts); the other account of the stand-in has no person.
 */
import { IDENTITY_PATHS } from '@platform/core/identity';
import { type CookieOptions, type RouteContext } from '@robyrew/astro-logto';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { createPool } from '../../../packages/db/src/client.ts';
import { SEED_ASSIGNMENTS, SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import type { Session } from '../src/guard.ts';
import { requestLoaders } from '../src/loaders.ts';
import { createAuth } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';

const LONG_TIMEOUT = 60_000;

/** Invented values only: the origins are of example.org, the secrets are made for this test. */
const APP_ORIGIN = 'https://app.example.org';
const APP_ID = 'loaders-test-app';
const APP_SECRET = 'loaders-test-app-secret';
const READER_ID = 'loaders-test-reader';
const READER_SECRET = 'loaders-test-reader-secret';

const ANA_ACCOUNT = 'user-ana';
/** An account of the stand-in that no person of the seed is linked to. */
const UNLINKED_ACCOUNT = 'user-nobody-linked';

const ANA = SEED_PEOPLE.find((person) => person.accountSub === ANA_ACCOUNT);
if (ANA === undefined) throw new Error('The seed has no person for the account user-ana');
const ANA_PERSON = ANA.id;

let database: MigratedDatabase;
let provider: FakeLogto;
let pool: pg.Pool;
let auth: ReturnType<typeof createAuth>;

/** How many times the second factor was asked, by account: the loaders of 44 do not reach it. */
const factorCalls: string[] = [];
const factors = {
  hasSecondFactor: (session: Session): Promise<boolean | 'unknown'> => {
    factorCalls.push(session.sub);
    return Promise.resolve(false);
  },
  forget: (): void => undefined,
};

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  provider = await startFakeLogto({
    apps: { [APP_ID]: APP_SECRET },
    m2mApps: { [READER_ID]: READER_SECRET },
    users: [
      { id: ANA_ACCOUNT, username: 'ana_example', primaryEmail: 'ana@example.org' },
      { id: UNLINKED_ACCOUNT, username: 'nobody_example', primaryEmail: null },
    ],
  });
  pool = createPool(database.urls.app, 4);
  auth = createAuth(
    loadSettings({
      APP_ORIGIN,
      WEB_ORIGIN: 'https://mission.example.org',
      ORG_NAME: 'Example Missions',
      APP_SESSION_SECRET: 'an-invented-session-secret-of-the-loaders-test',
      IDP_ENDPOINT: provider.endpoint,
      IDP_APP_ID: APP_ID,
      IDP_APP_SECRET: APP_SECRET,
      IDP_WEBHOOK_SIGNING_KEY: 'loaders-test-signing-key',
      IDP_READER_APP_ID: READER_ID,
      IDP_READER_APP_SECRET: READER_SECRET,
      DATABASE_APP_URL: database.urls.app,
    }),
    pool,
  );
}, LONG_TIMEOUT);

afterAll(async () => {
  await pool.end();
  await provider.close();
  await database.drop();
}, LONG_TIMEOUT);

/** The part of a route's context the helper reads, over a jar of cookies. */
function contextFor(address: string, jar: Map<string, string>): RouteContext {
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

/** A request of `/account` from a browser that signed in as `account`. */
async function requestAs(account: string): Promise<Request> {
  const jar = new Map<string, string>();
  const start = await auth.signIn(contextFor(`${APP_ORIGIN}${IDENTITY_PATHS.signIn}`, jar));
  const authorization = start.headers.get('location') ?? '';
  const done = await auth.callback(contextFor(provider.authorize(authorization, account), jar));
  expect(done.headers.get('location') ?? '').not.toContain('auth_error');
  const value = jar.get(auth.cookieName);
  if (value === undefined) throw new Error('the sign-in left no session cookie');
  return new Request(`${APP_ORIGIN}/account`, {
    headers: { cookie: `${auth.cookieName}=${value}` },
  });
}

function loadersFor(request: Request): ReturnType<typeof requestLoaders> {
  return requestLoaders({ request, auth, pool, factors });
}

describe('44. the loaders on the seeded database', () => {
  test(
    "44. give the seeded System Admin's person and actor for the account user-ana",
    async () => {
      const loaders = loadersFor(await requestAs(ANA_ACCOUNT));

      const session = await loaders.session();
      expect(session?.sub).toBe(ANA_ACCOUNT);
      expect(session?.handle).toBe('ana_example');
      expect(session?.verifiedEmail).toBe('ana@example.org');

      const person = await loaders.person(ANA_ACCOUNT);
      expect(person).toBe(ANA_PERSON);

      const actor = await loaders.actor(ANA_PERSON);
      const seeded = SEED_ASSIGNMENTS.filter(
        (assignment) => assignment.personId === ANA_PERSON && assignment.active,
      );
      expect(seeded.map((assignment) => assignment.role)).toEqual(['system_admin']);
      expect(actor?.person).toBe(ANA_PERSON);
      // As without a second factor: the guard sets it (decision 24).
      expect(actor?.secondFactor).toBe(false);
      expect(actor?.assignments.map((each) => [each.role, each.staff, each.scope])).toEqual([
        ['system_admin', true, { type: 'org' }],
      ]);
      expect(actor?.assignments[0]?.grants.length).toBeGreaterThan(0);
      expect(factorCalls).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '44. give a session without a person for an account no person is linked to',
    async () => {
      const loaders = loadersFor(await requestAs(UNLINKED_ACCOUNT));

      const session = await loaders.session();
      expect(session?.sub).toBe(UNLINKED_ACCOUNT);
      expect(session?.handle).toBe('nobody_example');
      expect(session?.verifiedEmail).toBeUndefined();
      expect(await loaders.person(UNLINKED_ACCOUNT)).toBeUndefined();
      expect(factorCalls).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '44. keep the session read once for the request: a revocation counts at the next request',
    async () => {
      const request = await requestAs(ANA_ACCOUNT);
      const loaders = loadersFor(request);
      const first = await loaders.session();
      expect(first?.sub).toBe(ANA_ACCOUNT);

      await auth.revokeUser(ANA_ACCOUNT);

      expect(await loaders.session()).toEqual(first);
      expect(await loadersFor(request).session()).toBeUndefined();
    },
    LONG_TIMEOUT,
  );

  test(
    '44. give no session to a request without a cookie',
    async () => {
      const loaders = loadersFor(new Request(`${APP_ORIGIN}/account`));
      expect(await loaders.session()).toBeUndefined();
    },
    LONG_TIMEOUT,
  );
});
