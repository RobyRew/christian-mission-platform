/**
 * What application.integration.test.ts and refused.integration.test.ts share (docs/slices/P1-12.md, part 3):
 * a migrated database of the file's own with a key of every kind, the built service (`node .`) started on it
 * with the settings of ruling 53, the stand-ins of the identity provider and of its list of second factors,
 * accounts that sign in through `app`'s own `createAuth`, seasons in the states a test needs, and a
 * browser's part: requests with a session, a language and a network address of their own.
 *
 * The applications are filled by the services of packages/apply, as that package's own tests fill them
 * (packages/apply/test/support.ts), with the key ring, the counters' secret and the address key the service
 * is started with: what one side seals, the other opens. Every person and value is invented.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer, request as httpRequest, type Server } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type CookieOptions, type RouteContext } from '@robyrew/astro-logto';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { expect } from 'vitest';

import {
  ADDRESS_SECRET,
  adminRow,
  asAdmin,
  dayIn,
  insertDefinition,
  seedPerson,
  standardQuestions,
  type World,
} from '../../../../packages/apply/test/support.ts';
import { IDENTITY_PATHS } from '../../../../packages/core/src/identity.ts';
import { createKeys, KeyRing, loadMasterKey } from '../../../../packages/db/src/c3/core.ts';
import { createPool, withClient } from '../../../../packages/db/src/client.ts';
import { withContext } from '../../../../packages/db/src/context.ts';
import { migratedDatabase } from '../../../../packages/db/test/support/database.ts';
import type { Question } from '../../../../packages/forms/src/definition.ts';
import { siteDateLocale } from '../../../../packages/i18n/src/dates.ts';
import type { Locale } from '../../../../packages/i18n/src/index.ts';
import { createAuth } from '../../src/session.ts';
import { loadSettings } from '../../src/settings.ts';

export const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('../..', import.meta.url));

/** The origin of the public site the service is told of: invented. */
export const WEB_ORIGIN = 'https://www.example.org';

const APP_ID = 'application-test-app';
const APP_SECRET = 'application-test-app-secret-0001';

/** What the stand-in of the provider's Management API answers for an account. */
export type Factors = 'none' | 'totp' | 'fault';

export interface AppWorld extends World {
  app: Instance;
  provider: FakeLogto;
  /**
   * The key the form tokens of each account signed in here are signed with, under its `sub`: made from
   * `APP_FORM_SECRET` (ruling 68), so that a test can age a token it read from a page.
   */
  formKeys: Map<string, Uint8Array>;
  formSecret: Uint8Array;
  /** The second factors of an account; `none` for one a test does not name. */
  factors: Map<string, Factors>;
  settings: Record<string, string>;
  pool: pg.Pool;
  /** The directory whose `private` and `public` are the stores of every instance. */
  files: string;
  /** Another instance of the service, whose settings differ in `changes`; stopped with the rest. */
  start(changes: Record<string, string>): Promise<Instance>;
  /** Stops the service and the stand-ins, and drops the database. */
  close(): Promise<void>;
}

export interface Instance {
  origin: string;
  child: ChildProcess;
  /** Everything the service wrote out. */
  output: () => string;
}

// ---------------------------------------------------------------------------------------------------------
// The service and the stand-ins
// ---------------------------------------------------------------------------------------------------------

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

function closed(server: Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

/** Answers the two requests of apps/app/src/factors.ts: the reader's token, and an account's factors. */
function startFactors(port: number, factors: ReadonlyMap<string, Factors>): Promise<Server> {
  const server = createHttpServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://stand-in.invalid').pathname;
    const reply = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    request.resume();
    request.on('end', () => {
      if (request.method === 'POST' && path === '/oidc/token') {
        reply(200, { access_token: 'application-test-token', expires_in: 3600 });
        return;
      }
      const account = /^\/api\/users\/([^/]+)\/mfa-verifications$/.exec(path)?.[1];
      if (request.method === 'GET' && account !== undefined) {
        const held = factors.get(decodeURIComponent(account)) ?? 'none';
        if (held === 'fault') reply(500, { code: 'stand-in.fault' });
        else
          reply(
            200,
            held === 'totp' ? [{ type: 'Totp', createdAt: '2020-01-01T00:00:00.000Z' }] : [],
          );
        return;
      }
      reply(404, { code: 'guard.not_found' });
    });
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      resolve(server);
    });
  });
}

async function startApp(
  port: number,
  settings: Record<string, string>,
  files: string,
): Promise<Instance> {
  const origin = settings['APP_ORIGIN'] ?? '';
  const child = spawn(process.execPath, ['.'], {
    cwd: APP_DIRECTORY,
    env: {
      ...process.env,
      DATABASE_ADMIN_URL: '',
      DATABASE_MIGRATOR_URL: '',
      DATABASE_WEB_URL: '',
      DATABASE_WORKER_URL: '',
      DATABASE_BACKUP_URL: '',
      APP_SIGNIN_ALLOWED_SUBS: '',
      ...settings,
      FILES_PRIVATE_DIR: join(files, 'private'),
      FILES_PUBLIC_DIR: join(files, 'public'),
      HOST: '127.0.0.1',
      PORT: String(port),
    },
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
      if ((await send(instance, { path: '/healthz' })).status === 200) return instance;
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

async function stopApp(instance: Instance): Promise<void> {
  if (instance.child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => {
    instance.child.once('exit', () => {
      resolve();
    });
  });
  instance.child.kill('SIGTERM');
  await exited;
}

/** The database, the keys, the stand-ins and the service, on free ports of this machine. */
export async function startWorld(): Promise<AppWorld> {
  const database = await migratedDatabase();
  const masterKey = randomBytes(32).toString('base64');
  const keys = { C3_MASTER_KEY: masterKey, C3_MASTER_KEY_ID: 'application-test-1' };
  const master = loadMasterKey(keys);
  await withClient(database.urls.migrator, (client) => createKeys(client, master));
  const ring = await withClient(database.urls.app, (client) => KeyRing.load(client, master));
  const world: World = { database, master, ring, secret: randomBytes(32), staff: '' };
  world.staff = await seedPerson(world, { givenName: 'Staff', source: 'staff' });

  const provider = await startFakeLogto({ apps: { [APP_ID]: APP_SECRET }, users: [] });
  const factors = new Map<string, Factors>();
  const factorsPort = await freePort();
  const factorsServer = await startFactors(factorsPort, factors);
  const files = await mkdtemp(join(tmpdir(), 'application-test-'));
  // The stores take directories that are there, as a deployment gives them.
  for (const store of ['private', 'public']) await mkdir(join(files, store));
  const formSecret = randomBytes(32);
  const port = await freePort();
  const settings: Record<string, string> = {
    APP_ORIGIN: `http://127.0.0.1:${String(port)}`,
    WEB_ORIGIN,
    ORG_NAME: 'Example Mission',
    APP_SESSION_SECRET: 'an-invented-session-secret-of-the-application-test',
    IDP_ENDPOINT: provider.endpoint,
    IDP_APP_ID: APP_ID,
    IDP_APP_SECRET: APP_SECRET,
    IDP_WEBHOOK_SIGNING_KEY: 'application-test-signing-key-0001',
    IDP_READER_APP_ID: 'application-test-reader',
    IDP_READER_APP_SECRET: 'application-test-reader-secret-0001',
    IDP_MANAGEMENT_RESOURCE: 'https://id.example.org/api',
    IDP_MANAGEMENT_ENDPOINT: `http://127.0.0.1:${String(factorsPort)}`,
    DATABASE_APP_URL: database.urls.app,
    APP_TRUSTED_PROXIES: '127.0.0.1',
    APP_FORM_SECRET: formSecret.toString('base64'),
    RATE_COUNTER_SECRET: Buffer.from(world.secret).toString('base64'),
    MAIL_ADDRESS_SECRET: Buffer.from(ADDRESS_SECRET).toString('base64'),
    ...keys,
  };
  const pool = createPool(database.urls.app, 2);
  const app = await startApp(port, settings, files);
  const others: Instance[] = [];
  return {
    ...world,
    app,
    provider,
    formKeys: new Map(),
    formSecret,
    factors,
    settings,
    pool,
    files,
    async start(changes) {
      const free = await freePort();
      const origin = `http://127.0.0.1:${String(free)}`;
      const instance = await startApp(free, { ...settings, APP_ORIGIN: origin, ...changes }, files);
      others.push(instance);
      return instance;
    },
    async close() {
      await Promise.all([app, ...others].map(stopApp));
      await pool.end();
      await provider.close();
      await closed(factorsServer);
      await database.drop();
      await rm(files, { recursive: true, force: true });
    },
  };
}

// ---------------------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------------------

export interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export interface Sent {
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
}

/** One request through node:http, with the headers as given; a redirect is not followed. */
export function send(instance: Instance, sent: Sent): Promise<Answer> {
  const url = new URL(sent.path, instance.origin);
  const body = typeof sent.body === 'string' ? Buffer.from(sent.body, 'utf8') : sent.body;
  return new Promise<Answer>((resolve, reject) => {
    const outgoing = httpRequest(
      url,
      {
        method: sent.method ?? 'GET',
        headers: {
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

export function headerOf(answer: Answer, name: string): string {
  const value = answer.headers[name.toLowerCase()];
  return Array.isArray(value) ? value.join(', ') : (value ?? '');
}

/** Where a redirect leads, as a path with its query. */
export function locationOf(answer: Answer, instance: Instance): string {
  const given = headerOf(answer, 'location');
  if (given === '') return '';
  const url = new URL(given, instance.origin);
  return url.origin === instance.origin ? `${url.pathname}${url.search}` : url.href;
}

/** What a browser asks a page for. */
export const ACCEPT_HTML = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';

// ---------------------------------------------------------------------------------------------------------
// Accounts and their browsers
// ---------------------------------------------------------------------------------------------------------

/** The part of a route's context the session helper reads, over a jar of cookies. */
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

/** The `Cookie` header of a browser that signed in as the account `sub`. */
export async function signIn(world: AppWorld, sub: string): Promise<string> {
  const auth = createAuth(loadSettings(world.settings), world.pool);
  const jar = new Map<string, string>();
  const start = await auth.signIn(contextFor(`${world.app.origin}${IDENTITY_PATHS.signIn}`, jar));
  const authorization = start.headers.get('location') ?? '';
  const done = await auth.callback(contextFor(world.provider.authorize(authorization, sub), jar));
  expect(done.headers.get('location') ?? '').not.toContain('auth_error');
  const value = jar.get(auth.cookieName);
  if (value === undefined) throw new Error('the sign-in left no session cookie');
  world.formKeys.set(sub, formKeyOf(world.formSecret, sub));
  return `${auth.cookieName}=${value}`;
}

/**
 * The random value of the browser cookie every browser of these tests holds (docs/slices/P1-19.md, rule 4), so
 * that a test knows the key a form's token is signed with. The service keeps a value it is given.
 */
export const BROWSER_VALUE = randomBytes(32).toString('base64url');

/** The key of the form tokens of the account `sub`, none for nobody's, in a browser of that value. */
export function formKeyOf(secret: Uint8Array, sub = '', value = BROWSER_VALUE): Uint8Array {
  return new Uint8Array(
    createHmac('sha256', secret).update(`apply-form-account\n${sub}\n${value}`, 'utf8').digest(),
  );
}

let browsers = 0;

/** A browser: a session, or none, with a network address of its own, so that no test uses another's limit. */
export interface Browser {
  get(path: string, headers?: Record<string, string>): Promise<Answer>;
  post(path: string, body: URLSearchParams, headers?: Record<string, string>): Promise<Answer>;
}

export function browser(world: AppWorld, cookie?: string): Browser {
  browsers += 1;
  const address = `198.51.${String(100 + Math.floor(browsers / 250))}.${String((browsers % 250) + 1)}`;
  const common = {
    accept: ACCEPT_HTML,
    'accept-language': 'en-GB,en;q=0.9',
    'x-forwarded-for': address,
    cookie: [`applicant-browser=${BROWSER_VALUE}`, ...(cookie === undefined ? [] : [cookie])].join(
      '; ',
    ),
  };
  return {
    get: (path, headers = {}) => send(world.app, { path, headers: { ...common, ...headers } }),
    post: (path, body, headers = {}) =>
      send(world.app, {
        method: 'POST',
        path,
        headers: {
          ...common,
          origin: world.app.origin,
          'content-type': 'application/x-www-form-urlencoded',
          ...headers,
        },
        body: body.toString(),
      }),
  };
}

export interface Account extends Browser {
  sub: string;
  handle: string;
  email: string;
}

export interface Member extends Account {
  person: string;
}

/** An account of the provider with no person behind it, signed in; without an email when `verified` is false. */
export async function account(
  world: AppWorld,
  options: { verified?: boolean } = {},
): Promise<Account> {
  const sub = `user-${randomBytes(6).toString('hex')}`;
  const handle = `example_${randomBytes(4).toString('hex')}`;
  const email = `${handle}@example.org`;
  world.provider.addUser({
    id: sub,
    username: handle,
    ...(options.verified === false ? {} : { primaryEmail: email }),
  });
  return { sub, handle, email, ...browser(world, await signIn(world, sub)) };
}

/** An account linked to a person with the account's address verified, signed in. */
export async function member(
  world: AppWorld,
  options: { givenName?: string; locale?: Locale } = {},
): Promise<Member> {
  const made = await account(world);
  const person = await seedPerson(world, {
    accountSub: made.sub,
    email: made.email,
    verified: true,
    locale: options.locale ?? 'en',
    ...(options.givenName === undefined ? {} : { givenName: options.givenName }),
  });
  return { ...made, person };
}

// ---------------------------------------------------------------------------------------------------------
// Seasons
// ---------------------------------------------------------------------------------------------------------

export interface SeasonDates {
  opensOn: string;
  closesOn: string;
  trainingDay: string | null;
  startsOn: string;
  endsOn: string;
  evaluationDay: string | null;
}

export interface TestSeason extends SeasonDates {
  id: string;
  slug: string;
  name: string;
  definition: string;
}

/**
 * A season put in through the superuser, with version 1 of its questions published. Left out: registration
 * open from 10 days ago to 10 days ahead, the training day in 40 days, the mission in 60 for 10 days, the
 * evaluation day in 80.
 */
export async function season(
  world: World,
  options: Partial<SeasonDates> & {
    name?: Record<string, string>;
    state?: 'draft' | 'announced' | 'registration_open' | 'preparation';
    zone?: string;
    questions?: Question[];
  } = {},
): Promise<TestSeason> {
  const zone = options.zone ?? 'Europe/Bucharest';
  const mark = randomBytes(4).toString('hex');
  const slug = `example-${mark}`;
  const name = options.name ?? { en: `Example season ${mark}`, ro: `Sezonul exemplu ${mark}` };
  const day = (given: string | undefined, offset: number): Promise<string> | string =>
    given ?? dayIn(world, zone, offset);
  const dates: SeasonDates = {
    opensOn: await day(options.opensOn, -10),
    closesOn: await day(options.closesOn, 10),
    trainingDay:
      options.trainingDay === undefined ? await dayIn(world, zone, 40) : options.trainingDay,
    startsOn: await day(options.startsOn, 60),
    endsOn: await day(options.endsOn, 70),
    evaluationDay:
      options.evaluationDay === undefined ? await dayIn(world, zone, 80) : options.evaluationDay,
  };
  const row = await adminRow<{ id: string }>(
    world,
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         training_day, starts_on, ends_on, evaluation_day)
     values ($1, $2::jsonb, 'mission', $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
    [
      slug,
      JSON.stringify(name),
      zone,
      options.state ?? 'registration_open',
      dates.opensOn,
      dates.closesOn,
      dates.trainingDay,
      dates.startsOn,
      dates.endsOn,
      dates.evaluationDay,
    ],
  );
  const definition = await insertDefinition(
    world,
    row.id,
    1,
    options.questions ?? standardQuestions(),
  );
  return { id: row.id, slug, name: name['en'] ?? '', definition, ...dates };
}

/** Changes seasons as staff with `seasons.manage` for the organisation would, the version raised by one. */
async function changeSeasons(
  world: World,
  set: string,
  where: string,
  values: unknown[] = [],
): Promise<void> {
  await asAdmin(world, (client) =>
    withContext(
      client,
      {
        actor: {
          person: world.staff,
          purpose: 'seasons.manage',
          permissions: ['seasons.manage'],
          regions: [],
          seasons: [],
          teams: [],
        },
      },
      (inner) =>
        inner.query(`update season set ${set}, version = version + 1 where ${where}`, values),
    ),
  );
}

/** Ends the registration of one season yesterday, or of every season when none is named. */
export async function closeRegistration(world: World, one?: string): Promise<void> {
  const yesterday = '(now() at time zone time_zone)::date - 1';
  await changeSeasons(
    world,
    `registration_opens_on = least(registration_opens_on, ${yesterday}), registration_closes_on = ${yesterday}`,
    one === undefined ? 'true' : 'id = $1',
    one === undefined ? [] : [one],
  );
}

// ---------------------------------------------------------------------------------------------------------
// Days as a page writes them
// ---------------------------------------------------------------------------------------------------------

/** The long and the medium form of a day in a language, which are the forms the pages of `app` use. */
function formsOfDay(day: string, locale: Locale): string[] {
  const instant = new Date(`${day}T00:00:00Z`);
  return (['full', 'long', 'medium'] as const).map((dateStyle) =>
    new Intl.DateTimeFormat(siteDateLocale(locale), { dateStyle, timeZone: 'UTC' }).format(instant),
  );
}

/** Whether `text` names the day `YYYY-MM-DD` in the language's long or medium form. */
export function saysDay(text: string, day: string, locale: Locale = 'en'): boolean {
  return formsOfDay(day, locale).some((form) => text.includes(form));
}
