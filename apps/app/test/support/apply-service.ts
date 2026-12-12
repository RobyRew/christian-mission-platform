/**
 * The service under the tests of applying (docs/slices/P1-12.md, part 3): the build of `apps/app` started as
 * a child process on a migrated database of the file's own, accounts signed in through the session helper's
 * stand-in provider, and the posts of a step and of a file as a browser makes them.
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the service is the
 * build (`node .`): run `npm run build -w @platform/app` before a file that uses this.
 *
 * A form token is refused within 2 seconds of its drawing (decision 16). The tests hold the secret it is
 * signed with, so a post carries the token of the page it was read from with its moment set back
 * (`agedToken`): every other part of the claim stays as the page drew it. The key is made for the account the
 * page was drawn for (ruling 68), so a token is read by trying the key of each account signed in here.
 *
 * Each signed-in browser has a network address of its own in `X-Forwarded-For`, behind the loopback address
 * trusted as a proxy, so that the limit of one test does not reach another. What the tests type, and the
 * address of every redirect, is kept: a file ends by looking for the first in the log and in the second.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { IDENTITY_PATHS } from '@platform/core/identity';
import { type CookieOptions, type RouteContext } from '@robyrew/astro-logto';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';

import {
  adminRow,
  adminRows,
  dayIn,
  insertDefinition,
  type PersonOptions,
  seedPerson,
  standardQuestions,
  type World,
  ZONE,
} from '../../../../packages/apply/test/support.ts';
import { type StepKey } from '../../../../packages/apply/src/steps.ts';
import {
  type FormClaim,
  issueFormToken,
  readFormToken,
} from '../../../../packages/apply/src/token.ts';
import { createKeys, KeyRing, loadMasterKey } from '../../../../packages/db/src/c3/core.ts';
import { createPool, withClient } from '../../../../packages/db/src/client.ts';
import { migratedDatabase } from '../../../../packages/db/test/support/database.ts';
import type { Question } from '../../../../packages/forms/src/definition.ts';
import { createAuth } from '../../src/session.ts';
import { loadSettings } from '../../src/settings.ts';

import {
  actionsOf,
  type Changes,
  type Element,
  entriesOf,
  type Form,
  formsOf,
  parse,
  targetOf,
  valueIn,
} from './apply-page.ts';

const APP_DIRECTORY = fileURLToPath(new URL('../..', import.meta.url));

const SESSION_SECRET = 'an-invented-session-secret-of-the-applying-tests';
const PROVIDER_APP = 'applying-tests-app';
const PROVIDER_SECRET = 'applying-tests-app-secret-0001';

/** The browser's language: never a person's own in these tests, so that a page's language tells whose it is. */
export const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';

/** A day in milliseconds. */
export const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------------------------------------

export interface Instance {
  origin: string;
  child: ChildProcess;
  /** Everything the process wrote to standard output and error. */
  output: () => string;
}

export interface Answer {
  status: number;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  bytes: Buffer;
  body: string;
  page: Element;
}

export function headerOf(answer: Answer, name: string): string {
  const value = answer.headers[name.toLowerCase()];
  return Array.isArray(value) ? value.join(', ') : (value ?? '');
}

/** What the tests typed and where the service sent a browser, for the search at the end of a file. */
export interface Trace {
  typed: Set<string>;
  locations: string[];
}

export interface Service {
  world: World;
  provider: FakeLogto;
  pool: pg.Pool;
  main: Instance;
  /** The secret the keys of the form tokens of every instance are made from (`accountSecret`). */
  formSecret: Uint8Array;
  /** The accounts signed in, whose form tokens `claimOf` reads. */
  accounts: Set<string>;
  /** The directory of the private store. */
  privateDir: string;
  trace: Trace;
  /** The settings of `main`, by which another instance differs in what a test says. */
  settings: Readonly<Record<string, string>>;
  start(changes: Readonly<Record<string, string>>): Promise<Instance>;
  close(): Promise<void>;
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

async function pause(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

async function startInstance(settings: Readonly<Record<string, string>>): Promise<Instance> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${String(port)}`;
  const child = spawn(process.execPath, ['.'], {
    cwd: APP_DIRECTORY,
    env: {
      ...process.env,
      // The runner's own addresses, so that the service inherits none of them.
      DATABASE_ADMIN_URL: '',
      DATABASE_MIGRATOR_URL: '',
      DATABASE_WEB_URL: '',
      DATABASE_WORKER_URL: '',
      DATABASE_BACKUP_URL: '',
      ...settings,
      APP_ORIGIN: origin,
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
    await pause(100);
  }
  child.kill('SIGTERM');
  throw new Error(`app did not answer its probe within 60 seconds:\n${instance.output()}`);
}

async function stopInstance(instance: Instance): Promise<void> {
  if (instance.child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => {
    instance.child.once('exit', () => {
      resolve();
    });
  });
  instance.child.kill('SIGTERM');
  await exited;
}

/** A database, its keys, the provider and one instance of the service with everything applying needs. */
export async function startService(): Promise<Service> {
  if (!existsSync(join(APP_DIRECTORY, 'dist/server.mjs'))) {
    throw new Error('apps/app is not built: run npm run build -w @platform/app before this file');
  }
  const database = await migratedDatabase();
  const keys = {
    C3_MASTER_KEY: randomBytes(32).toString('base64'),
    C3_MASTER_KEY_ID: 'applying-tests-1',
  };
  const master = loadMasterKey(keys);
  await withClient(database.urls.migrator, (client) => createKeys(client, master));
  const ring = await withClient(database.urls.app, (client) => KeyRing.load(client, master));
  const world: World = { database, master, ring, secret: randomBytes(32), staff: '' };
  world.staff = await seedPerson(world, { givenName: 'Staff', source: 'staff' });

  const files = await mkdtemp(join(tmpdir(), 'applying-'));
  // The roots of the stores are there before the service is, as a deployment's volumes are.
  await mkdir(join(files, 'private'));
  await mkdir(join(files, 'public'));
  const provider = await startFakeLogto({ apps: { [PROVIDER_APP]: PROVIDER_SECRET } });
  const formSecret = randomBytes(32);
  const settings: Record<string, string> = {
    ...keys,
    WEB_ORIGIN: 'https://www.example.org',
    ORG_NAME: 'Example Mission',
    APP_SESSION_SECRET: SESSION_SECRET,
    IDP_ENDPOINT: provider.endpoint,
    IDP_APP_ID: PROVIDER_APP,
    IDP_APP_SECRET: PROVIDER_SECRET,
    IDP_WEBHOOK_SIGNING_KEY: 'applying-tests-signing-key-0001',
    IDP_READER_APP_ID: 'applying-tests-reader',
    IDP_READER_APP_SECRET: 'applying-tests-reader-secret-0001',
    APP_TRUSTED_PROXIES: '127.0.0.1',
    APP_SIGNIN_ALLOWED_SUBS: '',
    DATABASE_APP_URL: database.urls.app,
    APP_FORM_SECRET: Buffer.from(formSecret).toString('base64'),
    RATE_COUNTER_SECRET: Buffer.from(world.secret).toString('base64'),
    MAIL_ADDRESS_SECRET: randomBytes(32).toString('base64'),
    FILES_PRIVATE_DIR: join(files, 'private'),
    FILES_PUBLIC_DIR: join(files, 'public'),
  };
  const started: Instance[] = [];
  const start = async (changes: Readonly<Record<string, string>>): Promise<Instance> => {
    const instance = await startInstance({ ...settings, ...changes });
    started.push(instance);
    return instance;
  };
  const pool = createPool(database.urls.app, 2);
  const close = async (): Promise<void> => {
    await Promise.all(started.map(stopInstance));
    await pool.end();
    await provider.close();
    await database.drop();
    await rm(files, { recursive: true, force: true });
  };
  try {
    return {
      world,
      provider,
      pool,
      main: await start({}),
      formSecret,
      accounts: new Set(),
      privateDir: join(files, 'private'),
      trace: { typed: new Set(), locations: [] },
      settings,
      start,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export interface Sent {
  method?: 'GET' | 'POST';
  path: string;
  headers?: Readonly<Record<string, string>>;
  body?: string | Buffer;
  /** Sends the body in pieces, without `Content-Length`. */
  chunked?: boolean;
}

/**
 * One request as a browser asks for a page, with the headers as given; redirects are not followed. A
 * connection the service closes after it has answered, before it read a whole body, is no failure.
 */
export function send(instance: Instance, sent: Sent): Promise<Answer> {
  const body = sent.body === undefined ? undefined : Buffer.from(sent.body);
  return new Promise<Answer>((resolve, reject) => {
    let answered = false;
    const outgoing = httpRequest(
      new URL(sent.path, instance.origin),
      {
        method: sent.method ?? 'GET',
        agent: false,
        headers: {
          accept: 'text/html,application/xhtml+xml',
          'accept-language': BROWSER_LANGUAGE,
          ...(body === undefined || sent.chunked === true
            ? {}
            : { 'content-length': String(body.length) }),
          ...sent.headers,
        },
      },
      (incoming) => {
        answered = true;
        const parts: Buffer[] = [];
        const finish = (): void => {
          const bytes = Buffer.concat(parts);
          const text = bytes.toString('utf8');
          const html = (incoming.headers['content-type'] ?? '').startsWith('text/html');
          resolve({
            status: incoming.statusCode ?? 0,
            headers: incoming.headers,
            bytes,
            body: text,
            page: parse(html ? text : ''),
          });
        };
        incoming.on('data', (chunk: Buffer) => parts.push(chunk));
        incoming.on('end', finish);
        incoming.on('error', finish);
      },
    );
    outgoing.on('error', (error) => {
      if (!answered) reject(error);
    });
    if (body !== undefined) outgoing.write(body);
    outgoing.end();
  });
}

// ---------------------------------------------------------------------------------------------------------
// Accounts and browsers
// ---------------------------------------------------------------------------------------------------------

/** A browser signed in as one account, at an address of its own. */
export interface Browser {
  sub: string;
  /** The address the provider says is verified; `undefined` for an account without one. */
  email: string | undefined;
  cookie: string;
  address: string;
}

let browsers = 0;

/** An address of the range kept for tests between networks (RFC 2544), new at each call. */
export function newClientAddress(): string {
  browsers += 1;
  return `198.18.${String(Math.floor(browsers / 250))}.${String((browsers % 250) + 1)}`;
}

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

/** A new account signed in: with an address the provider says is verified unless `email` is null. */
export async function newBrowser(
  service: Service,
  options: { email?: string | null } = {},
): Promise<Browser> {
  const id = randomBytes(6).toString('hex');
  const sub = `account-${id}`;
  const email =
    options.email === undefined ? `applicant.${id}@example.org` : (options.email ?? undefined);
  service.provider.addUser({
    id: sub,
    username: `example_${id}`,
    primaryEmail: email ?? null,
  });
  return signInAs(service, sub, email);
}

/**
 * A browser of the account `sub`, signed in now at an address of its own: the session carries what the provider
 * says of the account at this moment, `email` being the address it says is verified.
 */
export async function signInAs(
  service: Service,
  sub: string,
  email: string | undefined,
): Promise<Browser> {
  const { origin } = service.main;
  const auth = createAuth(loadSettings({ ...service.settings, APP_ORIGIN: origin }), service.pool);
  const jar = new Map<string, string>();
  const start = await auth.signIn(contextFor(`${origin}${IDENTITY_PATHS.signIn}`, jar));
  const authorization = start.headers.get('location') ?? '';
  await auth.callback(contextFor(service.provider.authorize(authorization, sub), jar));
  const value = jar.get(auth.cookieName);
  if (value === undefined) throw new Error('the sign-in left no session cookie');
  if (email !== undefined) service.trace.typed.add(email);
  service.accounts.add(sub);
  return { sub, email, cookie: `${auth.cookieName}=${value}`, address: newClientAddress() };
}

/** A signed-in account already linked to a person, with their verified address. */
export async function newApplicant(
  service: Service,
  options: PersonOptions = {},
): Promise<{ browser: Browser; person: string }> {
  const browser = await newBrowser(service);
  const person = await seedPerson(service.world, {
    accountSub: browser.sub,
    ...(browser.email === undefined ? {} : { email: browser.email }),
    ...options,
  });
  return { browser, person };
}

// ---------------------------------------------------------------------------------------------------------
// Asking for a page, and posting one of its forms
// ---------------------------------------------------------------------------------------------------------

export interface Asked {
  instance?: Instance;
  headers?: Readonly<Record<string, string>>;
  /** Another network address than the browser's own. */
  address?: string;
}

function headersOf(browser: Browser, asked: Asked): Record<string, string> {
  return {
    cookie: browser.cookie,
    'x-forwarded-for': asked.address ?? browser.address,
    ...asked.headers,
  };
}

export function open(
  service: Service,
  browser: Browser,
  path: string,
  asked: Asked = {},
): Promise<Answer> {
  return send(asked.instance ?? service.main, { path, headers: headersOf(browser, asked) });
}

export interface Posted extends Asked {
  type?: string;
  chunked?: boolean;
}

/** A post of `body` from the service's own origin. */
export async function post(
  service: Service,
  browser: Browser,
  path: string,
  body: string | Buffer,
  posted: Posted = {},
): Promise<Answer> {
  const instance = posted.instance ?? service.main;
  const answer = await send(instance, {
    method: 'POST',
    path,
    headers: {
      origin: instance.origin,
      'content-type': posted.type ?? 'application/x-www-form-urlencoded',
      ...headersOf(browser, posted),
    },
    body,
    ...(posted.chunked === true ? { chunked: true } : {}),
  });
  const location = headerOf(answer, 'location');
  if (location !== '') service.trace.locations.push(location);
  return answer;
}

/** The key the service signs the form tokens of the account `sub` with (ruling 68). */
export function accountSecret(service: Service, sub: string): Uint8Array {
  return new Uint8Array(
    createHmac('sha256', service.formSecret).update(`apply-form-account\n${sub}`, 'utf8').digest(),
  );
}

/** The claim of a form token of this service, whatever its age, and the account it was signed for. */
function signedClaim(service: Service, token: string): { claim: FormClaim; sub: string } {
  // The latest account first: a test reads the pages of the browsers it has just signed in.
  for (const sub of [...service.accounts].reverse()) {
    const secret = accountSecret(service, sub);
    for (const ahead of [0, 5_000]) {
      const read = readFormToken(secret, token, Date.now() + ahead);
      if (read.ok) return { claim: read.claim, sub };
    }
  }
  throw new Error('The page drew no form token that the key of an account signed in here reads');
}

/** The claim of a form token of this service, whatever its age. */
export function claimOf(service: Service, token: string): FormClaim {
  return signedClaim(service, token).claim;
}

/**
 * The same claim as the page's token for the same account, its moment set back: 10 seconds unless told, with
 * `changes` in it.
 */
export function agedToken(
  service: Service,
  token: string,
  changes: Partial<FormClaim> & { age?: number } = {},
): string {
  const { age = 10_000, ...others } = changes;
  const { claim, sub } = signedClaim(service, token);
  return issueFormToken(accountSecret(service, sub), {
    ...claim,
    ...others,
    at: others.at ?? Date.now() - age,
  });
}

const STEP_ACTIONS = ['next', 'back', 'leave'];

/**
 * The form of the step a page draws, or `undefined` when it draws none: the form that holds a token and a
 * button of a step (ruling 43). The form of a question's file holds a token and none of these buttons.
 */
export function stepForm(page: Element): Form | undefined {
  return formsOf(page).find(
    (form) =>
      valueIn(form, 'token') !== undefined &&
      actionsOf(form).some((action) => STEP_ACTIONS.includes(action)),
  );
}

/** The form of the step a page draws; fails with what the page says when it draws none. */
export function theStepForm(answer: Answer): Form {
  const form = stepForm(answer.page);
  if (form === undefined) {
    throw new Error(
      `The page (${String(answer.status)}) draws no form of a step: ${answer.body.slice(0, 200)}`,
    );
  }
  return form;
}

/** The step a page draws, as its token names it. */
export function drawnStep(service: Service, answer: Answer): StepKey {
  return claimOf(service, valueIn(theStepForm(answer), 'token') ?? '').step;
}

/** Keeps what a test types that a log could be searched for: a text with a space or an `@`. */
function keepTyped(trace: Trace, changes: Changes): void {
  for (const [name, value] of Object.entries(changes)) {
    if (['token', 'expected', 'action'].includes(name) || value === null) continue;
    for (const each of typeof value === 'string' ? [value] : value) {
      if (/\S[\s@]\S/.test(each) && each.length < 400) trace.typed.add(each);
    }
  }
}

/** The address of a season's page, at a step when one is named. */
export function seasonPath(slug: string, step?: string): string {
  return `/apply/${slug}${step === undefined ? '' : `?step=${step}`}`;
}

/**
 * Posts the step drawn on `drawn`, the page read at `path`, with the button `action`: every field as the
 * page drew it, `changes` in their place, and the page's token with its moment set back unless `changes`
 * holds one.
 */
export async function postStep(
  service: Service,
  browser: Browser,
  drawn: { answer: Answer; path: string },
  action: 'next' | 'back' | 'leave',
  changes: Changes = {},
  posted: Posted = {},
): Promise<Answer> {
  const form = theStepForm(drawn.answer);
  keepTyped(service.trace, changes);
  const token = agedToken(service, valueIn(form, 'token') ?? '');
  const body = new URLSearchParams(entriesOf(form, action, { token, ...changes }));
  return post(service, browser, targetOf(form, drawn.path), body.toString(), posted);
}

/** Opens a step and posts it: `postStep` on the page as it is drawn now. */
export async function fillStep(
  service: Service,
  browser: Browser,
  path: string,
  action: 'next' | 'back' | 'leave',
  changes: Changes = {},
): Promise<Answer> {
  const answer = await open(service, browser, path);
  return postStep(service, browser, { answer, path }, action, changes);
}

/** Where a 303 leads, as the path and the query a browser asks for next. */
export function locationOf(answer: Answer): URL {
  return new URL(headerOf(answer, 'location'), 'http://app.invalid');
}

// ---------------------------------------------------------------------------------------------------------
// Seasons and rows
// ---------------------------------------------------------------------------------------------------------

export interface TestSeason {
  id: string;
  slug: string;
  startsOn: string;
  opensOn: string;
  closesOn: string;
  definition: string;
}

/**
 * A season put in through the superuser with version 1 of its questions published. Left out: registration
 * open from 10 days ago to 10 days ahead, the season starting in 60 days.
 */
export async function newSeason(
  world: World,
  options: {
    state?: string;
    opens?: number;
    closes?: number;
    questions?: Question[];
  } = {},
): Promise<TestSeason> {
  const slug = `example-${randomBytes(6).toString('hex')}`;
  const opensOn = await dayIn(world, ZONE, options.opens ?? -10);
  const closesOn = await dayIn(world, ZONE, options.closes ?? 10);
  const startsOn = await dayIn(world, ZONE, 60);
  const row = await adminRow<{ id: string }>(
    world,
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on,
                         registration_closes_on, starts_on, ends_on)
     values ($1, $2::jsonb, 'mission', $3, $4, $5::date, $6::date, $7::date, $7::date + 10)
     returning id::text as id`,
    [
      slug,
      JSON.stringify({ en: 'Example Season', ro: 'Sezonul Exemplu', es: 'Temporada Ejemplo' }),
      ZONE,
      options.state ?? 'registration_open',
      opensOn,
      closesOn,
      startsOn,
    ],
  );
  const definition = await insertDefinition(
    world,
    row.id,
    1,
    options.questions ?? standardQuestions(),
  );
  return { id: row.id, slug, startsOn, opensOn, closesOn, definition };
}

export interface StoredRow extends Record<string, unknown> {
  id: string;
  person: string;
  status: string;
  version: number;
  step: string | null;
  minor: boolean;
  definition: string;
  core: Record<string, unknown>;
  extra: Record<string, unknown>;
}

/** The applications of a season as the superuser reads them. */
export function applicationsOf(world: World, season: string): Promise<StoredRow[]> {
  return adminRows<StoredRow>(
    world,
    `select id::text as id, person_id::text as person, status, version, step, minor,
            form_definition_id::text as definition, core, extra
       from application where season_id = $1 order by created_at, id`,
    [season],
  );
}

/** One application as the superuser reads it. */
export function applicationRow(world: World, id: string): Promise<StoredRow> {
  return adminRow<StoredRow>(
    world,
    `select id::text as id, person_id::text as person, status, version, step, minor,
            form_definition_id::text as definition, core, extra
       from application where id = $1`,
    [id],
  );
}

/** The lines of a log that hold each of `needles`, plain or as an address writes them. */
export function foundIn(text: string, needles: Iterable<string>): string[] {
  const found: string[] = [];
  for (const needle of needles) {
    const encoded = encodeURIComponent(needle);
    const spellings = [
      needle,
      JSON.stringify(needle).slice(1, -1),
      encoded,
      encoded.replaceAll('%20', '+'),
    ];
    if (spellings.some((spelling) => text.includes(spelling))) found.push(needle);
  }
  return found;
}
