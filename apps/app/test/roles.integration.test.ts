/**
 * Acceptance tests 23, 24 and 39 of docs/slices/P1-02.md (part 2; rulings 15, 17, 20 and 25) over HTTP
 * against the built service, on a migrated and seeded database of the file's own.
 *
 * - Test 23: the routes of the roles screen and `/account/second-factor` as people who stand for the
 *   personas of the access harness, with the outcome `expectedAccess` gives for `roles.assign` at each
 *   target; a staff role without a second factor is refused on the roles screen and reaches
 *   `/account/second-factor`.
 * - Test 24: a grant, a change of an end and a revocation from a session without a recent sign-in are
 *   refused by the guard with `recent-sign-in` and write nothing: no assignment, no audit entry, no email in
 *   the outbox, no lookup at the provider. The same posts after a step-up go through.
 * - Test 39: the lookup by email: exact, not case-sensitive, more than one account as not found, a part of
 *   one account's address as not found (the lead's ruling 28 after the review of part 2), the limit of a
 *   granter's lookups, and no email in a log line of the service or in an address it answers with. A grant
 *   whose factor list is refused, cannot be read or does not answer in time is stored waiting (ruling 30);
 *   a `role.waiting` that cannot be queued is logged by its name and code only (ruling 33).
 * - The open invitations (migrations/0074_invitation_resend.sql): the list by masked address, its forms
 *   after a step-up only; a cancel and a resend without a recent sign-in or from another origin answered as
 *   a grant is and writing nothing; a cancelled or resent link answering as a bad token; a resend to another
 *   address, or within five minutes, refused.
 * - A grant to an address whose account is a suspended person's
 *   (packages/db/migrations/0078_address_by_link.sql), or to the address of a suspended person who has no account
 *   (0080_loose_ends.sql), is refused by name and mails nothing; so is a resend to the latter. The screen's
 *   action is called from its source, not over HTTP.
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * Every person signs in through the session helper's stand-in provider, which runs in this process, with
 * `app`'s own `createAuth` on the same database and session secret: the cookie it leaves is the one the
 * service reads. An ordinary sign-in skips the second factor (`skipMfaOnSignIn`), so its session is of a
 * first factor; the guard then asks the factor list of a stand-in of the provider's Management API
 * (`IDP_MANAGEMENT_ENDPOINT`). A step-up asks for the class `mfa` and a new authentication, as the step-up
 * route does (src/pages/auth/step-up.ts). The stand-in of the Management API also answers the search by
 * email; it matches a part of an address without case whatever the mode asked, so that holding a lookup to
 * the exact address is the service's own work. For the accounts a case names, the factor list is refused,
 * answered in another shape, or not answered within the lookup's deadline. Every value is invented.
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
import { type FakeLogto, type FakeUser, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { handleInvite, type InviteState } from '../src/components/invite/handle.ts';
import { act, type ActionDone, invitationKey } from '../src/components/roles/actions.ts';
import type { Screen } from '../src/components/roles/paths.ts';
import { refusalOf as screenRefusalOf } from '../src/components/roles/refusal.ts';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { ROLES, type RoleKey } from '../../../packages/core/src/access/catalogue.ts';
import { expectedAccess, type Persona } from '../../../packages/core/src/access/harness.ts';
import { ORGANISATION, type Scope, type Target } from '../../../packages/core/src/access/scopes.ts';
import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { en } from '../../../packages/i18n/src/messages/en.ts';
import { loadActor } from '../../../packages/db/src/actor.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { createInvitation } from '../../../packages/db/src/invitations.ts';
import { SEED_ASSIGNMENTS, SEED_PEOPLE, SEED_SEASONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { createAuth } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';
import { createLogger } from '../../../packages/core/src/log.ts';

const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

/** Invented credentials of this file. */
const APP_ID = 'roles-screen-app';
const APP_SECRET = 'roles-screen-app-secret-0001';
const READER_ID = 'roles-screen-reader';
const READER_SECRET = 'roles-screen-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-roles-screen-test';
const WEB_ORIGIN = 'https://www.example.org';

const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';

const [SEASON_A_ROW, SEASON_B_ROW] = SEED_SEASONS;
if (SEASON_A_ROW === undefined || SEASON_B_ROW === undefined)
  throw new Error('The seed has not two seasons');
const SEASON_A = SEASON_A_ROW.id;
const SEASON_B = SEASON_B_ROW.id;

function seedPerson(account: string): string {
  const found = SEED_PEOPLE.find((person) => person.accountSub === account);
  if (found === undefined) throw new Error(`The seed has no person for the account ${account}`);
  return found.id;
}

const ANA = seedPerson('user-ana');
const SAM = seedPerson('user-sam');
/** Dan, the seed's Director, who has no account in the seed: this file gives him one. */
const DAN = SEED_PEOPLE.find((person) => person.givenName === 'Dan')?.id ?? '';
const DAN_DIRECTOR =
  SEED_ASSIGNMENTS.find((row) => row.personId === DAN && row.role === 'director')?.id ?? '';
const SAM_COORDINATOR =
  SEED_ASSIGNMENTS.find((row) => row.personId === SAM && row.role === 'coordinator')?.id ?? '';
if (DAN === '' || DAN_DIRECTOR === '' || SAM_COORDINATOR === '') {
  throw new Error('The seed has not the Director and the Coordinator this file expects');
}

// ---------------------------------------------------------------------------------------------------------
// The people
// ---------------------------------------------------------------------------------------------------------

/**
 * Someone who signs in: their account at the provider, the email it signs in with, whether it has a second
 * factor, and the person and the one role the platform holds for them. `role` absent: no role. `person`
 * absent: an account linked to no person.
 */
interface Someone {
  name: string;
  account: string;
  email: string;
  factor: boolean;
  person?: string;
  role?: RoleKey;
  scope?: Scope;
  /** Written by this file (the seed writes the others). */
  inserted?: boolean;
}

const ORG: Scope = { type: 'org' };

const PEOPLE: readonly Someone[] = [
  {
    name: 'system admin',
    account: 'user-ana',
    email: 'ana@example.org',
    factor: true,
    person: ANA,
    role: 'system_admin',
    scope: ORG,
  },
  {
    name: 'director',
    account: 'user-dan',
    email: 'dan@example.org',
    factor: true,
    person: DAN,
    role: 'director',
    scope: ORG,
  },
  {
    name: 'coordinator of season A',
    account: 'user-sam',
    email: 'sam@example.org',
    factor: true,
    person: SAM,
    role: 'coordinator',
    scope: { type: 'season', id: SEASON_A },
  },
  {
    name: 'coordinator of season B',
    account: 'user-bea',
    email: 'bea@example.org',
    factor: true,
    person: '5eed0009-0000-4000-8000-000000000001',
    role: 'coordinator',
    scope: { type: 'season', id: SEASON_B },
    inserted: true,
  },
  {
    name: 'editor',
    account: 'user-eli',
    email: 'eli@example.org',
    factor: true,
    person: '5eed0009-0000-4000-8000-000000000002',
    role: 'editor',
    scope: ORG,
    inserted: true,
  },
  {
    name: 'treasurer of the organisation',
    account: 'user-tom',
    email: 'tom@example.org',
    factor: true,
    person: '5eed0009-0000-4000-8000-000000000003',
    role: 'treasurer',
    scope: ORG,
    inserted: true,
  },
  {
    name: 'missionary of season A',
    account: 'user-mia',
    email: 'mia@example.org',
    factor: false,
    person: '5eed0009-0000-4000-8000-000000000004',
    role: 'missionary',
    scope: { type: 'season', id: SEASON_A },
    inserted: true,
  },
  {
    name: 'coordinator without a second factor',
    account: 'user-noa',
    email: 'noa@example.org',
    factor: false,
    person: '5eed0009-0000-4000-8000-000000000005',
    role: 'coordinator',
    scope: ORG,
    inserted: true,
  },
  {
    name: 'account without a role',
    account: 'user-ola',
    email: 'ola@example.org',
    factor: false,
    person: '5eed0009-0000-4000-8000-000000000006',
    inserted: true,
  },
  {
    name: 'account without a person',
    account: 'user-ghost',
    email: 'ghost@example.org',
    factor: true,
  },
];

/** People granted to: an account with a second factor, one without, and two accounts that share an address. */
const TIA: Someone = {
  name: 'Tia',
  account: 'user-tia',
  email: 'tia@example.org',
  factor: true,
  person: '5eed0009-0000-4000-8000-000000000011',
  inserted: true,
};
const UNA: Someone = {
  name: 'Una',
  account: 'user-una',
  email: 'una@example.org',
  factor: false,
  person: '5eed0009-0000-4000-8000-000000000012',
  inserted: true,
};
/** Fay has a factor, but the stand-in's factor list of her account fails as a case of ruling 30 sets it. */
const FAY: Someone = {
  name: 'Fay',
  account: 'user-fay',
  email: 'fay@example.org',
  factor: true,
  person: '5eed0009-0000-4000-8000-000000000015',
  inserted: true,
};
/** Val has no factor; the outbox refuses a message to her address in the case of ruling 33. */
const VAL: Someone = {
  name: 'Val',
  account: 'user-val',
  email: 'val@example.org',
  factor: false,
  person: '5eed0009-0000-4000-8000-000000000016',
  inserted: true,
};
const TWINS: readonly Someone[] = [
  {
    name: 'Twin one',
    account: 'user-twin-1',
    email: 'twin@example.org',
    factor: true,
    person: '5eed0009-0000-4000-8000-000000000013',
    inserted: true,
  },
  {
    name: 'Twin two',
    account: 'user-twin-2',
    email: 'TWIN@example.org',
    factor: true,
    person: '5eed0009-0000-4000-8000-000000000014',
    inserted: true,
  },
];

const EVERYONE: readonly Someone[] = [...PEOPLE, TIA, UNA, FAY, VAL, ...TWINS];

/** Every email this file types or the provider holds: none may reach a log line or an address of `app`. */
const EMAILS: readonly string[] = [
  ...EVERYONE.map((someone) => someone.email),
  'nobody-at-all@example.org',
  'ia@example.org',
  'om@example.org',
  'rosa.example@example.org',
  'resend.example@example.org',
  'other.example@example.org',
];

function someone(name: string): Someone {
  const found = EVERYONE.find((each) => each.name === name);
  if (found === undefined) throw new Error(`This file has nobody named ${name}`);
  return found;
}

/** The persona of the access harness a person stands for. */
function personaOf(who: Someone): Persona {
  return {
    name: who.name,
    person: who.person,
    role: who.role,
    scope: who.scope,
    secondFactor: who.factor,
  };
}

// ---------------------------------------------------------------------------------------------------------
// The stand-in of the provider's Management API
// ---------------------------------------------------------------------------------------------------------

/** Each request the stand-in received: its method and its address. */
const managementRequests: URL[] = [];

/**
 * How the stand-in fails the factor list of an account a case names: `refused` answers 500, `unreadable`
 * answers 200 with a body that is no JSON, `silent` answers nothing within the lookup's deadline (five
 * seconds; the answer comes after seven, to a request given up).
 */
const listFaults = new Map<string, 'refused' | 'unreadable' | 'silent'>();

/**
 * Answers as the provider's Management API does (src/factors.ts): a token for the reader's
 * `client_credentials` grant; the search of users by primary email, which here matches a part of an
 * address without case whatever the mode; and for each account its factor list, a TOTP entry created in
 * 2020 for an account with a second factor and none for the others, unless `listFaults` names the account.
 */
function startManagement(port: number): Promise<Server> {
  const server = createHttpServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://stand-in.invalid');
    managementRequests.push(url);
    const reply = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    request.resume();
    request.on('end', () => {
      if (request.method === 'POST' && url.pathname === '/oidc/token') {
        reply(200, { access_token: 'roles-screen-token', expires_in: 3600 });
        return;
      }
      if (request.method === 'GET' && url.pathname === '/api/users') {
        const wanted = (url.searchParams.get('search.primaryEmail') ?? '').toLowerCase();
        reply(
          200,
          EVERYONE.filter((each) => each.email.toLowerCase().includes(wanted)).map((each) => ({
            id: each.account,
            primaryEmail: each.email,
          })),
        );
        return;
      }
      const factors = /^\/api\/users\/([^/]+)\/mfa-verifications$/.exec(url.pathname);
      const account = EVERYONE.find(
        (each) => each.account === decodeURIComponent(factors?.[1] ?? ''),
      );
      const fault = account === undefined ? undefined : listFaults.get(account.account);
      if (request.method === 'GET' && fault === 'refused') {
        reply(500, { code: 'example.failure' });
        return;
      }
      if (request.method === 'GET' && fault === 'unreadable') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"not json');
        return;
      }
      if (request.method === 'GET' && fault === 'silent') {
        setTimeout(() => {
          if (!response.destroyed) reply(200, []);
        }, 7_000).unref();
        return;
      }
      if (request.method === 'GET' && account !== undefined) {
        reply(200, account.factor ? [{ type: 'Totp', createdAt: '2020-01-01T00:00:00.000Z' }] : []);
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

/** The searches by email the stand-in received. */
function searches(): URL[] {
  return managementRequests.filter((url) => url.pathname === '/api/users');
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
    IDP_WEBHOOK_SIGNING_KEY: 'roles-screen-signing-key-0001',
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
      const probe = await send(instance, { path: '/healthz' });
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

/** Every `Location` the service answered with in this file. */
const locations: string[] = [];

/** One request through node:http, with the headers as given; redirects are not followed. */
function send(instance: Instance, sent: Sent): Promise<Answer> {
  const url = new URL(sent.path, instance.origin);
  const body = sent.body === undefined ? undefined : Buffer.from(sent.body, 'utf8');
  return new Promise<Answer>((resolve, reject) => {
    const outgoing = httpRequest(
      url,
      {
        method: sent.method ?? 'GET',
        headers: {
          'accept-language': BROWSER_LANGUAGE,
          ...(body === undefined ? {} : { 'content-length': String(body.length) }),
          ...sent.headers,
        },
      },
      (incoming) => {
        const parts: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => parts.push(chunk));
        incoming.on('end', () => {
          const location = incoming.headers.location;
          if (typeof location === 'string') locations.push(location);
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

// ---------------------------------------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------------------------------------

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

/**
 * The `Cookie` header of a browser that signed in as `account`: by an ordinary sign-in, or by the step-up's
 * (a new authentication of the class `mfa`, the options of src/pages/auth/step-up.ts).
 */
async function signIn(account: string, stepUp = false): Promise<string> {
  const auth = createAuth(loadSettings(settingsOf(app.origin)), pool);
  const jar = new Map<string, string>();
  const start = await auth.signIn(
    contextFor(`${app.origin}${IDENTITY_PATHS.signIn}`, jar),
    stepUp ? { fresh: true, acrValues: [LOGTO_ACR.mfa] } : undefined,
  );
  const authorization = start.headers.get('location') ?? '';
  const done = await auth.callback(contextFor(provider.authorize(authorization, account), jar));
  expect(done.headers.get('location') ?? '', `the sign-in of ${account}`).not.toContain(
    'auth_error',
  );
  const value = jar.get(auth.cookieName);
  if (value === undefined) throw new Error(`the sign-in of ${account} left no session cookie`);
  return `${auth.cookieName}=${value}`;
}

// ---------------------------------------------------------------------------------------------------------
// Reading a page
// ---------------------------------------------------------------------------------------------------------

function decoded(markup: string): string {
  return markup
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

function alertOf(markup: string): string {
  const found = /<(\w+)\b[^>]*role="alert"[^>]*>([\s\S]*?)<\/\1>/i.exec(markup);
  return found === null ? '' : textOf(found[2] ?? '');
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

function carriesEmail(text: string): boolean {
  const lower = text.toLowerCase();
  return EMAILS.some(
    (email) =>
      lower.includes(email.toLowerCase()) ||
      lower.includes(encodeURIComponent(email).toLowerCase()),
  );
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
/** The cookie of an ordinary sign-in of each person of `PEOPLE`, by name. */
const cookies = new Map<string, string>();

function cookieOf(name: string): string {
  const cookie = cookies.get(name);
  if (cookie === undefined) throw new Error(`${name} has not signed in`);
  return cookie;
}

/** Writes the people of this file and their roles through the superuser's address, as the seed writes its own. */
async function writePeople(): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('update person set account_sub = $2 where id = $1', [DAN, 'user-dan']);
    for (const who of EVERYONE) {
      if (who.inserted !== true || who.person === undefined) continue;
      const [given] = who.name.split(' ');
      await client.query(
        `insert into person (id, given_name, family_name, locale, source, account_sub)
         values ($1, $2, 'Example', 'en', 'staff', $3)`,
        [who.person, given, who.account],
      );
      if (who.role === undefined || who.scope === undefined) continue;
      await client.query(
        `insert into role_assignment (id, person_id, role, scope_type, season_id, granted_by, reason, active)
         values ($1, $2, $3, $4, $5, $6, $7, true)`,
        [
          randomUUID(),
          who.person,
          who.role,
          who.scope.type,
          who.scope.type === 'season' ? who.scope.id : null,
          ANA,
          'Example: a person of the roles screen test',
        ],
      );
    }
  });
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await writePeople();
  const users: Partial<FakeUser>[] = EVERYONE.map((each) => ({
    id: each.account,
    username: each.account.replace(/-/g, '_'),
    primaryEmail: each.email,
    secondFactor: each.factor,
    skipMfaOnSignIn: true,
    bindsSecondFactor: false,
  }));
  provider = await startFakeLogto({ apps: { [APP_ID]: APP_SECRET }, users });
  const managementPort = await freePort();
  management = await startManagement(managementPort);
  managementOrigin = `http://127.0.0.1:${String(managementPort)}`;
  files = await mkdtemp(join(tmpdir(), 'roles-screen-'));
  pool = createPool(database.urls.app, 2);
  app = await startApp(await freePort());
  for (const who of PEOPLE) cookies.set(who.name, await signIn(who.account));
}, LONG_TIMEOUT);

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

function view(cookie: string | undefined, path: string): Promise<Answer> {
  return send(app, { path, headers: cookie === undefined ? {} : { cookie } });
}

function post(
  cookie: string | undefined,
  path: string,
  body: URLSearchParams,
  headers: Record<string, string> = {},
): Promise<Answer> {
  return send(app, {
    method: 'POST',
    path,
    headers: {
      ...headers,
      ...(cookie === undefined ? {} : { cookie }),
      origin: app.origin,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
}

/** Where the acts are posted, and the screens a read of the two leads on to (docs/slices/P1-23.md, section 4). */
const ORG_PATH = '/admin/roles';
const seasonPath = (season: string): string => `/admin/seasons/${season}/roles`;
const ORG_SCREEN = '/settings/access';
const seasonScreen = (season: string): string => `/season/roles?season=${season}`;

function grantBody(email: string, changes: Record<string, string> = {}): URLSearchParams {
  return new URLSearchParams({
    action: 'grant',
    email,
    role: 'editor',
    scope: 'org',
    end: '',
    reason: '',
    ...changes,
  });
}

/** What a change could write: the assignments as they stand, the audit entries and the outbox. */
interface Written {
  assignments: string;
  audit: number;
  outbox: number;
}

async function written(): Promise<Written> {
  return withClient(database.urls.admin, async (client) => {
    const assignments = await client.query<{ row: string }>(
      `select concat_ws('|', id, person_id, role, scope_type, season_id, ends_at, revoked_at, revoked_by, active) as row
       from role_assignment order by id`,
    );
    const audit = await client.query<{ count: string }>(
      'select count(*)::text as count from audit_event',
    );
    const outbox = await client.query<{ count: string }>(
      'select count(*)::text as count from email_outbox',
    );
    return {
      assignments: assignments.rows.map((row) => row.row).join('\n'),
      audit: Number(audit.rows[0]?.count ?? '0'),
      outbox: Number(outbox.rows[0]?.count ?? '0'),
    };
  });
}

/** The assignments of a person, as the database holds them. */
async function assignmentsOf(person: string): Promise<
  {
    id: string;
    role: string;
    active: boolean;
    granted_by: string | null;
    ends_at: Date | null;
    revoked_at: Date | null;
    revoked_by: string | null;
  }[]
> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{
      id: string;
      role: string;
      active: boolean;
      granted_by: string | null;
      ends_at: Date | null;
      revoked_at: Date | null;
      revoked_by: string | null;
    }>(
      `select id::text, role, active, granted_by::text, ends_at, revoked_at, revoked_by::text
       from role_assignment where person_id = $1 order by created_at, id`,
      [person],
    );
    return result.rows;
  });
}

/** How many `role.waiting` messages the outbox holds to `email`. */
async function waitingMessagesTo(email: string): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ count: string }>(
      `select count(*)::text as count from email_outbox where kind = 'role.waiting' and recipient = $1`,
      [email],
    );
    return Number(result.rows[0]?.count ?? '0');
  });
}

// ---------------------------------------------------------------------------------------------------------
// Test 23
// ---------------------------------------------------------------------------------------------------------

/** What a caller sees of an answer: the guard's refusal, the redirect to the card of the door, or the page. */
type Seen = { refused: string; status: number } | { signIn: true } | { page: true };

function seenOf(answer: Answer): Seen {
  const refused = refusalOf(answer);
  if (refused !== undefined) return { refused, status: answer.status };
  const location = headerOf(answer, 'location');
  if (answer.status === 303 && location.startsWith('/?returnTo=')) return { signIn: true };
  return { page: true };
}

/** What the plan gives a person on a route of the roles screen at a target, for a session of an ordinary sign-in. */
function plannedScreen(who: Someone | undefined, method: 'GET' | 'POST', target: Target): Seen {
  if (who === undefined)
    return method === 'GET' ? { signIn: true } : { refused: 'unauthenticated', status: 401 };
  if (who.person === undefined) return { refused: 'forbidden', status: 403 };
  const persona = personaOf(who);
  const access = expectedAccess(persona, 'roles.assign', target);
  if (access.allowed && access.conditions.length === 0) {
    return method === 'POST' ? { refused: 'recent-sign-in', status: 403 } : { page: true };
  }
  if (who.role !== undefined && ROLES[who.role].staff && !who.factor) {
    const withFactor = expectedAccess({ ...persona, secondFactor: true }, 'roles.assign', target);
    if (withFactor.allowed && withFactor.conditions.length === 0)
      return { refused: 'second-factor', status: 403 };
  }
  return { refused: 'forbidden', status: 403 };
}

/** A post that names an assignment no screen holds: a page that passed its guard answers it, not the guard. */
const NO_ASSIGNMENT = new URLSearchParams({
  action: 'revoke',
  id: '0b6f1c52-8d7e-4a43-9a51-3f2c1e0d9b11',
});

describe('test 23: the routes of the roles screen as every person', () => {
  test('each person reaches the screens the plan gives roles.assign at their targets, and is refused elsewhere', async () => {
    const screens: readonly (readonly [string, Target, string])[] = [
      [ORG_PATH, ORGANISATION, ORG_SCREEN],
      [seasonPath(SEASON_A), { season: SEASON_A }, seasonScreen(SEASON_A)],
      [seasonPath(SEASON_B), { season: SEASON_B }, seasonScreen(SEASON_B)],
    ];
    let compared = 0;
    for (const who of [undefined, ...PEOPLE]) {
      const cookie = who === undefined ? undefined : cookieOf(who.name);
      const label = who?.name ?? 'visitor';
      for (const [path, target, screen] of screens) {
        const read = await view(cookie, path);
        expect(seenOf(read), `GET ${path} as ${label}`).toEqual(plannedScreen(who, 'GET', target));
        if ('page' in seenOf(read)) {
          expect(read.status, `GET ${path} as ${label}`).toBe(303);
          expect(headerOf(read, 'location'), `GET ${path} as ${label}`).toBe(screen);
          expect((await view(cookie, screen)).status, `GET ${screen} as ${label}`).toBe(200);
        }
        const sent = await post(cookie, path, NO_ASSIGNMENT);
        expect(seenOf(sent), `POST ${path} as ${label}`).toEqual(
          plannedScreen(who, 'POST', target),
        );
        compared += 2;
      }
      const account = await view(cookie, '/account/second-factor');
      expect(seenOf(account), `GET /account/second-factor as ${label}`).toEqual(
        who === undefined ? { signIn: true } : { page: true },
      );
      if (who !== undefined)
        expect(account.status, `GET /account/second-factor as ${label}`).toBe(200);
    }
    expect(compared).toBe((PEOPLE.length + 1) * 6);
  });

  test('the plan lets the System Admin and the Director onto every screen, the Coordinator of season A onto its own', () => {
    // The expectations above are not all refusals: the matrix reaches the screens it should.
    expect(plannedScreen(someone('system admin'), 'GET', ORGANISATION)).toEqual({ page: true });
    expect(plannedScreen(someone('director'), 'GET', { season: SEASON_B })).toEqual({ page: true });
    expect(plannedScreen(someone('coordinator of season A'), 'GET', { season: SEASON_A })).toEqual({
      page: true,
    });
    expect(plannedScreen(someone('coordinator of season A'), 'GET', ORGANISATION)).toEqual({
      refused: 'forbidden',
      status: 403,
    });
    expect(
      plannedScreen(someone('coordinator without a second factor'), 'GET', ORGANISATION),
    ).toEqual({
      refused: 'second-factor',
      status: 403,
    });
  });

  test('a staff role without a second factor is refused on the roles screen and reaches /account/second-factor', async () => {
    const cookie = cookieOf('coordinator without a second factor');
    for (const path of [ORG_PATH, seasonPath(SEASON_A), seasonPath(SEASON_B)]) {
      for (const answer of [await view(cookie, path), await post(cookie, path, NO_ASSIGNMENT)]) {
        expect(answer.status, path).toBe(403);
        expect(refusalOf(answer), path).toBe('second-factor');
      }
    }
    const page = await view(cookie, '/account/second-factor');
    expect(page.status).toBe(200);
    expect(refusalOf(page)).toBeUndefined();
    const failed = await view(cookie, '/auth/failed');
    expect(failed.status).toBe(200);
  });

  test('after a step-up the granters pass the guard of the posts on their screens, and only there', async () => {
    for (const [name, allowed, refused] of [
      ['system admin', [ORG_PATH, seasonPath(SEASON_A), seasonPath(SEASON_B)], []],
      ['director', [ORG_PATH, seasonPath(SEASON_A), seasonPath(SEASON_B)], []],
      ['coordinator of season A', [seasonPath(SEASON_A)], [ORG_PATH, seasonPath(SEASON_B)]],
      ['coordinator of season B', [seasonPath(SEASON_B)], [ORG_PATH, seasonPath(SEASON_A)]],
    ] as const) {
      const cookie = await signIn(someone(name).account, true);
      for (const path of allowed) {
        const answer = await post(cookie, path, NO_ASSIGNMENT);
        // The guard passed: the screen answers that it holds no such assignment.
        expect(refusalOf(answer), `POST ${path} as ${name} after a step-up`).toBeUndefined();
        expect(answer.status, `POST ${path} as ${name} after a step-up`).toBe(404);
      }
      for (const path of refused) {
        const answer = await post(cookie, path, NO_ASSIGNMENT);
        expect(refusalOf(answer), `POST ${path} as ${name} after a step-up`).toBe('forbidden');
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 24
// ---------------------------------------------------------------------------------------------------------

describe('test 24: a grant, a change and a revocation without a recent sign-in', () => {
  test('are refused by the guard with recent-sign-in and write nothing', async () => {
    const before = await written();
    const lookups = searches().length;
    const ana = cookieOf('system admin');
    const sam = cookieOf('coordinator of season A');
    const posts: readonly (readonly [string, string, URLSearchParams])[] = [
      [ana, ORG_PATH, grantBody(TIA.email)],
      [ana, ORG_PATH, new URLSearchParams({ action: 'end', id: DAN_DIRECTOR, end: '2099-12-31' })],
      [ana, ORG_PATH, new URLSearchParams({ action: 'revoke', id: DAN_DIRECTOR })],
      [
        ana,
        seasonPath(SEASON_A),
        grantBody(TIA.email, { role: 'treasurer', scope: `season:${SEASON_A}` }),
      ],
      [ana, seasonPath(SEASON_A), new URLSearchParams({ action: 'revoke', id: SAM_COORDINATOR })],
      [
        sam,
        seasonPath(SEASON_A),
        grantBody(TIA.email, { role: 'treasurer', scope: `season:${SEASON_A}` }),
      ],
      [
        sam,
        seasonPath(SEASON_A),
        new URLSearchParams({ action: 'end', id: SAM_COORDINATOR, end: '2099-12-31' }),
      ],
    ];
    for (const [cookie, path, body] of posts) {
      const answer = await post(cookie, path, body);
      expect(answer.status, `${body.get('action') ?? ''} on ${path}`).toBe(403);
      expect(refusalOf(answer), `${body.get('action') ?? ''} on ${path}`).toBe('recent-sign-in');
    }
    expect(await written()).toEqual(before);
    expect(searches().length, 'a refused grant looked the email up').toBe(lookups);
  });

  test('the screens and their forms are read without one, and the step is asked over the form that was sent', async () => {
    const ana = cookieOf('system admin');
    for (const [screen, path, body] of [
      [`${ORG_SCREEN}?give=1`, ORG_PATH, grantBody(TIA.email)],
      [
        `${seasonScreen(SEASON_A)}&give=1`,
        seasonPath(SEASON_A),
        grantBody(TIA.email, { role: 'treasurer', scope: `season:${SEASON_A}` }),
      ],
    ] as const) {
      const answer = await view(ana, screen);
      expect(answer.status, screen).toBe(200);
      expect(answer.body, screen).toMatch(new RegExp(`<form\\b[^>]*action="${path}"`));
      expect(answer.body, screen).not.toContain('action="/auth/step-up');
      // A browser asks for a page; whoever does not gets the one word of the refusal (src/held-form.ts).
      const sent = await post(ana, path, body, { accept: 'text/html' });
      expect(sent.status, path).toBe(403);
      expect(textOf(sent.body), path).toContain(en['secondStep.title']);
      expect(sent.body, path).toContain(
        `action="/auth/step-up?returnTo=${encodeURIComponent(`${path}#grant`)}"`,
      );
    }
  });

  test('the same grant, change and revocation after a step-up go through, each with its 303 and no email in it', async () => {
    const ana = await signIn('user-ana', true);
    const before = await written();
    const granted = await post(ana, ORG_PATH, grantBody('Tia@Example.ORG'));
    expect(granted.status, alertOf(granted.body)).toBe(303);
    const location = new URL(headerOf(granted, 'location'), app.origin);
    expect(location.pathname).toBe(ORG_SCREEN);
    expect(['grant', 'grantUnsent']).toContain(location.searchParams.get('done'));
    const [row] = await assignmentsOf(TIA.person ?? '');
    expect(row).toMatchObject({ role: 'editor', active: true, granted_by: ANA, revoked_at: null });
    expect(location.searchParams.get('id')).toBe(row?.id);
    const id = row?.id ?? '';

    const ended = await post(
      ana,
      ORG_PATH,
      new URLSearchParams({ action: 'end', id, end: '2099-12-31' }),
    );
    expect(ended.status, alertOf(ended.body)).toBe(303);
    expect(headerOf(ended, 'location')).toBe(`${ORG_SCREEN}?done=end&id=${id}`);
    const revoked = await post(ana, ORG_PATH, new URLSearchParams({ action: 'revoke', id }));
    expect(revoked.status, alertOf(revoked.body)).toBe(303);
    expect(headerOf(revoked, 'location')).toBe(`${ORG_SCREEN}?done=revoke&id=${id}`);
    const [after] = await assignmentsOf(TIA.person ?? '');
    expect(after?.ends_at).not.toBeNull();
    expect(after?.revoked_by).toBe(ANA);
    const now = await written();
    expect(now.audit - before.audit).toBe(3);
    for (const answer of [granted, ended, revoked])
      expect(carriesEmail(headerOf(answer, 'location'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The open invitations
// ---------------------------------------------------------------------------------------------------------

describe('the open invitations: listed, cancelled and sent again over HTTP', () => {
  /** The token of the last `role.invitation` queued to `address`, read from its link. */
  async function tokenMailedTo(address: string): Promise<string> {
    const rows = await withClient(database.urls.admin, async (client) => {
      const found = await client.query<{ body_text: string }>(
        `select body_text from email_outbox where kind = 'role.invitation' and recipient = $1
          order by created_at desc, id desc limit 1`,
        [address],
      );
      return found.rows;
    });
    return /\/invite\/([A-Za-z0-9_-]{43})/.exec(rows[0]?.body_text ?? '')?.[1] ?? '';
  }

  async function mailsTo(address: string): Promise<number> {
    return withClient(database.urls.admin, async (client) => {
      const found = await client.query<{ count: string }>(
        `select count(*)::text as count from email_outbox where kind = 'role.invitation' and recipient = $1`,
        [address],
      );
      return Number(found.rows[0]?.count ?? '0');
    });
  }

  /** What the link of `token` answers a person who opens it: a form, or the one page of a bad token. */
  async function linkOf(token: string): Promise<InviteState['view']> {
    const linkPool = createPool(database.urls.app, 1);
    try {
      const state = await handleInvite(linkPool, {
        token,
        session: {
          sub: 'user-link-reader',
          signedInAt: Date.now(),
          handle: 'linkreader',
          verifiedEmail: undefined,
        },
        person: undefined,
        locale: 'en',
      });
      return state.view;
    } finally {
      await linkPool.end();
    }
  }

  /** An invitation of Ana's to an Editor of the organisation, written as the screen writes one. */
  async function invited(address: string): Promise<{ id: string; token: string }> {
    const actor = await loadActor(pool, ANA, { secondFactor: true });
    if (actor === undefined) throw new Error('Ana is no actor');
    return createInvitation(pool, actor, {
      role: 'editor',
      scope: ORG,
      address,
      addressKey: invitationKey({ sessionSecret: SESSION_SECRET }),
    });
  }

  async function age(id: string): Promise<void> {
    await withClient(database.urls.admin, async (client) => {
      await client.query(
        `update role_invitation set created_at = created_at - interval '10 minutes',
                expires_at = expires_at - interval '10 minutes' where id = $1`,
        [id],
      );
    });
  }

  const cancelBody = (id: string): URLSearchParams => new URLSearchParams({ action: 'cancel', id });
  const resendBody = (id: string, email: string): URLSearchParams =>
    new URLSearchParams({ action: 'resend', id, email });

  test('the list names each open invitation by its masked address, and its sheet has the forms', async () => {
    const ana = await signIn('user-ana', true);
    const address = 'rosa.example@example.org';
    const granted = await post(ana, ORG_PATH, grantBody(address));
    expect(headerOf(granted, 'location')).toContain('done=invited');
    const id = new URL(headerOf(granted, 'location'), app.origin).searchParams.get('id') ?? '';
    const list = await view(ana, ORG_SCREEN);
    expect(list.status).toBe(200);
    expect(list.body).toContain(`id="invited-${id}"`);
    // The address may break before its sign (components/roles/Invited.astro).
    expect(textOf(list.body.replaceAll('<wbr>', ''))).toContain('r…@example.org');
    expect(carriesEmail(list.body)).toBe(false);
    const page = await view(ana, `${ORG_SCREEN}?open=${id}`);
    expect(page.status).toBe(200);
    expect(page.body).toContain(`id="invitation-${id}"`);
    expect(page.body).toMatch(
      new RegExp(`name="action" value="cancel"[^>]*>\\s*<input[^>]*value="${id}"`),
    );
    expect(page.body).toMatch(
      new RegExp(`name="action" value="resend"[^>]*>\\s*<input[^>]*value="${id}"`),
    );
    expect(carriesEmail(page.body)).toBe(false);
    // An invitation of the organisation is not on a season's screen, nor opened there by its id.
    const season = await view(
      await signIn('user-sam', true),
      `${seasonScreen(SEASON_A)}&open=${id}`,
    );
    expect(season.status).toBe(200);
    expect(season.body).not.toContain(`invitation-${id}`);
    expect(season.body).not.toContain(`invited-${id}`);
    // The grant stored the address's mark under the screen's key: the invitation is sent again.
    await age(id);
    const resent = await post(ana, ORG_PATH, resendBody(id, address));
    expect(resent.status, alertOf(resent.body)).toBe(303);
  });

  test("a cancel and a resend without a recent sign-in, or from another origin, get the grant's answers and write nothing", async () => {
    const { id } = await invited('resend.example@example.org');
    await age(id);
    const before = await written();
    const bodies = [
      grantBody(TIA.email),
      cancelBody(id),
      resendBody(id, 'resend.example@example.org'),
    ];
    const plain = cookieOf('system admin');
    const recent = await signIn('user-ana', true);
    const seenOfAll = async (
      cookie: string,
      origin: string,
    ): Promise<{ status: number; refused: string | undefined }[]> => {
      const seen: { status: number; refused: string | undefined }[] = [];
      for (const body of bodies) {
        const answer = await send(app, {
          method: 'POST',
          path: ORG_PATH,
          headers: { cookie, origin, 'content-type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        });
        seen.push({ status: answer.status, refused: refusalOf(answer) });
      }
      return seen;
    };
    const stale = await seenOfAll(plain, app.origin);
    expect(stale).toEqual(bodies.map(() => ({ status: 403, refused: 'recent-sign-in' })));
    const foreign = await seenOfAll(recent, 'https://elsewhere.example.org');
    expect(foreign).toEqual(bodies.map(() => ({ status: 403, refused: 'origin' })));
    expect(await written()).toEqual(before);
    expect(await linkOf((await invited('other.example@example.org')).token)).toBe('form');
  });

  test('a cancel after a step-up closes the link, which then answers as a bad token', async () => {
    const ana = await signIn('user-ana', true);
    const { id, token } = await invited('resend.example@example.org');
    expect(await linkOf(token)).toBe('form');
    const answer = await post(ana, ORG_PATH, cancelBody(id));
    expect(answer.status, alertOf(answer.body)).toBe(303);
    expect(headerOf(answer, 'location')).toBe(`${ORG_SCREEN}?done=inviteCancelled&id=${id}`);
    expect(await linkOf(token)).toBe(await linkOf('A'.repeat(43)));
    const again = await post(ana, ORG_PATH, cancelBody(id));
    expect(again.status).toBe(404);
    expect(alertOf(again.body)).toBe(en['roles.refused.inviteClosed']);
  });

  test('a resend: another address 422, within five minutes 409, then one new link mailed and the old one closed', async () => {
    const ana = await signIn('user-ana', true);
    const address = 'resend.example@example.org';
    const { id, token } = await invited(address);
    const mailed = await mailsTo(address);

    const other = await post(ana, ORG_PATH, resendBody(id, 'other.example@example.org'));
    expect(other.status).toBe(422);
    expect(textOf(other.body)).toContain(en['roles.fault.inviteAddress']);
    expect(carriesEmail(textOf(other.body).replace('other.example@example.org', ''))).toBe(false);

    const soon = await post(ana, ORG_PATH, resendBody(id, address));
    expect(soon.status).toBe(409);
    expect(alertOf(soon.body)).toBe(en['roles.refused.inviteSoon']);
    expect(await mailsTo(address)).toBe(mailed);

    await age(id);
    const resent = await post(ana, ORG_PATH, resendBody(id, ` ${address.toUpperCase()} `));
    expect(resent.status, alertOf(resent.body)).toBe(303);
    const location = new URL(headerOf(resent, 'location'), app.origin);
    expect(location.searchParams.get('done')).toBe('inviteResent');
    expect(carriesEmail(headerOf(resent, 'location'))).toBe(false);
    expect(await mailsTo(address)).toBe(mailed + 1);
    const fresh = await tokenMailedTo(address);
    expect(fresh).toHaveLength(43);
    expect(fresh).not.toBe(token);
    expect(await linkOf(token)).toBe('gone');
    expect(await linkOf(fresh)).toBe('form');
    const twice = await post(ana, ORG_PATH, resendBody(id, address));
    expect(twice.status).toBe(409);
    expect(await mailsTo(address)).toBe(mailed + 1);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 39
// ---------------------------------------------------------------------------------------------------------

describe('test 39: the lookup by email', () => {
  test('asks the provider for the exact address and finds it without case; an account without a factor waits', async () => {
    const ana = await signIn('user-ana', true);
    const asked = searches().length;
    const answer = await post(ana, ORG_PATH, grantBody('  UNA@example.org '));
    expect(answer.status, alertOf(answer.body)).toBe(303);
    const done = new URL(headerOf(answer, 'location'), app.origin).searchParams.get('done');
    // The role waits: `role.waiting` is queued, or the screen says it could not be (ruling 26).
    expect(['grantWaiting', 'grantUnsent']).toContain(done);
    const [row] = await assignmentsOf(UNA.person ?? '');
    expect(row).toMatchObject({ role: 'editor', active: false });
    const made = searches().slice(asked);
    expect(made).toHaveLength(1);
    expect(made[0]?.searchParams.get('mode.primaryEmail')).toBe('exact');
    expect(made[0]?.searchParams.get('search.primaryEmail')?.toLowerCase()).toBe(UNA.email);
  });

  test('a part of an address, an address two accounts share, and an account without a person are invited, not granted to', async () => {
    const ana = await signIn('user-ana', true);
    const before = await written();
    const addresses = [
      'ia@example.org',
      'twin@example.org',
      'nobody-at-all@example.org',
      'ghost@example.org',
    ];
    for (const email of addresses) {
      const answer = await post(ana, ORG_PATH, grantBody(email));
      expect(answer.status, email).toBe(303);
      expect(headerOf(answer, 'location'), email).toContain('done=invited');
      expect(carriesEmail(headerOf(answer, 'location')), email).toBe(false);
    }
    const after = await written();
    expect(after.assignments).toBe(before.assignments);
    expect(after.outbox).toBe(before.outbox + addresses.length);
  });

  test('the link of an invitation gives the role to an account without an address, once', async () => {
    const ana = await signIn('user-ana', true);
    const address = 'new-coordinator@example.org';
    expect((await post(ana, ORG_PATH, grantBody(address))).status).toBe(303);
    const [mail] = await withClient(database.urls.admin, async (client) => {
      const found = await client.query<{ body_text: string }>(
        `select body_text from email_outbox where kind = 'role.invitation' and recipient = $1`,
        [address],
      );
      return found.rows;
    });
    const token = /\/invite\/([A-Za-z0-9_-]{43})/.exec(mail?.body_text ?? '')?.[1] ?? '';
    expect(token).toHaveLength(43);
    const pool = createPool(database.urls.app, 2);
    try {
      const open = (form?: Record<string, string>): Promise<InviteState> =>
        handleInvite(pool, {
          token,
          session: {
            sub: 'user-by-name-only',
            signedInAt: Date.now(),
            handle: 'newcoordinator',
            verifiedEmail: undefined,
          },
          person: undefined,
          locale: 'ro',
          ...(form === undefined ? {} : { form: new URLSearchParams(form) }),
        });
      expect(await open()).toMatchObject({ view: 'form', asks: { names: true, address: true } });
      const names = { givenName: 'Nico', familyName: 'Example' };
      const other = await open({ ...names, email: 'someone-else@example.org' });
      expect(other).toMatchObject({ status: 422, fault: 'address' });
      expect(await open({ email: address })).toMatchObject({ status: 422, fault: 'names' });
      const done = await open({ ...names, email: ` ${address.toUpperCase()} ` });
      // A staff role waits for the second step, whose page the answer leads to.
      expect(done).toEqual({ view: 'done', to: '/account/second-factor' });
      const given = await withClient(database.urls.admin, async (client) => {
        const found = await client.query(
          `select a.role, a.active from role_assignment a join person p on p.id = a.person_id
            where p.account_sub = 'user-by-name-only'`,
        );
        return found.rows as unknown[];
      });
      expect(given).toEqual([{ role: 'editor', active: false }]);
      expect(await open({ ...names, email: address })).toEqual({ view: 'gone', status: 410 });
    } finally {
      await pool.end();
    }
  });

  test('a granter has 30 lookups: the next is 429 with Retry-After, and another granter is not held by it', async () => {
    const dan = await signIn('user-dan', true);
    const before = await written();
    for (let lookup = 1; lookup <= 30; lookup += 1) {
      const answer = await post(dan, ORG_PATH, grantBody('nobody-at-all@example.org'));
      expect(answer.status, `lookup ${String(lookup)}`).toBe(303);
    }
    const asked = searches().length;
    const held = await written();
    const refused = await post(dan, ORG_PATH, grantBody('nobody-at-all@example.org'));
    expect(refused.status).toBe(429);
    const retry = Number(headerOf(refused, 'retry-after'));
    expect(
      Number.isInteger(retry) && retry > 0 && retry <= 600,
      `Retry-After ${String(retry)}`,
    ).toBe(true);
    expect(searches().length, 'the refused lookup reached the provider').toBe(asked);
    expect(await written()).toEqual(held);
    expect(held.assignments).toBe(before.assignments);
    // The System Admin posts from the same address and is not held by the Director's limit.
    const ana = await signIn('user-ana', true);
    const other = await post(ana, ORG_PATH, grantBody('nobody-at-all@example.org'));
    expect(other.status).toBe(303);
  });

  test('a part of exactly one account address is invited, not granted to: the exact re-check of the lookup, not the rule of more than one', async () => {
    // The stand-in matches a part of an address: this one finds Tom alone, who has a person and a factor.
    const partial = 'om@example.org';
    expect(
      EVERYONE.filter((each) => each.email.toLowerCase().includes(partial)).map(
        (each) => each.account,
      ),
    ).toEqual(['user-tom']);
    const ana = await signIn('user-ana', true);
    const before = await written();
    const answer = await post(ana, ORG_PATH, grantBody(partial));
    expect(answer.status, alertOf(answer.body)).toBe(303);
    expect((await written()).assignments).toBe(before.assignments);
  });

  test('a grant whose factor list is refused, cannot be read or does not answer in time is stored waiting', async () => {
    const ana = await signIn('user-ana', true);
    for (const [fault, role] of [
      ['refused', 'editor'],
      ['unreadable', 'treasurer'],
      ['silent', 'coordinator'],
    ] as const) {
      listFaults.set(FAY.account, fault);
      const before = await waitingMessagesTo(FAY.email);
      const answer = await post(ana, ORG_PATH, grantBody(FAY.email, { role }));
      expect(answer.status, `${fault}: ${alertOf(answer.body)}`).toBe(303);
      const location = new URL(headerOf(answer, 'location'), app.origin);
      expect(location.searchParams.get('done'), fault).toBe('grantWaiting');
      const row = (await assignmentsOf(FAY.person ?? '')).find((each) => each.role === role);
      expect(row, fault).toMatchObject({ role, active: false, granted_by: ANA, revoked_at: null });
      expect(location.searchParams.get('id'), fault).toBe(row?.id);
      expect(await waitingMessagesTo(FAY.email), fault).toBe(before + 1);
    }
    listFaults.delete(FAY.account);
  }, 30_000);

  test('a role.waiting the outbox refuses is logged by its name and code only, and the grant stands', async () => {
    // The outbox of this file's database refuses a row to Val's address, as a fault of the database would.
    await withClient(database.urls.admin, async (client) => {
      await client.query(`create function test_refuse_val() returns trigger language plpgsql as $refuse$
        begin
          if new.recipient = '${VAL.email}' then
            raise exception 'refused by the test' using errcode = 'P0001';
          end if;
          return new;
        end
        $refuse$`);
      await client.query(`create trigger test_refuse_val before insert on email_outbox
        for each row execute function test_refuse_val()`);
    });
    try {
      const ana = await signIn('user-ana', true);
      const from = app.output().length;
      const answer = await post(ana, ORG_PATH, grantBody(VAL.email));
      expect(answer.status, alertOf(answer.body)).toBe(303);
      const location = new URL(headerOf(answer, 'location'), app.origin);
      expect(location.searchParams.get('done')).toBe('grantUnsent');
      const [row] = await assignmentsOf(VAL.person ?? '');
      expect(row).toMatchObject({ role: 'editor', active: false });
      expect(location.searchParams.get('id')).toBe(row?.id);

      const linesOf = (): string[] =>
        app
          .output()
          .slice(from)
          .split('\n')
          .filter((line) => line.includes('role.waiting not queued'));
      // The service writes the line before it answers; its pipe may reach this process after the answer.
      const deadline = Date.now() + 5_000;
      while (linesOf().length === 0 && Date.now() < deadline) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 50);
        });
      }
      const lines = linesOf();
      expect(lines).toHaveLength(1);
      const line = lines[0] ?? '';
      const fields = JSON.parse(line) as Record<string, unknown>;
      expect(Object.keys(fields).sort()).toEqual([
        'code',
        'error',
        'level',
        'msg',
        'service',
        'time',
      ]);
      expect(fields).toMatchObject({
        level: 'error',
        msg: 'role.waiting not queued',
        code: 'P0001',
      });
      expect(line).not.toContain(row?.id ?? 'no assignment');
      expect(line).not.toContain(VAL.person ?? 'no person');
    } finally {
      await withClient(database.urls.admin, async (client) => {
        await client.query('drop trigger if exists test_refuse_val on email_outbox');
        await client.query('drop function if exists test_refuse_val()');
      });
    }
  });

  test('no line the service logged and no address it answered with carries an email', () => {
    expect(locations.length).toBeGreaterThan(0);
    for (const location of locations) expect(carriesEmail(location), location).toBe(false);
    const output = app.output();
    const lines = output.split('\n').filter((line) => carriesEmail(line));
    expect(lines, 'log lines that carry an email').toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Who accepts an invitation (docs/hardening.md, review H6, P1-S5.1, P1-S5.2 and P1-S5.5)
// ---------------------------------------------------------------------------------------------------------

describe('who accepts an invitation: the address the provider holds, or the one typed', () => {
  /** An invitation of Ana's to an Editor of the organisation, sent to `address`. */
  async function invitedTo(address: string): Promise<{ id: string; token: string }> {
    const actor = await loadActor(pool, ANA, { secondFactor: true });
    if (actor === undefined) throw new Error('Ana is no actor');
    return createInvitation(pool, actor, { role: 'editor', scope: ORG, address });
  }

  async function adminRows(text: string, values: unknown[] = []): Promise<unknown[]> {
    return withClient(
      database.urls.admin,
      async (client) => (await client.query(text, values)).rows as unknown[],
    );
  }

  /** The roles the person of `account` holds, as `role:active`. */
  async function rolesOfAccount(account: string): Promise<unknown[]> {
    return adminRows(
      `select a.role || ':' || a.active::text as role from role_assignment a
         join person p on p.id = a.person_id where p.account_sub = $1 and a.revoked_at is null`,
      [account],
    );
  }

  /** Opens the link of `token` as the account `sub`, with the provider's address `verifiedEmail`. */
  function opener(
    token: string,
    who: { sub: string; verifiedEmail?: string; person?: string },
    missed?: () => void,
  ): (form?: Record<string, string>) => Promise<InviteState> {
    return (form) =>
      handleInvite(pool, {
        token,
        session: {
          sub: who.sub,
          signedInAt: Date.now(),
          handle: who.sub.replace(/-/g, ''),
          verifiedEmail: who.verifiedEmail,
        },
        person: who.person,
        locale: 'en',
        ...(form === undefined ? {} : { form: new URLSearchParams(form) }),
        ...(missed === undefined ? {} : { missed }),
      });
  }

  const NAMES = { givenName: 'Ada', familyName: 'Example' };

  test('an account whose provider holds another address is told so, read or post, and is given nothing', async () => {
    const { id, token } = await invitedTo('invited.h6.one@example.org');
    const open = opener(token, {
      sub: 'user-h6-other-address',
      verifiedEmail: 'other.h6@example.org',
    });
    expect(await open()).toEqual({ view: 'elsewhere', status: 403, inviter: 'Ana' });
    expect(await open({ ...NAMES, email: 'invited.h6.one@example.org' })).toEqual({
      view: 'elsewhere',
      status: 403,
      inviter: 'Ana',
    });
    expect(await rolesOfAccount('user-h6-other-address')).toEqual([]);
    expect(await adminRows('select accepted_at from role_invitation where id = $1', [id])).toEqual([
      { accepted_at: null },
    ]);
    // The account whose provider holds the invited address accepts, and is asked no address.
    const own = opener(token, {
      sub: 'user-h6-same-address',
      verifiedEmail: 'invited.h6.one@example.org',
    });
    expect(await own()).toMatchObject({ view: 'form', asks: { names: true, address: false } });
    expect(await own(NAMES)).toEqual({ view: 'done', to: '/account/second-factor' });
    expect(await rolesOfAccount('user-h6-same-address')).toEqual([{ role: 'editor:false' }]);
  });

  test('an account with a person here and no address at the provider types the invited one', async () => {
    const [made] = (await adminRows(
      `insert into person (given_name, family_name, source, account_sub)
       values ('Ezra', 'Example', 'self', 'user-h6-with-person') returning id::text as id`,
    )) as { id: string }[];
    const person = made?.id ?? '';
    const { token } = await invitedTo('invited.h6.two@example.org');
    let misses = 0;
    const open = opener(token, { sub: 'user-h6-with-person', person }, () => {
      misses += 1;
    });
    expect(await open()).toMatchObject({ view: 'form', asks: { names: false, address: true } });
    expect(await open({ email: 'not.invited.h6@example.org' })).toMatchObject({
      view: 'form',
      status: 422,
      fault: 'address',
    });
    expect(await open({})).toMatchObject({ status: 422, fault: 'address' });
    expect(misses).toBe(2);
    expect(await rolesOfAccount('user-h6-with-person')).toEqual([]);
    expect(await open({ email: ' INVITED.H6.TWO@example.org ' })).toEqual({
      view: 'done',
      to: '/account/second-factor',
    });
    expect(misses).toBe(2);
    expect(await rolesOfAccount('user-h6-with-person')).toEqual([{ role: 'editor:false' }]);
    // The typed address is recorded for the account's own person, as the link verified it.
    expect(
      await adminRows(
        'select email, verified_at is not null as verified from person_contact where person_id = $1',
        [person],
      ),
    ).toEqual([{ email: 'invited.h6.two@example.org', verified: true }]);
  });

  test('an acceptance by a typed address links no imported person: the account gets its own', async () => {
    const [alumna] = (await adminRows(
      `insert into person (given_name, family_name, source) values ('Iris', 'Example', 'imported')
       returning id::text as id`,
    )) as { id: string }[];
    await adminRows('insert into person_contact (person_id, email) values ($1, $2)', [
      alumna?.id,
      'alumna.h6@example.org',
    ]);
    const { token } = await invitedTo('alumna.h6@example.org');
    const open = opener(token, { sub: 'user-h6-forwarded' });
    expect(await open({ ...NAMES, email: 'alumna.h6@example.org' })).toEqual({
      view: 'done',
      to: '/account/second-factor',
    });
    expect(await adminRows('select account_sub from person where id = $1', [alumna?.id])).toEqual([
      { account_sub: null },
    ]);
    expect(
      await adminRows(
        `select p.source, p.given_name, c.email, c.verified_at is not null as verified
           from person p join person_contact c on c.person_id = p.id where p.account_sub = $1`,
        ['user-h6-forwarded'],
      ),
    ).toEqual([
      { source: 'self', given_name: 'Ada', email: 'alumna.h6@example.org', verified: true },
    ]);
    expect(await rolesOfAccount('user-h6-forwarded')).toEqual([{ role: 'editor:false' }]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A suspended person is not invited (docs/hardening.md, review H6, second round; migrations/0078)
// ---------------------------------------------------------------------------------------------------------

describe('a grant to the address of a suspended person', () => {
  const SUSPENDED = 'user-h6-suspended';
  const ADDRESS = 'suspended.h6@example.org';

  beforeAll(async () => {
    // Suspended under `system.manage`, which the guard of `person` asks of every writer (0032).
    await withClient(database.urls.admin, async (client) => {
      const made = await client.query<{ id: string }>(
        `insert into person (given_name, family_name, source, account_sub)
         values ('Sela', 'Example', 'self', $1) returning id::text as id`,
        [SUSPENDED],
      );
      await client.query('begin');
      await client.query(
        `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
                set_config('platform.permissions', 'system.manage', true)`,
        [ANA],
      );
      await client.query(
        'update person set suspended_at = now(), suspended_by = $2 where id = $1',
        [made.rows[0]?.id, ANA],
      );
      await client.query('commit');
    });
  });

  /** The grant of the screen's form, posted by `granter`, with `account` found at the provider. */
  async function granted(
    granter: string,
    account: string | null,
    email: string,
    place: { screen: Screen; scope: string; role: string },
  ): Promise<ActionDone> {
    const actor = await loadActor(pool, granter, { secondFactor: true });
    if (actor === undefined) throw new Error('The granter is no actor');
    const posted = { action: 'grant' } as const;
    return act(
      new URLSearchParams({ ...posted, email, role: place.role, scope: place.scope }),
      posted,
      {
        screen: place.screen,
        actor,
        pool,
        settings: loadSettings(settingsOf(app.origin)),
        log: createLogger({ service: 'app', write: () => undefined }),
        findAccount: () =>
          Promise.resolve(account === null ? null : { sub: account, secondFactor: true }),
        takeToken: () => ({ allowed: true, retryAfterSeconds: 0 }),
      },
    );
  }

  const PLACES = [
    {
      name: 'the organisation, by its System Admin',
      granter: ANA,
      place: { screen: { kind: 'org' }, scope: 'org', role: 'editor' },
    },
    {
      // A season's granter reads only the people who hold an assignment in it: the person is none of them.
      name: 'a season, by its Coordinator',
      granter: SAM,
      place: {
        screen: { kind: 'season', season: SEASON_A },
        scope: `season:${SEASON_A}`,
        role: 'treasurer',
      },
    },
  ] as const;

  /** Every invitation and every message, which a refused grant leaves as they were. */
  async function sent(): Promise<unknown> {
    return withClient(database.urls.admin, async (client) => {
      const found = await client.query<object>(
        `select (select count(*)::integer from role_invitation) as invitations,
                (select count(*)::integer from email_outbox) as messages,
                (select count(*)::integer from role_assignment) as assignments`,
      );
      return found.rows[0];
    });
  }

  test.each(PLACES)('in $name is refused by name, and nobody is invited', async (each) => {
    const before = await sent();
    const refused = await granted(each.granter, SUSPENDED, ADDRESS, each.place).then(
      (done) => done,
      (error: unknown) => error,
    );
    expect(
      screenRefusalOf(
        refused,
        { action: 'grant' },
        { requestId: 'example-request', page: 'roles' },
      ),
    ).toEqual({ kind: 'conflict', status: 409, reason: 'suspended' });
    expect(String(refused)).not.toContain('example.org');
    expect(await sent()).toEqual(before);
  });

  /** Suspends, as Ana, an imported person without an account who holds `email`. */
  async function suspendedImport(email: string): Promise<void> {
    await withClient(database.urls.admin, async (client) => {
      const made = await client.query<{ id: string }>(
        `insert into person (given_name, family_name, source) values ('Ivo', 'Example', 'imported')
         returning id::text as id`,
      );
      const id = made.rows[0]?.id;
      await client.query('insert into person_contact (person_id, email) values ($1, $2)', [
        id,
        email,
      ]);
      await client.query('begin');
      await client.query(
        `select set_config('platform.at', now()::text, true), set_config('platform.person', $1, true),
                set_config('platform.permissions', 'system.manage', true)`,
        [ANA],
      );
      await client.query(
        'update person set suspended_at = now(), suspended_by = $2 where id = $1',
        [id, ANA],
      );
      await client.query('commit');
    });
  }

  test.each(PLACES)(
    'in $name, of a person without an account: refused by name, and nobody is invited',
    async (each) => {
      const email = `import.${randomUUID()}@example.org`;
      await suspendedImport(email);
      const before = await sent();
      // Nobody at the provider has the address, or an account that is new here has it.
      for (const account of [null, 'user-h6-new']) {
        await expect(granted(each.granter, account, email, each.place)).rejects.toMatchObject({
          reason: 'suspended',
        });
      }
      expect(await sent()).toEqual(before);
    },
  );

  test('an account that accepts such an invitation is told that the role cannot be given, not that the address is held', async () => {
    const actor = await loadActor(pool, ANA, { secondFactor: true });
    if (actor === undefined) throw new Error('Ana is no actor');
    const email = `import.${randomUUID()}@example.org`;
    const { token } = await createInvitation(pool, actor, {
      role: 'editor',
      scope: ORG,
      address: email,
    });
    await suspendedImport(email);
    expect(
      await handleInvite(pool, {
        token,
        session: {
          sub: 'user-h6-new',
          signedInAt: Date.now(),
          handle: 'userh6new',
          verifiedEmail: email,
        },
        person: undefined,
        locale: 'en',
        form: new URLSearchParams({ givenName: 'Ada', familyName: 'Example' }),
      }),
    ).toMatchObject({ view: 'form', status: 409, fault: 'role' });
  });

  test('an invitation sent before the suspension of a person without an account is not sent again', async () => {
    const actor = await loadActor(pool, ANA, { secondFactor: true });
    if (actor === undefined) throw new Error('Ana is no actor');
    const settings = loadSettings(settingsOf(app.origin));
    const email = `import.${randomUUID()}@example.org`;
    const { id } = await createInvitation(pool, actor, {
      role: 'editor',
      scope: ORG,
      address: email,
      addressKey: invitationKey(settings),
    });
    await withClient(database.urls.admin, (client) =>
      client.query(
        `update role_invitation set created_at = created_at - interval '10 minutes' where id = $1`,
        [id],
      ),
    );
    const posted = { action: 'resend', id } as const;
    const resent = (): Promise<ActionDone> =>
      act(new URLSearchParams({ ...posted, email }), posted, {
        screen: { kind: 'org' },
        actor,
        pool,
        settings,
        log: createLogger({ service: 'app', write: () => undefined }),
        findAccount: () => Promise.resolve(null),
        takeToken: () => ({ allowed: true, retryAfterSeconds: 0 }),
      });
    await suspendedImport(email);
    const before = await sent();
    await expect(resent()).rejects.toMatchObject({ reason: 'suspended' });
    expect(await sent()).toEqual(before);
    // The invitation is still open, and is sent once the suspension is lifted.
    await withClient(database.urls.admin, async (client) => {
      await client.query('delete from person_contact where email = $1', [email]);
    });
    expect(await resent()).toMatchObject({ done: 'inviteResent' });
  });

  test('an account nobody here has is still invited (the control)', async () => {
    const [organisation] = PLACES;
    expect(
      await granted(ANA, 'user-h6-nobody', 'nobody.h6@example.org', organisation.place),
    ).toMatchObject({ done: 'invited' });
  });
});
