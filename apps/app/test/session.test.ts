/**
 * The session of `app` (docs/slices/P0-02c.md, decisions 18, 19, 20, 28 and 32; acceptance 29 to 31): the
 * helper's sign-in and callback against its stand-in provider in this process, with `app_session` held in
 * memory behind a pool that answers the helper's store as PostgreSQL would. Every value is invented.
 */
import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { APIContext, APIRoute } from 'astro';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import {
  type CookieOptions,
  createLogtoAuth,
  memorySessionStore,
  type RouteContext,
} from '@robyrew/astro-logto';
import { fallbackHandle } from '@robyrew/astro-logto/handle';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';

import { IDENTITY_PATHS } from '@platform/core/identity';

import { GET as callbackRoute } from '../src/pages/auth/callback.ts';
import { GET as signInRoute } from '../src/pages/auth/sign-in.ts';
import { POST as signOutRoute } from '../src/pages/auth/sign-out.ts';
import { createAuth, notAdmittedPage, readSession } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';

type Auth = ReturnType<typeof createAuth>;
type Pool = Parameters<typeof createAuth>[1];

const APP_ID = 'app-id-example';
const APP_SECRET = 'app-secret-example';
const SESSION_SECRET = 'an-invented-session-secret-of-48-characters-0000';
const DB_HOST = 'db-host.example.org';
const DB_USER = 'app_rw_invented_user';

/**
 * The settings of decision 25, invented, with the provider at `endpoint`, and the organisation's name
 * (docs/slices/P1-12.md, ruling 30).
 */
function environment(
  appOrigin: string,
  endpoint: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    APP_ORIGIN: appOrigin,
    APP_SESSION_SECRET: SESSION_SECRET,
    IDP_ENDPOINT: endpoint,
    IDP_APP_ID: APP_ID,
    IDP_APP_SECRET: APP_SECRET,
    IDP_WEBHOOK_SIGNING_KEY: 'webhook-signing-key-example',
    IDP_READER_APP_ID: 'reader-id-example',
    IDP_READER_APP_SECRET: 'reader-secret-example',
    WEB_ORIGIN: 'https://www.example.org',
    DATABASE_APP_URL: `postgres://${DB_USER}:pw@127.0.0.1:5440/none`,
    ORG_NAME: 'Example Missions',
    ...extra,
  };
}

// --- `app_session` in memory ------------------------------------------------------------------------

interface Row {
  data: string;
  created_at: number;
  expires_at: number;
  user_key: string | null;
}

/**
 * A pool that answers the helper's store (`postgresSessionStore`) from a map: the five statements it
 * issues, recognised by their verb and the column they filter on.
 */
function memoryPool() {
  const rows = new Map<string, Row>();
  const pool = {
    query(text: string, values: readonly unknown[] = []): Promise<{ rows: unknown[] }> {
      const sql = text.trim().toUpperCase();
      const [first, second, third, fourth, fifth] = values;
      if (sql.startsWith('SELECT')) {
        const row = rows.get(String(first));
        return Promise.resolve({
          rows: row === undefined ? [] : [{ data: row.data, expires_at: String(row.expires_at) }],
        });
      }
      if (sql.startsWith('INSERT')) {
        const id = String(first);
        const before = rows.get(id);
        rows.set(id, {
          data: String(second),
          created_at: before?.created_at ?? Number(third),
          expires_at: Number(fourth),
          user_key: typeof fifth === 'string' ? fifth : null,
        });
        return Promise.resolve({ rows: [] });
      }
      if (sql.startsWith('DELETE')) {
        if (sql.includes('WHERE USER_KEY')) {
          for (const [id, row] of rows) if (row.user_key === first) rows.delete(id);
        } else if (sql.includes('WHERE EXPIRES_AT')) {
          for (const [id, row] of rows) if (row.expires_at < Number(first)) rows.delete(id);
        } else {
          rows.delete(String(first));
        }
        return Promise.resolve({ rows: [] });
      }
      return Promise.reject(new Error('The memory pool was asked a statement it does not know.'));
    },
  };
  return { rows, pool: pool as unknown as Pool };
}

/** A pool whose every query fails as a driver fails, with a host and a user in its message. */
function failingPool(): Pool {
  const pool = {
    query(): Promise<never> {
      return Promise.reject(
        Object.assign(
          new Error(
            `connection to server at "${DB_HOST}" (192.0.2.10), port 5432 failed: FATAL: password authentication failed for user "${DB_USER}"`,
          ),
          { code: '28P01' },
        ),
      );
    },
  };
  return pool;
}

// --- a route context and its cookies ----------------------------------------------------------------

interface CookieWrite {
  name: string;
  value: string;
  options: CookieOptions;
}

/** The browser's cookies across requests, and every cookie a response set. */
function cookieJar() {
  const values = new Map<string, string>();
  const writes: CookieWrite[] = [];
  return {
    values,
    writes,
    header(): string {
      return [...values].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('; ');
    },
    context(url: string, init: RequestInit = {}): RouteContext {
      const headers = new Headers(init.headers);
      const cookie = this.header();
      if (cookie !== '') headers.set('cookie', cookie);
      return {
        url: new URL(url),
        request: new Request(url, { ...init, headers }),
        cookies: {
          get: (name) => {
            const value = values.get(name);
            return value === undefined ? undefined : { value };
          },
          set: (name, value, options) => {
            writes.push({ name, value, options });
            if (value === '' || options.maxAge <= 0) values.delete(name);
            else values.set(name, value);
          },
        },
        redirect: (path, status = 302) =>
          new Response(null, { status, headers: { location: path } }),
      };
    },
  };
}

type Jar = ReturnType<typeof cookieJar>;

/** Runs one of the helper's handlers on a route context. */
function call(
  handler: Auth['signIn'] | Auth['callback'],
  context: RouteContext,
): Promise<Response> {
  return handler(context);
}

/** Signs in through the stand-in as `sub`: the sign-in, the provider's approval, the callback. */
async function signIn(
  auth: Auth,
  jar: Jar,
  appOrigin: string,
  logto: FakeLogto,
  sub: string,
  returnTo = '/account',
): Promise<{ started: Response; finished: Response; before: number; after: number }> {
  const started = await call(
    auth.signIn,
    jar.context(`${appOrigin}${IDENTITY_PATHS.signIn}?returnTo=${encodeURIComponent(returnTo)}`),
  );
  const location = started.headers.get('location') ?? '';
  const back = logto.authorize(location, sub);
  const callbackUrl = new URL(back);
  const before = Date.now();
  const finished = await call(
    auth.callback,
    jar.context(`${appOrigin}${callbackUrl.pathname}${callbackUrl.search}`),
  );
  const after = Date.now();
  return { started, finished, before, after };
}

function requestWith(jar: Jar, appOrigin: string): Request {
  return new Request(`${appOrigin}/account`, { headers: { cookie: jar.header() } });
}

// --- output of the process --------------------------------------------------------------------------

/** Every line written to the standard streams or the console while it runs. */
function captureOutput(): string[] {
  const lines: string[] = [];
  const record = (...parts: unknown[]): void => {
    lines.push(
      parts
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part instanceof Uint8Array) return Buffer.from(part).toString('utf8');
          if (part instanceof Error) return `${part.message} ${String(part.cause)}`;
          try {
            return JSON.stringify(part);
          } catch {
            return String(part);
          }
        })
        .join(' '),
    );
  };
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    record(chunk);
    return true;
  });
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
    record(chunk);
    return true;
  });
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation(record);
  }
  return lines;
}

// --- a provider whose ID token says the email is not verified -----------------------------------------

/**
 * The stand-in gives `email_verified` true for every account with an email. This proxy stands in front of
 * it and signs the ID token again with a key of its own, with `email_verified` false for the accounts
 * named, so that a session of an unverified email can be read.
 */
async function unverifyingProxy(logto: FakeLogto, unverified: ReadonlySet<string>) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'proxy-1', alg: 'ES256', use: 'sig' };
  let origin = '';
  const server: Server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const body = Buffer.concat(chunks).toString('utf8');
      const path = request.url ?? '/';
      if (path === '/oidc/jwks') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ keys: [jwk] }));
        return;
      }
      const headers = new Headers();
      for (const name of ['authorization', 'content-type']) {
        const value = request.headers[name];
        if (typeof value === 'string') headers.set(name, value);
      }
      const upstream = await fetch(`${logto.endpoint}${path}`, {
        method: request.method ?? 'GET',
        headers,
        redirect: 'manual',
        ...(request.method === 'GET' || request.method === 'HEAD' ? {} : { body }),
      });
      let text = (await upstream.text()).split(logto.endpoint).join(origin);
      if (path === '/oidc/token' && upstream.ok) {
        const tokens = JSON.parse(text) as { id_token?: string };
        if (tokens.id_token !== undefined) {
          tokens.id_token = resign(tokens.id_token, privateKey, origin, unverified);
          text = JSON.stringify(tokens);
        }
      }
      const location = upstream.headers.get('location');
      response.writeHead(upstream.status, {
        'content-type': upstream.headers.get('content-type') ?? 'application/json',
        ...(location === null ? {} : { location }),
      });
      response.end(text);
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return {
    origin,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

function resign(
  token: string,
  key: KeyObject,
  origin: string,
  unverified: ReadonlySet<string>,
): string {
  const [, payload] = token.split('.');
  const claims = JSON.parse(Buffer.from(payload ?? '', 'base64url').toString('utf8')) as Record<
    string,
    unknown
  >;
  claims['iss'] = `${origin}/oidc`;
  if (typeof claims['sub'] === 'string' && unverified.has(claims['sub'])) {
    claims['email_verified'] = false;
  }
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg: 'ES256', kid: 'proxy-1', typ: 'JWT' })}.${encode(claims)}`;
  const signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${signature.toString('base64url')}`;
}

// --- the tests --------------------------------------------------------------------------------------

let logto: FakeLogto;

beforeAll(async () => {
  logto = await startFakeLogto({
    apps: { [APP_ID]: APP_SECRET },
    users: [
      {
        id: 'acct-ana-0001',
        username: 'ana_example',
        name: 'Ana Invented Name',
        primaryEmail: 'ana@example.org',
        roles: ['invented-role'],
      },
      { id: 'acct-bad-0002', username: 'Not-A-Handle', primaryEmail: 'bad@example.org' },
      { id: 'acct-nameless-03', username: null, primaryEmail: null },
      { id: 'acct-unverified-4', username: 'unverified_one', primaryEmail: 'un@example.org' },
      { id: 'acct-outsider-05', username: 'outsider_one', primaryEmail: 'out@example.org' },
    ],
  });
});

afterAll(async () => {
  await logto.close();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const HTTPS_ORIGIN = 'https://app.example.org';
const HTTP_ORIGIN = 'http://127.0.0.1:4400';

function authFor(appOrigin: string, pool: Pool, extra: Record<string, string> = {}): Auth {
  return createAuth(loadSettings(environment(appOrigin, logto.endpoint, extra)), pool);
}

describe('the session cookie (acceptance 29)', () => {
  test('29: with an https origin, a sign-in sets __Host-sid, Secure, HttpOnly, SameSite=Lax, Path=/, no Domain', async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTPS_ORIGIN, pool);
    const jar = cookieJar();

    const response = await call(
      auth.signIn,
      jar.context(`${HTTPS_ORIGIN}${IDENTITY_PATHS.signIn}`),
    );

    expect(response.status).toBeGreaterThanOrEqual(300);
    expect(response.status).toBeLessThan(400);
    const session = jar.writes.find((write) => write.name === '__Host-sid');
    expect(session).toBeDefined();
    expect(session?.value).not.toBe('');
    expect(session?.options).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    });
    expect(session?.options).not.toHaveProperty('domain');
    expect(jar.writes.some((write) => write.name === 'sid')).toBe(false);
    for (const write of jar.writes) expect(write.options.secure).toBe(true);
  });

  test('29: with an http origin, a sign-in sets sid without Secure', async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool);
    const jar = cookieJar();

    await call(auth.signIn, jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.signIn}`));

    const session = jar.writes.find((write) => write.name === 'sid');
    expect(session).toBeDefined();
    expect(session?.options).toMatchObject({
      secure: false,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    });
    expect(jar.writes.some((write) => write.name.startsWith('__Host-'))).toBe(false);
  });

  test('29: the callback gives the session a new cookie value with the same attributes', async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTPS_ORIGIN, pool);
    const jar = cookieJar();

    const { finished } = await signIn(auth, jar, HTTPS_ORIGIN, logto, 'acct-ana-0001');

    expect(finished.headers.get('location')).toBe('/account');
    const writes = jar.writes.filter((write) => write.name === '__Host-sid');
    expect(writes.length).toBeGreaterThanOrEqual(2);
    const [first] = writes;
    const last = writes.at(-1);
    expect(last?.value).not.toBe(first?.value);
    expect(last?.options).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
    });
  });

  test('29: the callback the provider sends the browser back to is the identity path of the callback route', async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTPS_ORIGIN, pool);
    const jar = cookieJar();

    const started = await call(auth.signIn, jar.context(`${HTTPS_ORIGIN}${IDENTITY_PATHS.signIn}`));
    const authorization = new URL(started.headers.get('location') ?? '');
    const back = new URL(logto.authorize(authorization.href, 'acct-ana-0001'));

    expect(authorization.searchParams.get('redirect_uri')).toBe(
      `${HTTPS_ORIGIN}${IDENTITY_PATHS.callback}`,
    );
    expect(back.origin).toBe(HTTPS_ORIGIN);
    expect(back.pathname).toBe(IDENTITY_PATHS.callback);
  });
});

describe('what a session holds (acceptance 30)', () => {
  test('30: a user name that passes the rule is the handle; the verified email is kept; nothing of the claims', async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool);
    const jar = cookieJar();

    const { before, after } = await signIn(auth, jar, HTTP_ORIGIN, logto, 'acct-ana-0001');
    const session = await readSession(auth, requestWith(jar, HTTP_ORIGIN));

    expect(session).toBeDefined();
    if (session === undefined) return;
    expect(session.sub).toBe('acct-ana-0001');
    expect(session.handle).toBe('ana_example');
    expect(session.verifiedEmail).toBe('ana@example.org');
    expect(session.signedInAt).toBeGreaterThanOrEqual(before);
    expect(session.signedInAt).toBeLessThanOrEqual(after);
    // docs/slices/P1-02.md, part 2, ruling 14: the time, the class and the methods of the authentication.
    const allowed = new Set([
      'sub',
      'signedInAt',
      'handle',
      'verifiedEmail',
      'authenticatedAt',
      'acr',
      'amr',
    ]);
    expect(Object.keys(session).filter((key) => !allowed.has(key))).toEqual([]);
    const text = JSON.stringify(session);
    expect(text).not.toContain('Ana Invented Name');
    expect(text).not.toContain('invented-role');
    expect(text).not.toContain(logto.endpoint);
  });

  test('30: a user name that breaks the rule gives the fallback', async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool);
    const jar = cookieJar();

    await signIn(auth, jar, HTTP_ORIGIN, logto, 'acct-bad-0002');
    const session = await readSession(auth, requestWith(jar, HTTP_ORIGIN));

    expect(session?.sub).toBe('acct-bad-0002');
    expect(session?.handle).toBe(fallbackHandle('acct-bad-0002'));
    expect(session?.handle).not.toBe('Not-A-Handle');
    expect(session?.handle).not.toBe('not-a-handle');
  });

  test('30: no user name gives the fallback; no email gives verifiedEmail undefined, and a session', async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool);
    const jar = cookieJar();

    await signIn(auth, jar, HTTP_ORIGIN, logto, 'acct-nameless-03');
    const session = await readSession(auth, requestWith(jar, HTTP_ORIGIN));

    expect(session).toBeDefined();
    expect(session?.sub).toBe('acct-nameless-03');
    expect(session?.handle).toBe(fallbackHandle('acct-nameless-03'));
    expect(session?.verifiedEmail).toBeUndefined();
  });

  test('30: an email whose claim is not verified gives verifiedEmail undefined', async () => {
    const proxy = await unverifyingProxy(logto, new Set(['acct-unverified-4']));
    try {
      const { pool } = memoryPool();
      const auth = createAuth(loadSettings(environment(HTTP_ORIGIN, proxy.origin)), pool);
      const jar = cookieJar();

      await signIn(auth, jar, HTTP_ORIGIN, logto, 'acct-unverified-4');
      const session = await readSession(auth, requestWith(jar, HTTP_ORIGIN));

      expect(session).toBeDefined();
      expect(session?.sub).toBe('acct-unverified-4');
      expect(session?.handle).toBe('unverified_one');
      expect(session?.verifiedEmail).toBeUndefined();
      expect(JSON.stringify(session)).not.toContain('un@example.org');

      // The same proxy passes a verified email through: the proxy is not what removed it above.
      const other = cookieJar();
      await signIn(auth, other, HTTP_ORIGIN, logto, 'acct-ana-0001');
      const verified = await readSession(auth, requestWith(other, HTTP_ORIGIN));
      expect(verified?.verifiedEmail).toBe('ana@example.org');
    } finally {
      await proxy.close();
    }
  });

  test('30: a request without the cookie reads no session', async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool);

    await expect(readSession(auth, new Request(`${HTTP_ORIGIN}/account`))).resolves.toBeUndefined();
  });
});

describe('the logger app gives the helper (acceptance 31)', () => {
  test('31: a failed callback against a store that throws a driver-like error logs neither host nor user', async () => {
    const lines = captureOutput();
    const auth = authFor(HTTP_ORIGIN, failingPool());
    const jar = cookieJar();

    // The sign-in: the store's prune and its write fail.
    await call(auth.signIn, jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.signIn}`)).catch(
      () => undefined,
    );
    // The callback, with a session cookie the store cannot read.
    jar.values.set('sid', 'planted-cookie-value');
    const outcome = await call(
      auth.callback,
      jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.callback}?code=invented&state=invented`),
    ).catch(() => undefined);
    // A request with that cookie: the helper logs that it could not read the session.
    const session = await readSession(auth, requestWith(jar, HTTP_ORIGIN));

    expect(session).toBeUndefined();
    if (outcome !== undefined) expect(outcome.status).not.toBe(200);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain(DB_HOST);
      expect(line).not.toContain(DB_USER);
      expect(line).not.toContain('192.0.2.10');
      expect(line).not.toContain('password authentication');
    }
  });

  test('31: a callback the provider refuses logs no detail of the refusal', async () => {
    const lines = captureOutput();
    const { pool, rows } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool);
    const jar = cookieJar();

    await call(auth.signIn, jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.signIn}`));
    const outcome = await call(
      auth.callback,
      jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.callback}?code=not-issued&state=not-issued`),
    );

    expect(outcome.status).toBe(302);
    expect(outcome.headers.get('location')).toBe('/auth/failed?auth_error=1');
    expect(rows.size).toBe(0);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain('not-issued');
      expect(line).not.toContain(logto.endpoint);
    }
  });

  test('31: the detail the helper hands its logger for a refused callback is not written (ruling 13)', async () => {
    // What the helper hands a logger of its own for the same callback: the detail is there to drop.
    const handed: string[] = [];
    const record = (...parts: unknown[]): void => {
      handed.push(parts.map(String).join(' '));
    };
    const bare = createLogtoAuth({
      endpoint: logto.endpoint,
      appId: APP_ID,
      appSecret: APP_SECRET,
      publicOrigin: HTTP_ORIGIN,
      cookieName: 'sid',
      sessionSecret: SESSION_SECRET,
      store: memorySessionStore(),
      resolveUser: (claims) => claims.sub,
      paths: { callback: IDENTITY_PATHS.callback },
      logger: { error: record, warn: record },
    });
    const bareJar = cookieJar();
    await bare.signIn(bareJar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.signIn}`));
    await bare.callback(
      bareJar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.callback}?code=not-issued&state=not-issued`),
    );
    expect(handed.join('\n')).toContain('State mismatched in the callback URI');

    const lines = captureOutput();
    const { pool } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool);
    const jar = cookieJar();
    await call(auth.signIn, jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.signIn}`));
    const outcome = await call(
      auth.callback,
      jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.callback}?code=not-issued&state=not-issued`),
    );

    expect(outcome.headers.get('location')).toBe('/auth/failed?auth_error=1');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain('State mismatched');
      expect(line).not.toContain('callback URI');
    }
  });
});

describe('a store that fails behind the identity routes (the lead ruling 8)', () => {
  /** A route's context as the framework hands it, with the services of the process over `auth`. */
  function routeContext(context: RouteContext, auth: Auth): APIContext {
    return { ...context, locals: { services: () => ({ auth }) } } as unknown as APIContext;
  }

  const routes: readonly {
    name: string;
    route: APIRoute;
    contextOf: (jar: Jar) => RouteContext;
  }[] = [
    {
      name: 'sign-in',
      route: signInRoute,
      contextOf: (jar) => jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.signIn}`),
    },
    {
      name: 'callback',
      route: callbackRoute,
      contextOf: (jar) => {
        jar.values.set('sid', 'planted-cookie-value');
        return jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.callback}?code=invented&state=invented`);
      },
    },
    {
      name: 'sign-out',
      route: signOutRoute,
      contextOf: (jar) => {
        jar.values.set('sid', 'planted-cookie-value');
        return jar.context(`${HTTP_ORIGIN}${IDENTITY_PATHS.signOut}`, {
          method: 'POST',
          headers: { origin: HTTP_ORIGIN },
        });
      },
    },
  ];

  for (const { name, route, contextOf } of routes) {
    test(`8: the ${name} answers 503 of its own, logs the failure by name and code, and no host or user`, async () => {
      const lines = captureOutput();
      const auth = authFor(HTTP_ORIGIN, failingPool());
      const jar = cookieJar();

      const response = await Promise.resolve(route(routeContext(contextOf(jar), auth)));

      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('no-store');
      const body = await response.text();
      expect(JSON.parse(body)).toEqual({ error: 'session-unavailable' });
      const failure = lines
        .filter((line) => line.includes('"code":"28P01"'))
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(failure).toHaveLength(1);
      expect(failure[0]).toMatchObject({ level: 'error', error: 'Error', code: '28P01' });
      for (const text of [body, ...lines]) {
        expect(text).not.toContain(DB_HOST);
        expect(text).not.toContain(DB_USER);
        expect(text).not.toContain('192.0.2.10');
        expect(text).not.toContain('password authentication');
        expect(text).not.toContain('planted-cookie-value');
      }
    });
  }
});

describe('the accounts a deployment admits (decision 32, at the callback)', () => {
  const ALLOWED = { APP_SIGNIN_ALLOWED_SUBS: 'acct-ana-0001,acct-nameless-03' };

  test('32: a listed account signs in and holds a session', async () => {
    const { pool, rows } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool, ALLOWED);
    const jar = cookieJar();

    const { finished } = await signIn(auth, jar, HTTP_ORIGIN, logto, 'acct-ana-0001');
    const session = await readSession(auth, requestWith(jar, HTTP_ORIGIN));

    expect(finished.status).toBe(302);
    expect(finished.headers.get('location')).toBe('/account');
    expect(session?.sub).toBe('acct-ana-0001');
    expect(rows.size).toBe(1);
  });

  test('32: an account not listed is answered 403 at the callback, keeps no row and reads no session', async () => {
    const lines = captureOutput();
    const { pool, rows } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool, ALLOWED);
    const jar = cookieJar();

    const { finished } = await signIn(auth, jar, HTTP_ORIGIN, logto, 'acct-outsider-05');
    const session = await readSession(auth, requestWith(jar, HTTP_ORIGIN));

    expect(finished.status).toBe(403);
    // The refusal's page is kept by no cache: a later sign-in of a listed account reads its own answer.
    expect(finished.headers.get('cache-control')).toBe('no-store');
    expect(rows.size).toBe(0);
    expect(session).toBeUndefined();
    const body = await finished.text();
    for (const text of [body, ...lines]) {
      expect(text).not.toContain('acct-outsider-05');
      expect(text).not.toContain('outsider_one');
      expect(text).not.toContain('out@example.org');
      expect(text).not.toContain('acct-ana-0001');
      expect(text).not.toContain('acct-nameless-03');
    }
  });

  test('32: a session made before the list was set is dropped when it is read with the list (ruling 11)', async () => {
    const lines = captureOutput();
    const { pool, rows } = memoryPool();
    const unlisted = authFor(HTTP_ORIGIN, pool);
    const outsider = cookieJar();
    const ana = cookieJar();
    await signIn(unlisted, outsider, HTTP_ORIGIN, logto, 'acct-outsider-05');
    await signIn(unlisted, ana, HTTP_ORIGIN, logto, 'acct-ana-0001');
    expect(rows.size).toBe(2);

    const listed = authFor(HTTP_ORIGIN, pool, ALLOWED);
    const session = await readSession(listed, requestWith(outsider, HTTP_ORIGIN));

    expect(session).toBeUndefined();
    expect(rows.size).toBe(1);
    // The row left is the listed account's: its session reads as before.
    const kept = await readSession(listed, requestWith(ana, HTTP_ORIGIN));
    expect(kept?.sub).toBe('acct-ana-0001');
    expect(rows.size).toBe(1);
    // Read again without the list, the dropped session is gone for good.
    await expect(
      readSession(unlisted, requestWith(outsider, HTTP_ORIGIN)),
    ).resolves.toBeUndefined();
    // The drop is logged with a count; no line names the account, its handle or its email (decision 32).
    const dropped = lines.filter((line) => line.includes('session dropped'));
    expect(dropped).toHaveLength(1);
    expect(JSON.parse(dropped[0] ?? '{}')).toMatchObject({ level: 'warn', drops: 1 });
    for (const line of lines) {
      expect(line).not.toContain('acct-outsider-05');
      expect(line).not.toContain('outsider_one');
      expect(line).not.toContain('out@example.org');
    }
  });

  test("32: the callback's refusal names the organisation by ORG_NAME, never by the public site's host", async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool, { ...ALLOWED, ORG_NAME: 'Example Fellowship' });
    const jar = cookieJar();

    const { finished } = await signIn(auth, jar, HTTP_ORIGIN, logto, 'acct-outsider-05');
    const body = await finished.text();

    expect(finished.status).toBe(403);
    const marks = [...body.matchAll(/<a class="app-mark"[^>]*>([^<]*)<\/a>/g)].map(
      (found) => found[1] ?? '',
    );
    expect(marks).toEqual(['Example Fellowship']);
    const line = /<p class="app-line">([^<]*)<\/p>/.exec(body)?.[1] ?? '';
    expect(line).toContain('Example Fellowship');
    expect(line).not.toContain('www.example.org');
  });

  test('32: unset, every account of the provider is admitted', async () => {
    const { pool } = memoryPool();
    const auth = authFor(HTTP_ORIGIN, pool);
    const jar = cookieJar();

    const { finished } = await signIn(auth, jar, HTTP_ORIGIN, logto, 'acct-outsider-05');
    const session = await readSession(auth, requestWith(jar, HTTP_ORIGIN));

    expect(finished.status).toBe(302);
    expect(session?.sub).toBe('acct-outsider-05');
  });
  test("32: the refusal's page carries the theme's tokens in one style element allowed by its hash", async () => {
    const page = notAdmittedPage('ro', 'https://web.example.org', 'Example Missions');
    const html = await page.text();
    const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((found) => found[1] ?? '');

    expect(page.status).toBe(403);
    expect(html).toContain('<html lang="ro" data-theme="light">');
    expect(styles).toHaveLength(1);
    const [style = ''] = styles;
    expect(style).toContain('--ground:');
    expect(style).toContain('var(--g-font)');
    // The system font stack only: the page fetches no font file (docs/slices/P1-12.md, ruling 35).
    expect(style).not.toContain('@font-face');
    expect(style).not.toMatch(/url\(/);
    expect(html).toContain('Example Missions');
    const hash = createHash('sha256').update(style).digest('base64');
    expect(page.headers.get('content-security-policy')).toBe(`style-src 'sha256-${hash}'`);
    expect(html).toContain('href="https://web.example.org/"');
  });
});
