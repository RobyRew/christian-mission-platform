/**
 * Acceptance tests 35 and 36 of docs/slices/P1-02.md (part 2; rulings 13, 14, 15 and 25), over HTTP against
 * the built service, on a migrated and seeded database of the file's own.
 *
 * - Test 35: the step-up (`/auth/step-up`) sends the browser to the provider asking for `prompt=login
 *   consent`, `max_age=0` and `acr_values=urn:logto:acr:mfa`, whatever its query says; the ordinary
 *   sign-in (`/auth/sign-in`) asks for none of them, whatever its query says. A step-up the provider cannot
 *   complete lands on `/auth/failed`, which links to `/account/second-factor` (ruling 13). Both routes
 *   send a request whose `returnTo` is no path of `app` back to themselves without it, before a sign-in is
 *   begun (ruling 27); a step-up whose session cannot be stored is answered 503.
 * - Test 36: a session made by the step-up passes the guard of a post that asks for a recent sign-in for
 *   15 minutes from its authentication, and is refused with `recent-sign-in` after them; a session made by
 *   an ordinary sign-in is refused with `recent-sign-in`, one that passed through the provider's own session
 *   of an older step-up included (its `signedInAt` is new, its authentication is not). A person who may not
 *   act is told `forbidden`, not to step up. The class of a step-up opens the staff pages for the same 15
 *   minutes; after them the factor list is asked (ruling 31).
 * - The second step of docs/slices/P1-22.md, 3.1: a browser whose sign-in grew old under a form is asked for the step
 *   over the form, and finds what was typed after it, once, on the same page, account and browser alone.
 * - "Sign out of all" (docs/hardening.md, review H7): a device whose session at the sign-in service is alive is asked
 *   for the password again, and works after it, the second step included.
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * The provider is the session helper's stand-in (`startFakeLogto`), which runs in this process. A browser
 * is played by a cookie jar over HTTP; a session whose authentication is older than the test is made in
 * this process with `app`'s own `createAuth`, on the same database and session secret, with the clock of
 * this process moved back: the stand-in reads that clock for the `auth_time` it signs. The Management API
 * (the factor list the guard asks for an ordinary sign-in) is a stand-in of this file. Every value is
 * invented.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer, request as httpRequest, type Server } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type CookieOptions, LOGTO_ACR, type RouteContext } from '@robyrew/astro-logto';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { translator } from '../../../packages/i18n/src/index.ts';
import { factorCache, managementFactors } from '../src/factors.ts';
import { guard } from '../src/guard.ts';
import { requestLoaders } from '../src/loaders.ts';
import { routeOf } from '../src/routes.ts';
import { createAuth, readSession } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';

const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

/** Invented credentials of this file. */
const APP_ID = 'step-up-test-app';
const APP_SECRET = 'step-up-test-app-secret-0001';
const READER_ID = 'step-up-test-reader';
const READER_SECRET = 'step-up-test-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-step-up-test-0001';
const WEB_ORIGIN = 'https://www.example.org';

const MINUTE = 60_000;
/** How long a sign-in with a second factor counts as recent (ruling 15). */
const FIFTEEN_MINUTES = 15 * MINUTE;

const ACR_MFA = 'urn:logto:acr:mfa';

const t = translator('en');

function seedPerson(account: string): string {
  const found = SEED_PEOPLE.find((person) => person.accountSub === account);
  if (found === undefined) throw new Error(`The seed has no person for the account ${account}`);
  return found.id;
}

/** Ana, a System Admin of the seed, with an account: she may grant, change and revoke on `/admin/roles`. */
const ANA = seedPerson('user-ana');

/**
 * The accounts of the stand-in. Each skips the second factor at an ordinary sign-in, so that an ordinary
 * sign-in is of a first factor; a step-up asks for the class `mfa`, which the account reaches with its
 * factor. Eli is an Editor (written by this file), who may not grant; Nia has no factor and cannot bind
 * one, so her step-up does not complete. Ivo is an Editor too (written by this file), whose step-up completes
 * and whose factor list is empty (`emptyLists`), as after his factor was removed at the provider. Mia is an Editor
 * (written by this file) who signs out on every device: no other test signs in as her, since her older sign-ins end.
 */
const ACCOUNTS = [
  { id: 'user-ana', email: 'ana@example.org', factor: true, binds: false },
  { id: 'user-eli', email: 'eli@example.org', factor: true, binds: false },
  { id: 'user-nia', email: 'nia@example.org', factor: false, binds: false },
  { id: 'user-ivo', email: 'ivo@example.org', factor: true, binds: false },
  { id: 'user-mia', email: 'mia@example.org', factor: true, binds: false },
] as const;

const ELI = '5eed0035-0000-4000-8000-000000000001';
const NIA = '5eed0035-0000-4000-8000-000000000002';
const IVO = '5eed0035-0000-4000-8000-000000000003';
const MIA = '5eed0035-0000-4000-8000-000000000004';
/** The featured season of the seed. */
const SUMMER = '5eed0002-0000-4000-8000-000000000001';

/** A revocation of an assignment that does not exist: a post that passed the guard answers 404. */
const NO_ASSIGNMENT = new URLSearchParams({ action: 'revoke', id: randomUUID() });
const ROLES_PATH = '/admin/roles';
/** Where a read of that address leads on to (docs/slices/P1-23.md, section 4), and its sheet that gives a role. */
const ACCESS_PATH = '/settings/access';
const GIVE = `${ACCESS_PATH}?give=1`;

// ---------------------------------------------------------------------------------------------------------
// The stand-in of the provider's Management API
// ---------------------------------------------------------------------------------------------------------

/** The factor-list requests the stand-in received, by account. */
const factorRequests: string[] = [];

/** The accounts whose factor list is empty, whatever the stand-in provider says of them. */
const emptyLists: ReadonlySet<string> = new Set(['user-ivo']);

/**
 * Answers as the provider's Management API does (src/factors.ts): a token for the reader's
 * `client_credentials` grant, and each account's factor list, a TOTP entry created in 2020 for an account
 * the stand-in provider says has a second factor, none for another or for one in `emptyLists`.
 */
function startManagement(port: number): Promise<Server> {
  const server = createHttpServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://stand-in.invalid');
    const reply = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    request.resume();
    request.on('end', () => {
      if (request.method === 'POST' && url.pathname === '/oidc/token') {
        reply(200, { access_token: 'step-up-test-token', expires_in: 3600 });
        return;
      }
      const factors = /^\/api\/users\/([^/]+)\/mfa-verifications$/.exec(url.pathname);
      const account = decodeURIComponent(factors?.[1] ?? '');
      const user = provider.users.get(account);
      if (request.method === 'GET' && factors !== null && user !== undefined) {
        factorRequests.push(account);
        reply(
          200,
          user.secondFactor && !emptyLists.has(account)
            ? [{ type: 'Totp', createdAt: '2020-01-01T00:00:00.000Z' }]
            : [],
        );
        return;
      }
      reply(404, { code: 'entity.not_exists_with_id' });
    });
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve(server);
    });
  });
}

// ---------------------------------------------------------------------------------------------------------
// The service under test
// ---------------------------------------------------------------------------------------------------------

interface Instance {
  origin: string;
  child: ChildProcess;
  output: () => string;
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

function settingsOf(origin: string): Record<string, string> {
  return {
    APP_ORIGIN: origin,
    WEB_ORIGIN,
    ORG_NAME: 'Example Mission',
    APP_SESSION_SECRET: SESSION_SECRET,
    IDP_ENDPOINT: provider.endpoint,
    IDP_APP_ID: APP_ID,
    IDP_APP_SECRET: APP_SECRET,
    IDP_WEBHOOK_SIGNING_KEY: 'step-up-test-signing-key-0001',
    IDP_READER_APP_ID: READER_ID,
    IDP_READER_APP_SECRET: READER_SECRET,
    IDP_MANAGEMENT_RESOURCE: MANAGEMENT_RESOURCE,
    IDP_MANAGEMENT_ENDPOINT: managementOrigin,
    DATABASE_APP_URL: database.urls.app,
  };
}

async function startApp(port: number): Promise<Instance> {
  const origin = `http://127.0.0.1:${String(port)}`;
  const env: Record<string, string | undefined> = {
    ...process.env,
    DATABASE_ADMIN_URL: '',
    DATABASE_MIGRATOR_URL: '',
    DATABASE_WEB_URL: '',
    DATABASE_APP_URL: '',
    DATABASE_WORKER_URL: '',
    DATABASE_BACKUP_URL: '',
    C3_MASTER_KEY: '',
    C3_MASTER_KEY_ID: '',
    APP_SIGNIN_ALLOWED_SUBS: '',
    // Each browser names an address of its own (`clientOf`), so that none spends another's sign-ins.
    APP_TRUSTED_PROXIES: '127.0.0.1',
    ...settingsOf(origin),
    FILES_PRIVATE_DIR: join(files, 'private'),
    FILES_PUBLIC_DIR: join(files, 'public'),
    HOST: '127.0.0.1',
    PORT: String(port),
  };
  const child = spawn(process.execPath, ['.'], {
    cwd: APP_DIRECTORY,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const chunks: string[] = [];
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
  const instance: Instance = { origin, child, output: () => chunks.join('') };
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`app stopped at its start:\n${instance.output()}`);
    try {
      const probe = await send({ path: '/healthz' }, instance);
      if (probe.status === 200) return instance;
    } catch {
      // Not listening yet.
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 100);
    });
  }
  child.kill('SIGTERM');
  throw new Error(`app did not answer its probe within 60 seconds:\n${instance.output()}`);
}

async function stopApp(instance: Instance | undefined): Promise<void> {
  if (instance?.child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => {
    instance.child.once('exit', () => {
      resolve();
    });
  });
  instance.child.kill('SIGTERM');
  await exited;
}

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

interface Sent {
  method?: 'GET' | 'POST';
  path: string;
  headers?: Record<string, string>;
  body?: string;
}

/** One request through node:http, with the headers as given; redirects are not followed. */
function send(sent: Sent, instance: Instance = app): Promise<Answer> {
  const url = new URL(sent.path, instance.origin);
  const body = sent.body === undefined ? undefined : Buffer.from(sent.body, 'utf8');
  return new Promise<Answer>((resolve, reject) => {
    const outgoing = httpRequest(
      url,
      {
        method: sent.method ?? 'GET',
        headers: {
          'accept-language': 'en-GB,en;q=0.9',
          ...(body === undefined ? {} : { 'content-length': String(body.length) }),
          ...sent.headers,
        },
      },
      (incoming) => {
        const parts: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => parts.push(chunk));
        incoming.on('end', () => {
          resolve({
            status: incoming.statusCode ?? 0,
            headers: incoming.headers,
            body: Buffer.concat(parts).toString('utf8'),
          });
        });
        incoming.on('error', reject);
      },
    );
    outgoing.on('error', reject);
    if (body !== undefined) outgoing.write(body);
    outgoing.end();
  });
}

function headerOf(answer: Answer, name: string): string {
  const value = answer.headers[name.toLowerCase()];
  return Array.isArray(value) ? value.join(', ') : (value ?? '');
}

/**
 * The log lines the service wrote since `from` (a length of its output) that hold `message`, read as JSON.
 * The service writes a line before it answers; its pipe may reach this process after the answer, so a first
 * line is waited for, at most five seconds.
 */
async function linesOf(from: number, message: string): Promise<Record<string, unknown>[]> {
  const found = (): string[] =>
    app
      .output()
      .slice(from)
      .split('\n')
      .filter((line) => line.includes(message));
  const deadline = Date.now() + 5_000;
  while (found().length === 0 && Date.now() < deadline) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  return found().map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The guard's word when the answer is the guard's refusal (a JSON body), or nothing. */
function refusalOf(answer: Answer): string | undefined {
  if (!headerOf(answer, 'content-type').includes('application/json')) return undefined;
  try {
    const parsed = JSON.parse(answer.body) as { error?: unknown };
    return typeof parsed.error === 'string' ? parsed.error : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------------------
// A browser: a cookie jar over HTTP
// ---------------------------------------------------------------------------------------------------------

type Jar = Map<string, string>;

/** Keeps the cookies an answer sets; one set with no lifetime left, or an empty value, is deleted. */
function keepCookies(jar: Jar, answer: Answer): void {
  const raw = answer.headers['set-cookie'];
  const lines = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  for (const line of lines) {
    const [pair = '', ...attributes] = line.split(';');
    const at = pair.indexOf('=');
    if (at <= 0) continue;
    const name = pair.slice(0, at).trim();
    const value = pair.slice(at + 1).trim();
    const gone = attributes.some((attribute) => {
      const [key = '', setting = ''] = attribute.split('=');
      const lower = key.trim().toLowerCase();
      if (lower === 'max-age') return Number(setting.trim()) <= 0;
      if (lower === 'expires') return Date.parse(setting.trim()) <= Date.now();
      return false;
    });
    if (gone || value === '') jar.delete(name);
    else jar.set(name, value);
  }
}

function cookieHeader(jar: Jar): Record<string, string> {
  if (jar.size === 0) return {};
  return { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; ') };
}

/** The address of each browser (RFC 5737's), given at its first request. */
const clients = new WeakMap<Jar, string>();
let clientsGiven = 0;

/**
 * The address the browser of `jar` asks from. The service trusts this file's peer as a proxy and reads the
 * address in `X-Forwarded-For`: the limit of the sign-in routes (docs/slices/P0-02c.md, decision 26) counts
 * each browser apart.
 */
function clientOf(jar: Jar): string {
  const known = clients.get(jar);
  if (known !== undefined) return known;
  clientsGiven += 1;
  const given = `203.0.113.${String(clientsGiven)}`;
  clients.set(jar, given);
  return given;
}

/** A GET of the service by the browser of `jar`, which keeps what it sets. */
async function browse(jar: Jar, path: string): Promise<Answer> {
  const answer = await send({
    path,
    headers: { ...cookieHeader(jar), 'x-forwarded-for': clientOf(jar) },
  });
  keepCookies(jar, answer);
  return answer;
}

/** The query of the provider's authorization request an answer of the service redirects to. */
function authorizationOf(answer: Answer): URL {
  expect(
    [302, 303],
    `the answer of the service is a redirect (${String(answer.status)})`,
  ).toContain(answer.status);
  const location = new URL(headerOf(answer, 'location'), app.origin);
  expect(location.origin, 'the redirect leads to the provider').toBe(provider.endpoint);
  expect(location.pathname).toBe('/oidc/auth');
  return location;
}

/**
 * A whole sign-in through the service over HTTP: `start` (the sign-in or the step-up), the provider
 * approving `account`, then the callback. Gives the callback's answer; the jar holds what it set.
 */
async function signInOverHttp(jar: Jar, start: string, account: string): Promise<Answer> {
  const authorization = authorizationOf(await browse(jar, start));
  const callback = new URL(provider.authorize(authorization.href, account));
  return browse(jar, `${callback.pathname}${callback.search}`);
}

function post(jar: Jar, path: string, body: URLSearchParams): Promise<Answer> {
  return send({
    method: 'POST',
    path,
    headers: {
      ...cookieHeader(jar),
      origin: app.origin,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
}

/** A form sent by a browser, which asks for a page in answer and keeps the cookies it is given. */
async function press(jar: Jar, path: string, body: URLSearchParams): Promise<Answer> {
  const answer = await send({
    method: 'POST',
    path,
    headers: {
      ...cookieHeader(jar),
      accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      origin: app.origin,
      'x-forwarded-for': clientOf(jar),
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  keepCookies(jar, answer);
  return answer;
}

// ---------------------------------------------------------------------------------------------------------
// A session made in this process, at a moment the test chooses
// ---------------------------------------------------------------------------------------------------------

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

/**
 * A jar holding the session of `account` made `ago` milliseconds before now, with `app`'s `createAuth`:
 * by the step-up's options (a new authentication of the class `mfa`, as src/pages/auth/step-up.ts asks)
 * or by an ordinary sign-in's. Only the clock of this process is moved, which the stand-in provider and the
 * helper read alike; it is put back before the jar is given.
 */
async function sessionMadeAgo(
  account: string,
  ago: number,
  kind: 'step-up' | 'ordinary',
): Promise<Jar> {
  const auth = createAuth(loadSettings(settingsOf(app.origin)), pool);
  const jar: Jar = new Map();
  const real = Date.now();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(real - ago);
  try {
    const start = await auth.signIn(
      contextFor(`${app.origin}${IDENTITY_PATHS.signIn}`, jar),
      kind === 'step-up' ? { fresh: true, acrValues: [LOGTO_ACR.mfa] } : undefined,
    );
    const authorization = start.headers.get('location') ?? '';
    const done = await auth.callback(contextFor(provider.authorize(authorization, account), jar));
    expect(done.headers.get('location') ?? '', `the sign-in of ${account}`).not.toContain(
      'auth_error',
    );
  } finally {
    vi.useRealTimers();
  }
  const session = jar.get(auth.cookieName);
  if (session === undefined) throw new Error(`the sign-in of ${account} left no session cookie`);
  return new Map([[auth.cookieName, session]]);
}

// ---------------------------------------------------------------------------------------------------------
// What a refused post could have written
// ---------------------------------------------------------------------------------------------------------

async function written(): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ assignments: string; audit: string; outbox: string }>(
      `select (select count(*) from role_assignment)::text as assignments,
              (select count(*) from audit_event)::text as audit,
              (select count(*) from email_outbox)::text as outbox`,
    );
    const row = result.rows[0];
    return `${row?.assignments ?? ''}|${row?.audit ?? ''}|${row?.outbox ?? ''}`;
  });
}

// ---------------------------------------------------------------------------------------------------------
// The file's state
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;
let provider: FakeLogto;
let management: Server;
let managementOrigin: string;
let pool: pg.Pool;
let app: Instance;
let files: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await withClient(database.urls.admin, async (client) => {
    for (const [id, given, account] of [
      [ELI, 'Eli', 'user-eli'],
      [NIA, 'Nia', 'user-nia'],
      [IVO, 'Ivo', 'user-ivo'],
      [MIA, 'Mia', 'user-mia'],
    ] as const) {
      await client.query(
        `insert into person (id, given_name, family_name, locale, source, account_sub)
         values ($1, $2, 'Example', 'en', 'staff', $3)`,
        [id, given, account],
      );
    }
    for (const editor of [ELI, IVO, MIA]) {
      await client.query(
        `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
         values ($1, $2, 'editor', 'org', $3, 'Example: an editor of the step-up test', true)`,
        [randomUUID(), editor, ANA],
      );
    }
  });
  provider = await startFakeLogto({
    apps: { [APP_ID]: APP_SECRET },
    users: ACCOUNTS.map((each) => ({
      id: each.id,
      username: each.id.replace(/-/g, '_'),
      primaryEmail: each.email,
      secondFactor: each.factor,
      skipMfaOnSignIn: true,
      bindsSecondFactor: each.binds,
    })),
  });
  const managementPort = await freePort();
  management = await startManagement(managementPort);
  managementOrigin = `http://127.0.0.1:${String(managementPort)}`;
  files = await mkdtemp(join(tmpdir(), 'step-up-test-'));
  pool = createPool(database.urls.app, 2);
  app = await startApp(await freePort());
}, LONG_TIMEOUT);

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await stopApp(app);
  await pool.end();
  await provider.close();
  await new Promise<void>((resolve) => {
    management.close(() => {
      resolve();
    });
  });
  await database.drop();
  await rm(files, { recursive: true, force: true });
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Test 35
// ---------------------------------------------------------------------------------------------------------

function promptOf(authorization: URL): string[] {
  return (authorization.searchParams.get('prompt') ?? '').split(' ').filter((each) => each !== '');
}

describe('test 35: what the step-up and the ordinary sign-in ask the provider for', () => {
  test('the step-up asks for prompt=login consent, max_age=0 and acr_values=urn:logto:acr:mfa, whatever its query says', async () => {
    for (const query of [
      '?returnTo=%2Faccount%2Fsecond-factor',
      '',
      '?fresh=0&acr=urn%3Alogto%3Aacr%3A1fa&prompt=none&max_age=3600&acr_values=urn%3Alogto%3Aacr%3A1fa',
    ]) {
      const authorization = authorizationOf(await browse(new Map(), `/auth/step-up${query}`));
      expect(promptOf(authorization).sort(), `prompt of /auth/step-up${query}`).toEqual([
        'consent',
        'login',
      ]);
      expect(authorization.searchParams.getAll('max_age'), `max_age of ${query}`).toEqual(['0']);
      expect(authorization.searchParams.getAll('acr_values'), `acr_values of ${query}`).toEqual([
        ACR_MFA,
      ]);
      expect(authorization.searchParams.get('redirect_uri')).toBe(
        `${app.origin}${IDENTITY_PATHS.callback}`,
      );
    }
  });

  test('the ordinary sign-in asks for none of them, whatever its query says', async () => {
    for (const query of [
      '',
      '?returnTo=%2Faccount',
      '?fresh=1',
      '?acr=urn%3Alogto%3Aacr%3Amfa',
      '?fresh=1&acr=urn%3Alogto%3Aacr%3Amfa&prompt=login&max_age=0&acr_values=urn%3Alogto%3Aacr%3Amfa',
    ]) {
      const authorization = authorizationOf(
        await browse(new Map(), `${IDENTITY_PATHS.signIn}${query}`),
      );
      expect(promptOf(authorization), `prompt of /auth/sign-in${query}`).not.toContain('login');
      expect(authorization.searchParams.has('max_age'), `max_age of /auth/sign-in${query}`).toBe(
        false,
      );
      expect(
        authorization.searchParams.has('acr_values'),
        `acr_values of /auth/sign-in${query}`,
      ).toBe(false);
    }
  });

  test('a step-up the provider cannot complete lands on /auth/failed, with no session, and that page links to /account/second-factor (ruling 13)', async () => {
    const jar: Jar = new Map();
    const callback = await signInOverHttp(
      jar,
      '/auth/step-up?returnTo=%2Fadmin%2Froles',
      'user-nia',
    );
    expect([302, 303]).toContain(callback.status);
    expect(new URL(headerOf(callback, 'location'), app.origin).pathname).toBe('/auth/failed');
    // No session was made: a page that takes one sends the browser to the card of the door.
    const account = await browse(jar, '/account/second-factor');
    expect([302, 303]).toContain(account.status);
    const door = new URL(headerOf(account, 'location'), app.origin);
    expect(door.pathname).toBe('/');
    expect(door.searchParams.get('returnTo')).toBe('/account/second-factor');
    const failed = await browse(jar, '/auth/failed');
    expect(failed.status).toBe(200);
    const text = failed.body.replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    expect(text).toContain(t('account.secondFactor.failed.title'));
    expect(text).toContain(t('account.secondFactor.failed.link'));
    expect(failed.body).toMatch(/<a\b[^>]*href="\/account\/second-factor"/);
  });

  test.each([
    ['the step-up', '/auth/step-up'],
    ['the sign-in', IDENTITY_PATHS.signIn],
  ])(
    '%s sends a returnTo that is no path of app back to itself without it, and begins no sign-in (ruling 27)',
    async (_name, route) => {
      for (const [query, kept] of [
        ['?returnTo=%2F%09%2Fevil.example', ''],
        ['?returnTo=%2F%2Fevil.example', ''],
        ['?returnTo=https%3A%2F%2Fevil.example%2F&lang=ro', '?lang=ro'],
        ['?returnTo=%2Faccount&returnTo=%2F%5Cevil.example', ''],
      ] as const) {
        const jar: Jar = new Map();
        const answer = await browse(jar, `${route}${query}`);
        expect(answer.status, `${route}${query}`).toBe(303);
        expect(headerOf(answer, 'location'), `${route}${query}`).toBe(`${route}${kept}`);
        // The session helper, which keeps the returnTo in a cookie of the sign-in it begins, was not called.
        expect(headerOf(answer, 'set-cookie'), `${route}${query}`).toBe('');
        // The address it sends to begins the sign-in.
        authorizationOf(await browse(jar, headerOf(answer, 'location')));
      }
    },
  );

  test('a step-up whose session cannot be stored is answered 503, and logged by name and code only', async () => {
    const detail = 'a detail of the test the service does not repeat';
    // The store of this file's database refuses every new session, as a fault of the database would.
    await withClient(database.urls.admin, async (client) => {
      await client.query(`create function test_refuse_session() returns trigger
        language plpgsql as $refuse$
        begin
          raise exception '${detail}' using errcode = '53100';
        end
        $refuse$`);
      await client.query(`create trigger test_refuse_session before insert on app_session
        for each row execute function test_refuse_session()`);
    });
    const from = app.output().length;
    try {
      const answer = await browse(new Map(), '/auth/step-up?returnTo=%2Fadmin%2Froles');
      expect(answer.status, answer.body).toBe(503);
      expect(JSON.parse(answer.body)).toEqual({ error: 'session-unavailable' });
      expect(headerOf(answer, 'cache-control')).toBe('no-store');
      const lines = await linesOf(from, 'step-up failed');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ level: 'error', msg: 'step-up failed', code: '53100' });
      expect(Object.keys(lines[0] ?? {}).sort()).toEqual([
        'code',
        'error',
        'level',
        'msg',
        'service',
        'time',
      ]);
      expect(answer.body).not.toContain(detail);
      expect(app.output().slice(from)).not.toContain(detail);
    } finally {
      await withClient(database.urls.admin, async (client) => {
        await client.query('drop trigger if exists test_refuse_session on app_session');
        await client.query('drop function if exists test_refuse_session()');
      });
    }
    // With the store back, the same address begins the step-up.
    authorizationOf(await browse(new Map(), '/auth/step-up?returnTo=%2Fadmin%2Froles'));
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 36
// ---------------------------------------------------------------------------------------------------------

describe('test 36: the recent-sign-in guard', () => {
  test('a session made by the step-up over HTTP passes the guard of a post on the roles screen', async () => {
    const jar: Jar = new Map();
    const callback = await signInOverHttp(
      jar,
      `/auth/step-up?returnTo=${encodeURIComponent(ROLES_PATH)}`,
      'user-ana',
    );
    expect([302, 303]).toContain(callback.status);
    expect(headerOf(callback, 'location')).toBe(ROLES_PATH);
    const answer = await post(jar, ROLES_PATH, NO_ASSIGNMENT);
    expect(refusalOf(answer), 'the guard refused a step-up made a moment ago').toBeUndefined();
    // The guard passed: the screen answers that it holds no such assignment.
    expect(answer.status).toBe(404);
  });

  test('a step-up made 14 minutes ago passes; one made 16 minutes ago is refused with recent-sign-in and writes nothing', async () => {
    provider.endSession('user-ana');
    const recent = await sessionMadeAgo('user-ana', 14 * MINUTE, 'step-up');
    const passed = await post(recent, ROLES_PATH, NO_ASSIGNMENT);
    expect(refusalOf(passed), 'a step-up of 14 minutes ago').toBeUndefined();
    expect(passed.status).toBe(404);

    provider.endSession('user-ana');
    const old = await sessionMadeAgo('user-ana', 16 * MINUTE, 'step-up');
    const before = await written();
    const refused = await post(old, ROLES_PATH, NO_ASSIGNMENT);
    expect(refused.status, 'a step-up of 16 minutes ago').toBe(403);
    expect(refusalOf(refused)).toBe('recent-sign-in');
    const grant = await post(
      old,
      ROLES_PATH,
      new URLSearchParams({
        action: 'grant',
        email: 'nia@example.org',
        role: 'editor',
        scope: 'org',
        end: '',
        reason: '',
      }),
    );
    expect(grant.status).toBe(403);
    expect(refusalOf(grant)).toBe('recent-sign-in');
    expect(await written()).toBe(before);
  });

  test('the step-up counts for 15 minutes from its authentication, to the millisecond, as the guard reads the session', async () => {
    provider.endSession('user-ana');
    const jar = await sessionMadeAgo('user-ana', 0, 'step-up');
    const auth = createAuth(loadSettings(settingsOf(app.origin)), pool);
    const request = new Request(`${app.origin}${ROLES_PATH}`, {
      method: 'POST',
      headers: cookieHeader(jar),
    });
    const session = await readSession(auth, request);
    expect(session?.acr).toBe(ACR_MFA);
    expect(session?.amr).toContain('mfa');
    const at = session?.authenticatedAt;
    if (typeof at !== 'number')
      throw new Error('the step-up session carries no authentication time');
    const reader = managementFactors({
      endpoint: managementOrigin,
      appId: READER_ID,
      appSecret: READER_SECRET,
      resource: MANAGEMENT_RESOURCE,
    });
    const factors = factorCache({ reader });
    const judged = async (now: number): Promise<string> => {
      const outcome = await guard({
        entry: routeOf(ROLES_PATH),
        method: 'POST',
        params: {},
        url: new URL(ROLES_PATH, app.origin),
        origin: 'pass',
        loaders: requestLoaders({ request, auth, pool, factors }),
        now,
      });
      if (outcome.pass) return 'pass';
      return 'error' in outcome ? outcome.error : 'redirect';
    };
    expect(await judged(at)).toBe('pass');
    expect(await judged(at + FIFTEEN_MINUTES)).toBe('pass');
    expect(await judged(at + FIFTEEN_MINUTES + 1)).toBe('recent-sign-in');
  });

  test('a session made by an ordinary sign-in is refused with recent-sign-in', async () => {
    provider.endSession();
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, 'user-ana');
    const before = await written();
    const answer = await post(jar, ROLES_PATH, NO_ASSIGNMENT);
    expect(answer.status).toBe(403);
    expect(refusalOf(answer)).toBe('recent-sign-in');
    // Reading the screen asks for none.
    const read = await browse(jar, ROLES_PATH);
    expect([read.status, headerOf(read, 'location')]).toEqual([303, ACCESS_PATH]);
    expect((await browse(jar, ACCESS_PATH)).status).toBe(200);
    expect(await written()).toBe(before);
  });

  test('an ordinary sign-in that passes through the provider session of a step-up made 20 minutes ago is refused: its signedInAt is new, its authentication is not', async () => {
    provider.endSession('user-ana');
    // The step-up 20 minutes ago leaves the provider a session of the class mfa for Ana.
    await sessionMadeAgo('user-ana', 20 * MINUTE, 'step-up');
    const jar = await sessionMadeAgo('user-ana', 0, 'ordinary');
    const auth = createAuth(loadSettings(settingsOf(app.origin)), pool);
    const session = await readSession(
      auth,
      new Request(`${app.origin}${ROLES_PATH}`, { headers: cookieHeader(jar) }),
    );
    expect(session?.signedInAt ?? 0).toBeGreaterThan(Date.now() - MINUTE);
    expect(session?.authenticatedAt ?? Date.now()).toBeLessThan(Date.now() - 19 * MINUTE);
    const answer = await post(jar, ROLES_PATH, NO_ASSIGNMENT);
    expect(answer.status).toBe(403);
    expect(refusalOf(answer)).toBe('recent-sign-in');
  });

  test('a step-up whose factor list is empty opens a staff page for 15 minutes; after them the list is asked and the page is refused with second-factor (ruling 31)', async () => {
    const asked = (): number => factorRequests.filter((each) => each === 'user-ivo').length;
    provider.endSession('user-ivo');
    const recent = await sessionMadeAgo('user-ivo', 14 * MINUTE, 'step-up');
    const before = asked();
    const opened = await browse(recent, '/website');
    expect(refusalOf(opened), 'a step-up of 14 minutes ago').toBeUndefined();
    expect(opened.status).toBe(200);
    expect(asked(), 'the factor list is not asked while the step-up is recent').toBe(before);

    provider.endSession('user-ivo');
    const old = await sessionMadeAgo('user-ivo', 16 * MINUTE, 'step-up');
    const refused = await browse(old, '/website');
    expect(refused.status, 'a step-up of 16 minutes ago').toBe(403);
    expect(refusalOf(refused)).toBe('second-factor');
    expect(asked()).toBe(before + 1);
  });

  test('a person who may not act is refused with forbidden, after a step-up or without one: never told to step up', async () => {
    provider.endSession();
    const ordinary: Jar = new Map();
    await signInOverHttp(ordinary, IDENTITY_PATHS.signIn, 'user-eli');
    const refused = await post(ordinary, ROLES_PATH, NO_ASSIGNMENT);
    expect(refused.status).toBe(403);
    expect(refusalOf(refused)).toBe('forbidden');

    const stepped = await sessionMadeAgo('user-eli', 0, 'step-up');
    const after = await post(stepped, ROLES_PATH, NO_ASSIGNMENT);
    expect(after.status).toBe(403);
    expect(refusalOf(after)).toBe('forbidden');
  });
});

// ---------------------------------------------------------------------------------------------------------
// "Sign out of all" (docs/hardening.md, "Hardening review H7")
// ---------------------------------------------------------------------------------------------------------

describe('the sign-out on every device', () => {
  const EDITOR_PAGE = '/website';

  /** The people whose devices are told of notices. */
  async function told(): Promise<string[]> {
    return withClient(database.urls.admin, async (client) =>
      (
        await client.query<{ person: string }>(
          'select person_id::text as person from push_subscription where person_id = any($1::uuid[])',
          [[MIA, ELI]],
        )
      ).rows.map((row) => row.person),
    );
  }

  /** The provider's answer to the request an answer of the service leads to, followed by the browser of `jar`. */
  async function answered(jar: Jar, authorization: URL): Promise<Answer> {
    const callback = new URL(provider.authorize(authorization.href, 'user-mia'));
    return browse(jar, `${callback.pathname}${callback.search}`);
  }

  async function opens(jar: Jar): Promise<boolean> {
    return (await browse(jar, EDITOR_PAGE)).status === 200;
  }

  test('leaves no device a way back without the password, and each works again after it, with the second step too', async () => {
    await withClient(database.urls.admin, async (client) => {
      for (const person of [MIA, ELI]) {
        await client.query(
          `insert into push_subscription (person_id, endpoint, p256dh, auth, locale)
           values ($1, $2, $3, $4, 'en')`,
          [
            person,
            `https://fcm.googleapis.com/fcm/send/${person}`,
            `B${'A'.repeat(86)}`,
            'A'.repeat(22),
          ],
        );
      }
    });
    provider.endSession('user-mia');
    const stolen = await sessionMadeAgo('user-mia', 20 * MINUTE, 'step-up');
    const own: Jar = new Map();
    await signInOverHttp(own, IDENTITY_PATHS.signIn, 'user-mia');
    expect([await opens(stolen), await opens(own)]).toEqual([true, true]);

    const left = await press(
      own,
      '/account/sessions',
      new URLSearchParams({ action: 'everywhere' }),
    );
    expect(await opens(stolen), 'the session of the other device').toBe(false);

    // The other device's session at the provider is alive, and answers the sign-in without asking for anything.
    const start = `${IDENTITY_PATHS.signIn}?returnTo=${EDITOR_PAGE}`;
    const asked = await answered(stolen, authorizationOf(await browse(stolen, start)));
    expect(await opens(stolen), 'the other device after a sign-in nobody was asked for').toBe(
      false,
    );
    const again = authorizationOf(asked);
    expect(promptOf(again)).toContain('login');
    expect(again.searchParams.get('max_age')).toBe('0');

    const done = await answered(stolen, again);
    expect(headerOf(done, 'location')).toBe(EDITOR_PAGE);
    expect(await opens(stolen), 'the other device after the password').toBe(true);
    const stepped = await signInOverHttp(
      stolen,
      `/auth/step-up?returnTo=${EDITOR_PAGE}`,
      'user-mia',
    );
    expect(headerOf(stepped, 'location')).toBe(EDITOR_PAGE);
    expect(await opens(stolen), 'the other device after the second step').toBe(true);

    // The browser of the press left through the provider's end of session, signed out, and signs in again.
    expect(left.status).toBe(303);
    expect(headerOf(left, 'location')).toContain(`${provider.endpoint}/oidc/session/end`);
    expect(await opens(own)).toBe(false);
    expect(headerOf(await signInOverHttp(own, start, 'user-mia'), 'location')).toBe(EDITOR_PAGE);
    expect(await opens(own)).toBe(true);

    expect(await told()).toEqual([ELI]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// What was typed waits for the step (docs/slices/P1-22.md, 3.1)
// ---------------------------------------------------------------------------------------------------------

describe('the second step over a form', () => {
  const REASON = 'Coordinates the example village';
  const typed = (): URLSearchParams =>
    new URLSearchParams({
      action: 'grant',
      email: 'tia@example.org',
      role: 'editor',
      scope: 'org',
      end: '2099-06-30',
      reason: REASON,
    });
  /** The words of a page, without its marks. */
  const wordsOf = (answer: Answer): string =>
    answer.body
      .replace(/<(style|script)\b[\s\S]*?<\/\1>/g, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ');
  const valueOf = (answer: Answer, name: string): string | undefined =>
    /\svalue="([^"]*)"/.exec(
      new RegExp(`<input\\b[^>]*\\sname="${name}"[^>]*>`).exec(answer.body)?.[0] ?? '',
    )?.[1];
  const heldRows = (): Promise<{ sealed: Buffer }[]> =>
    withClient(
      database.urls.admin,
      async (client) =>
        (await client.query<{ sealed: Buffer }>('select sealed from held_form')).rows,
    );

  /** Ana, whose ordinary sign-in is no fresh one, sends the form she filled in. */
  async function pressed(): Promise<{ jar: Jar; asked: Answer }> {
    provider.endSession();
    await withClient(database.urls.admin, (client) => client.query('delete from held_form'));
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, 'user-ana');
    return { jar, asked: await press(jar, ROLES_PATH, typed()) };
  }

  /** The step, from the button of the question to the page the provider sends the browser back to. */
  async function step(jar: Jar, asked: Answer, account: string): Promise<Answer> {
    const target = /<form\b[^>]*action="(\/auth\/step-up[^"]*)"/.exec(asked.body)?.[1] ?? '';
    const begun = await press(jar, target, new URLSearchParams({ confirm: 'yes' }));
    const callback = new URL(provider.authorize(authorizationOf(begun).href, account));
    const done = await browse(jar, `${callback.pathname}${callback.search}`);
    const back = new URL(headerOf(done, 'location'), app.origin);
    expect(`${back.pathname}${back.hash}`).toBe(`${ROLES_PATH}#grant`);
    return browse(jar, `${back.pathname}${back.search}`);
  }

  test('asks over the form as it was typed, does nothing, and holds the text sealed for this browser', async () => {
    const before = await written();
    const { jar, asked } = await pressed();
    expect(asked.status).toBe(403);
    expect(headerOf(asked, 'content-type')).toContain('text/html');
    expect(headerOf(asked, 'cache-control')).toContain('no-store');
    const words = wordsOf(asked);
    expect(words).toContain(t('secondStep.title'));
    expect(words).toContain(t('secondStep.kept'));
    expect(valueOf(asked, 'email')).toBe('tia@example.org');
    expect(valueOf(asked, 'end')).toBe('2099-06-30');
    expect(asked.body).toContain(REASON);
    expect(await written()).toBe(before);

    const cookie = [asked.headers['set-cookie'] ?? []]
      .flat()
      .find((each) => each.includes('held-form='));
    expect(cookie).toMatch(/; *HttpOnly/i);
    expect(cookie).toMatch(/; *SameSite=Lax/i);
    expect(cookie).toMatch(/; *Max-Age=900(;|$)/i);
    expect(jar.size).toBeGreaterThan(1);
    const rows = await heldRows();
    expect(rows).toHaveLength(1);
    const sealed = rows[0]?.sealed.toString('latin1') ?? '';
    for (const part of ['tia', 'example', REASON]) expect(sealed).not.toContain(part);
    // Neither the email nor the reason is in the address of the step.
    expect(asked.body).not.toMatch(/step-up\?[^"]*(tia|Coordinates)/);
  });

  test('comes back to the same form with the text there, does nothing by itself, and gives it once', async () => {
    const { jar, asked } = await pressed();
    const before = await written();
    const back = await step(jar, asked, 'user-ana');
    expect(back.status).toBe(200);
    expect(wordsOf(back)).toContain(t('secondStep.back'));
    expect(wordsOf(back)).toContain(t('secondStep.again'));
    expect(wordsOf(back)).not.toContain(t('secondStep.title'));
    expect(valueOf(back, 'email')).toBe('tia@example.org');
    expect(back.body).toContain(REASON);
    expect(await written()).toBe(before);
    expect(await heldRows()).toHaveLength(0);
    // The page drawn again has the form empty.
    expect((await browse(jar, ROLES_PATH)).status).toBe(303);
    const again = await browse(jar, GIVE);
    expect(again.body).toContain(`action="${ROLES_PATH}"`);
    expect(valueOf(again, 'email') ?? '').toBe('');
    expect(again.body).not.toContain(REASON);
  });

  test('is done by the button pressed again after the step', async () => {
    provider.endSession();
    const path = '/admin/roles/definitions';
    const name = 'Example Kitchen Lead';
    const form = new URLSearchParams([
      ['action', 'add'],
      ['name', name],
      ['scope', 'season'],
      ['scope', 'region'],
    ]);
    const roles = async (): Promise<number> =>
      withClient(database.urls.admin, async (client) =>
        Number(
          (
            await client.query<{ n: string }>(
              'select count(*)::text as n from role where name = $1',
              [name],
            )
          ).rows[0]?.n,
        ),
      );
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, 'user-ana');
    const asked = await press(jar, path, form);
    expect(asked.status).toBe(403);
    expect(await roles()).toBe(0);
    await signInOverHttp(jar, `/auth/step-up?returnTo=${encodeURIComponent(path)}`, 'user-ana');
    const back = await browse(jar, path);
    expect(valueOf(back, 'name')).toBe(name);
    expect(await roles()).toBe(0);
    const done = await press(jar, path, form);
    expect(done.status, wordsOf(done).slice(-400)).toBe(303);
    expect(await roles()).toBe(1);
  });

  test('holds the form of a page that asks for the sign-in itself, the stand-ins, as it does the others', async () => {
    provider.endSession();
    const path = '/admin/delegations';
    const form = new URLSearchParams({
      action: 'delegate',
      what: '',
      email: 'tia@example.org',
      start: '2099-01-10',
      end: '2099-01-20',
    });
    // A Coordinator may name a stand-in; an Editor and a System Admin hold nothing to delegate.
    await withClient(database.urls.admin, (client) =>
      client.query(
        `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
         values ($1, $2, 'coordinator', 'org', $3, 'Example: who names a stand-in', true)`,
        [randomUUID(), ELI, ANA],
      ),
    );
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, 'user-eli');
    const before = await written();
    const asked = await press(jar, path, form);
    expect(asked.status).toBe(403);
    expect(wordsOf(asked)).toContain(t('secondStep.title'));
    expect(asked.body).toContain(
      `action="/auth/step-up?returnTo=${encodeURIComponent(`${path}#delegate`)}"`,
    );
    expect(valueOf(asked, 'email')).toBe('tia@example.org');
    await signInOverHttp(jar, `/auth/step-up?returnTo=${encodeURIComponent(path)}`, 'user-eli');
    const back = await browse(jar, path);
    expect(wordsOf(back)).toContain(t('secondStep.back'));
    expect(valueOf(back, 'email')).toBe('tia@example.org');
    expect(valueOf(back, 'end')).toBe('2099-01-20');
    expect(await written()).toBe(before);
  });

  test('gives another account that signs in at the same browser nothing', async () => {
    const { jar } = await pressed();
    provider.endSession();
    await withClient(database.urls.admin, (client) =>
      client.query(
        `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
         values ($1, $2, 'system_admin', 'org', $3, 'Example: a second admin of the held form test', true)`,
        [randomUUID(), ELI, ANA],
      ),
    );
    await signInOverHttp(
      jar,
      `/auth/step-up?returnTo=${encodeURIComponent(ROLES_PATH)}`,
      'user-eli',
    );
    expect((await browse(jar, ROLES_PATH)).status).toBe(303);
    const other = await browse(jar, GIVE);
    expect(other.status).toBe(200);
    expect(other.body).toContain(`action="${ROLES_PATH}"`);
    expect(valueOf(other, 'email') ?? '').toBe('');
    expect(other.body).not.toContain(REASON);
    expect(await heldRows()).toHaveLength(1);
  });

  test('"Not now" draws the form as it was typed, without a word of the step', async () => {
    const { jar, asked } = await pressed();
    const quiet = /<a\b[^>]*pk-button--quiet[^>]*>/.exec(
      asked.body.slice(asked.body.indexOf('id="second-step"')),
    )?.[0];
    expect(quiet).toContain(`href="${ROLES_PATH}#grant"`);
    const back = await browse(jar, ROLES_PATH);
    expect(valueOf(back, 'email')).toBe('tia@example.org');
    expect(wordsOf(back)).not.toContain(t('secondStep.back'));
    // Pressed again, it asks again and holds it again.
    const again = await press(jar, ROLES_PATH, typed());
    expect(again.status).toBe(403);
    expect(await heldRows()).toHaveLength(1);
  });

  test('of a page whose form is a tick or a button alone keeps nothing, and comes back to that page', async () => {
    provider.endSession();
    await withClient(database.urls.admin, (client) => client.query('delete from held_form'));
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, 'user-ana');
    const before = await written();
    // The posts about personal data stayed at the addresses they had, and their pages are under Settings.
    for (const [path, back] of [
      ['/admin/requests', '/settings/data'],
      [`/admin/people/${NIA}/erase`, `/admin/people/${NIA}/erase`],
      [`/admin/lifecycle/seasons/${SUMMER}`, `/settings/data/seasons/${SUMMER}`],
    ] as const) {
      const asked = await press(jar, path, new URLSearchParams({ confirm: 'yes', season: SUMMER }));
      expect(asked.status, path).toBe(403);
      expect(wordsOf(asked), path).toContain(t('secondStep.title'));
      expect(wordsOf(asked), path).not.toContain(t('secondStep.kept'));
      expect(wordsOf(asked), path).not.toContain(t('secondStep.notKept'));
      expect(asked.body, path).toMatch(
        new RegExp(`action="/auth/step-up\\?returnTo=${encodeURIComponent(back)}`),
      );
    }
    expect(await heldRows()).toHaveLength(0);
    expect([...jar.keys()].filter((name) => name.includes('held-form'))).toEqual([]);
    expect(await written()).toBe(before);
  });

  test('of the sheet of the export keeps what was chosen, and comes back to the sheet over the expenses', async () => {
    provider.endSession();
    await withClient(database.urls.admin, (client) => client.query('delete from held_form'));
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, 'user-ana');
    const before = await written();
    const chosen = new URLSearchParams({ season: SUMMER, format: 'pdf', receipts: 'yes' });
    const asked = await press(jar, '/admin/money/export/packs', chosen);
    expect(asked.status).toBe(403);
    expect(wordsOf(asked)).toContain(t('secondStep.title'));
    const sheet = `/money/expenses?season=${SUMMER}&format=pdf&receipts=yes&export=1`;
    expect(asked.body).toContain(`action="/auth/step-up?returnTo=${encodeURIComponent(sheet)}`);
    // The sheet is drawn again as it was chosen, over the list it was opened over.
    expect(asked.body).toMatch(/name="receipts" value="yes" checked/);
    expect(asked.body).toMatch(/name="format" value="pdf" checked/);
    expect(await heldRows()).toHaveLength(1);
    expect(await written()).toBe(before);
  });

  test('is offered to nobody who may not act: the smallest staff role, the leader of another season, no role', async () => {
    const other = randomUUID();
    await withClient(database.urls.admin, async (client) => {
      await client.query('delete from held_form');
      await client.query(
        `insert into season (id, slug, name, kind, time_zone)
         values ($1, 'example-elsewhere', '{"en":"Example Elsewhere"}'::jsonb, 'mission', 'UTC')`,
        [other],
      );
      await client.query(
        `insert into role_assignment (id, person_id, role, scope_type, season_id, granted_by, reason, active)
         values ($1, $2, 'coordinator', 'season', $3, $4, 'Example: who leads another season', true)`,
        [randomUUID(), IVO, other, ANA],
      );
    });
    const pages = [
      ROLES_PATH,
      `/admin/seasons/${SUMMER}/roles`,
      '/admin/roles/definitions',
      '/admin/roles/definitions/editor',
      '/admin/requests',
      `/admin/requests/${randomUUID()}`,
      `/admin/people/${NIA}/erase`,
      `/admin/lifecycle/seasons/${SUMMER}`,
      '/admin/money/export/packs',
    ];
    for (const account of ['user-ivo', 'user-nia']) {
      provider.endSession();
      const jar: Jar = new Map();
      await signInOverHttp(jar, IDENTITY_PATHS.signIn, account);
      for (const path of pages) {
        const answer = await press(jar, path, typed());
        expect(answer.status, `${account} ${path}`).toBe(403);
        expect(answer.body, `${account} ${path}`).not.toContain('second-step');
        expect(answer.body, `${account} ${path}`).not.toContain(REASON);
      }
      expect([...jar.keys()].filter((name) => name.includes('held-form'))).toEqual([]);
    }
    expect(await heldRows()).toHaveLength(0);
  });

  test('two presses at once hold one form, and two reads at once give it to one of them', async () => {
    const { jar } = await pressed();
    const both = await Promise.all([
      press(jar, ROLES_PATH, typed()),
      press(jar, ROLES_PATH, typed()),
    ]);
    expect(both.map((answer) => answer.status)).toEqual([403, 403]);
    expect(await heldRows()).toHaveLength(1);
    const reads = await Promise.all([1, 2, 3].map(() => browse(jar, ROLES_PATH)));
    expect(reads.filter((read) => read.body.includes(REASON))).toHaveLength(1);
    expect(await heldRows()).toHaveLength(0);
  });

  test('is not given once its 15 minutes are over, though the worker has not removed it yet', async () => {
    const { jar } = await pressed();
    await withClient(database.urls.admin, (client) =>
      client.query(
        `update held_form set created_at = created_at - interval '15 minutes',
                              expires_at = expires_at - interval '15 minutes'`,
      ),
    );
    expect(await heldRows()).toHaveLength(1);
    expect((await browse(jar, ROLES_PATH)).status).toBe(303);
    const late = await browse(jar, GIVE);
    expect(late.status).toBe(200);
    expect(late.body).toContain(`action="${ROLES_PATH}"`);
    expect(late.body).not.toContain(REASON);
  });
});
