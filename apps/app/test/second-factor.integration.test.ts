/**
 * Acceptance tests 25, 37 and 38 of docs/slices/P1-02.md (part 2; rulings 14, 16, 20 and 26, and the
 * lead's rulings 31, 32, 34 and 35 after the review of part 2), over HTTP against the built service, on a
 * migrated and seeded database of the file's own.
 *
 * - Test 25: a person whose staff role waits for a second factor signs in, is refused what the role would
 *   open, reads `/account/second-factor`, follows its step-up, binds a factor at the provider and comes back:
 *   the session so made has a second factor, the role is made active, and the next request of that person
 *   carries the role.
 * - Test 37: `User.Data.Updated` for an account whose factor list holds a `Totp` activates its person's
 *   waiting staff assignments under the system context `idp-webhook` and queues `role.active` to the
 *   event's email (ruling 26: `role.activated` to the granter is owed, the platform keeping no address of a
 *   granter); the audit entries and the outbox rows carry `idp-webhook`, and the person's own context is
 *   opened for the message's reads alone (ruling 32); with no factor, or a backup code alone, nothing is
 *   written; with no waiting assignment nothing is written, the provider is not asked and no context of the
 *   person is opened. A role that was active already is in no message; an event whose factor list the
 *   provider refuses is answered 500 and acts when it is sent again.
 * - Test 38: `/account/second-factor` read after a step-up activates the person's waiting staff roles under
 *   their own context, says which, and queues `role.active` to the session's verified email; read again, or
 *   by a person with nothing waiting, it says that none waited and writes nothing.
 * - The step-up's class on the page (rulings 34 and 35): a session made by a step-up activates for fifteen
 *   minutes whatever the factor list says (empty, or 503), and after them it is read through the factor
 *   list; the page says "you signed in with a second step" only for the class, and "your account has a
 *   second sign-in step" when the factor list answered.
 * - The page beside its one task: an assignment that ended or was revoked is not said to wait; the link to
 *   the step-up keeps the page's language; a read of the database that fails is answered 500; a message
 *   the outbox refuses leaves the page at 200 and the role active (ruling 26).
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * The provider is the session helper's stand-in (`startFakeLogto`), in this process, with no webhook
 * registered: the events of test 37 are signed and posted by this file, so that a factor bound at a step-up
 * activates nothing behind the back of tests 25 and 38. The Management API (the factor list) is a stand-in
 * of this file. A browser is played by a cookie jar over HTTP; a session whose authentication is older than
 * the test is made in this process with `app`'s own `createAuth`, on the same database and session secret,
 * with the clock of this process moved back: the stand-in provider reads that clock for the `auth_time` it
 * signs. Which context reads a person is seen through a probe of this file's database: a restrictive policy
 * on `person` and `role_assignment` that lets every row through and records the context it was read under.
 * Every value is invented.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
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

import type { Actor } from '../../../packages/core/src/access/authorize.ts';
import type { Scope } from '../../../packages/core/src/access/scopes.ts';
import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { loadActor } from '../../../packages/db/src/actor.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { grantRole } from '../../../packages/db/src/roles.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { translator } from '../../../packages/i18n/src/index.ts';
import { createAuth } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';

const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

/** Invented credentials of this file. */
const APP_ID = 'second-factor-test-app';
const APP_SECRET = 'second-factor-test-app-secret-0001';
const READER_ID = 'second-factor-test-reader';
const READER_SECRET = 'second-factor-test-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-second-factor-test';
const SIGNING_KEY = 'second-factor-test-signing-key-0001';
const WEB_ORIGIN = 'https://www.example.org';

const SECOND_FACTOR_PATH = '/account/second-factor';

const MINUTE = 60_000;
const STEP_UP_TO_THE_PAGE = `/auth/step-up?returnTo=${encodeURIComponent(SECOND_FACTOR_PATH)}`;

const t = translator('en');

const [SEASON_A_ROW] = SEED_SEASONS;
if (SEASON_A_ROW === undefined) throw new Error('The seed has no season');
const SEASON_A = SEASON_A_ROW.id;
const SEASON_A_NAME = SEASON_A_ROW.name['en'] ?? '';
if (SEASON_A_NAME === '') throw new Error("The seed's season has no English name");

const ANA = SEED_PEOPLE.find((person) => person.accountSub === 'user-ana')?.id ?? '';
if (ANA === '') throw new Error('The seed has no System Admin with an account');

const ORG: Scope = { type: 'org' };
const IN_SEASON_A: Scope = { type: 'season', id: SEASON_A };

/**
 * The people of this file: an account at the stand-in, the email it holds, whether it has a second factor
 * and whether a step-up makes it bind one, and the roles Ana grants it while it has no factor, which wait.
 * Each account skips the second factor at an ordinary sign-in.
 */
interface Someone {
  person: string;
  given: string;
  account: string;
  email: string;
  factor: boolean;
  binds: boolean;
  waiting: readonly { role: string; scope: Scope }[];
  /** A role held active from the start (written by this file). */
  active?: string;
  /** Roles given inactive that wait no more (written by this file): one has ended, one was revoked. */
  closed?: { ended: string; revoked: string };
}

/** Test 25: no factor yet; the step-up makes the account bind one. */
const WES: Someone = {
  person: '5eed0038-0000-4000-8000-000000000001',
  given: 'Wes',
  account: 'user-wes',
  email: 'wes@example.org',
  factor: false,
  binds: true,
  waiting: [{ role: 'editor', scope: ORG }],
};
/** Test 38: a factor already; two roles wait. */
const KIM: Someone = {
  person: '5eed0038-0000-4000-8000-000000000002',
  given: 'Kim',
  account: 'user-kim',
  email: 'kim@example.org',
  factor: true,
  binds: false,
  waiting: [
    { role: 'editor', scope: ORG },
    { role: 'treasurer', scope: IN_SEASON_A },
  ],
};
/** Test 38: a factor and nothing waiting. */
const NED: Someone = {
  person: '5eed0038-0000-4000-8000-000000000003',
  given: 'Ned',
  account: 'user-ned',
  email: 'ned@example.org',
  factor: true,
  binds: false,
  waiting: [],
};
/** Test 37: two roles wait; the factor list is set by each case. */
const RAE: Someone = {
  person: '5eed0038-0000-4000-8000-000000000004',
  given: 'Rae',
  account: 'user-rae',
  email: 'rae@example.org',
  factor: false,
  binds: false,
  waiting: [
    { role: 'editor', scope: ORG },
    { role: 'coordinator', scope: IN_SEASON_A },
  ],
};
/** Test 37: an active role and nothing waiting. */
const ZED: Someone = {
  person: '5eed0038-0000-4000-8000-000000000005',
  given: 'Zed',
  account: 'user-zed',
  email: 'zed@example.org',
  factor: true,
  binds: false,
  waiting: [],
  active: 'editor',
};
/** Test 37: a role waits; the event carries no email. */
const UMA: Someone = {
  person: '5eed0038-0000-4000-8000-000000000006',
  given: 'Uma',
  account: 'user-uma',
  email: 'uma@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'editor', scope: ORG }],
};

/**
 * Rulings 34 and 35: a factor at the provider, so that a step-up completes, and a role that waits; the
 * factor list of the Management API is empty for Lea and answers 503 for Pia, so that only the step-up's
 * class can activate their roles.
 */
const LEA: Someone = {
  person: '5eed0038-0000-4000-8000-000000000007',
  given: 'Lea',
  account: 'user-lea',
  email: 'lea@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'editor', scope: ORG }],
};
const PIA: Someone = {
  person: '5eed0038-0000-4000-8000-000000000008',
  given: 'Pia',
  account: 'user-pia',
  email: 'pia@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'editor', scope: ORG }],
};
/** Ruling 35: a factor in the list and a role that waits; Ole signs in in the ordinary way. */
const OLE: Someone = {
  person: '5eed0038-0000-4000-8000-000000000009',
  given: 'Ole',
  account: 'user-ole',
  email: 'ole@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'editor', scope: ORG }],
};
/** Test 37: a role waits beside one that is active already. */
const BEA: Someone = {
  person: '5eed0038-0000-4000-8000-000000000010',
  given: 'Bea',
  account: 'user-bea',
  email: 'bea@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'treasurer', scope: IN_SEASON_A }],
  active: 'editor',
};
/** Test 37: a role waits; the provider refuses the factor list, then gives it. */
const TIA: Someone = {
  person: '5eed0038-0000-4000-8000-000000000011',
  given: 'Tia',
  account: 'user-tia',
  email: 'tia@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'editor', scope: ORG }],
};
/** The page: a role waits beside one that ended and one that was revoked; no factor. */
const GIL: Someone = {
  person: '5eed0038-0000-4000-8000-000000000012',
  given: 'Gil',
  account: 'user-gil',
  email: 'gil@example.org',
  factor: false,
  binds: false,
  waiting: [{ role: 'treasurer', scope: IN_SEASON_A }],
  closed: { ended: 'editor', revoked: 'director' },
};
/** The page: a role that ended and one that was revoked, and nothing that waits. */
const IDA: Someone = {
  person: '5eed0038-0000-4000-8000-000000000013',
  given: 'Ida',
  account: 'user-ida',
  email: 'ida@example.org',
  factor: true,
  binds: false,
  waiting: [],
  closed: { ended: 'editor', revoked: 'director' },
};
/** The page: a role waits; the database refuses to read Jon's assignments in one case. */
const JON: Someone = {
  person: '5eed0038-0000-4000-8000-000000000014',
  given: 'Jon',
  account: 'user-jon',
  email: 'jon@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'editor', scope: ORG }],
};
/** The page: a role waits; the outbox refuses a message to Hal's address in one case. */
const HAL: Someone = {
  person: '5eed0038-0000-4000-8000-000000000015',
  given: 'Hal',
  account: 'user-hal',
  email: 'hal@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'editor', scope: ORG }],
};
/** The way on from a refused page of the panel: a role waits, and the step-up binds a factor. */
const VAL: Someone = {
  person: '5eed0038-0000-4000-8000-000000000016',
  given: 'Val',
  account: 'user-val',
  email: 'val@example.org',
  factor: false,
  binds: true,
  waiting: [{ role: 'editor', scope: ORG }],
};
/** A role waits, and the address of the account is held, verified, by another person: by the page, by an event. */
const MIA: Someone = {
  person: '5eed0038-0000-4000-8000-000000000017',
  given: 'Mia',
  account: 'user-mia',
  email: 'mia@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'editor', scope: ORG }],
};
const SOL: Someone = {
  person: '5eed0038-0000-4000-8000-000000000018',
  given: 'Sol',
  account: 'user-sol',
  email: 'sol@example.org',
  factor: true,
  binds: false,
  waiting: [{ role: 'editor', scope: ORG }],
};

const EVERYONE: readonly Someone[] = [
  WES,
  KIM,
  NED,
  RAE,
  ZED,
  UMA,
  LEA,
  PIA,
  OLE,
  BEA,
  TIA,
  GIL,
  IDA,
  JON,
  HAL,
  VAL,
  MIA,
  SOL,
];

// ---------------------------------------------------------------------------------------------------------
// The stand-in of the provider's Management API
// ---------------------------------------------------------------------------------------------------------

interface FactorEntry {
  type: string;
  createdAt: string;
}

const TOTP: FactorEntry = { type: 'Totp', createdAt: '2020-01-01T00:00:00.000Z' };
const BACKUP_CODE: FactorEntry = { type: 'BackupCode', createdAt: '2020-01-01T00:00:00.000Z' };

/** A factor list set by a case, in place of the one the stand-in provider's account gives. */
const factorLists = new Map<string, FactorEntry[]>();

/** The accounts whose factor list the stand-in refuses with 503. */
const refusedLists = new Set<string>();

/** Every request the stand-in received: its method and path. */
const managementRequests: string[] = [];

/**
 * Answers as the provider's Management API does (src/factors.ts): a token for the reader's
 * `client_credentials` grant, and each account's factor list: 503 for an account in `refusedLists`, the
 * one a case set, else a TOTP entry created in 2020 when the stand-in provider says the account has a
 * second factor (one bound at a step-up included), none otherwise.
 */
function startManagement(port: number): Promise<Server> {
  const server = createHttpServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://stand-in.invalid');
    managementRequests.push(`${request.method ?? ''} ${url.pathname}`);
    const reply = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    request.resume();
    request.on('end', () => {
      if (request.method === 'POST' && url.pathname === '/oidc/token') {
        reply(200, { access_token: 'second-factor-test-token', expires_in: 3600 });
        return;
      }
      const factors = /^\/api\/users\/([^/]+)\/mfa-verifications$/.exec(url.pathname);
      const account = decodeURIComponent(factors?.[1] ?? '');
      const user = provider.users.get(account);
      if (request.method === 'GET' && factors !== null && refusedLists.has(account)) {
        reply(503, { code: 'example.unavailable' });
        return;
      }
      if (request.method === 'GET' && factors !== null && user !== undefined) {
        reply(200, factorLists.get(account) ?? (user.secondFactor ? [TOTP] : []));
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

/** The settings of `app` at `origin`: the service's environment, and the ones a session is made with here. */
function settingsOf(origin: string): Record<string, string> {
  return {
    APP_ORIGIN: origin,
    WEB_ORIGIN,
    ORG_NAME: 'Example Mission',
    APP_SESSION_SECRET: SESSION_SECRET,
    IDP_ENDPOINT: provider.endpoint,
    IDP_APP_ID: APP_ID,
    IDP_APP_SECRET: APP_SECRET,
    IDP_WEBHOOK_SIGNING_KEY: SIGNING_KEY,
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

/** The text a reader sees of a page: no style, no script, no markup, the spaces of the markup as one. */
function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' ')
      .replace(/\s+/g, ' '),
  ).trim();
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

/**
 * A whole sign-in through the service over HTTP: `start` (the sign-in or the step-up), the provider
 * approving `account`, then the callback. Gives where the callback sends the browser; the jar holds the
 * session it set.
 */
async function signInOverHttp(jar: Jar, start: string, account: string): Promise<string> {
  const begun = await browse(jar, start);
  expect([302, 303], `${start} redirects to the provider`).toContain(begun.status);
  const authorization = new URL(headerOf(begun, 'location'), app.origin);
  expect(authorization.origin).toBe(provider.endpoint);
  const callback = new URL(provider.authorize(authorization.href, account));
  expect(callback.searchParams.has('error'), `the provider refused ${account}`).toBe(false);
  const done = await browse(jar, `${callback.pathname}${callback.search}`);
  expect([302, 303], `the callback of ${account}`).toContain(done.status);
  return headerOf(done, 'location');
}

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
 * A jar holding the session of `account` made by the step-up `ago` milliseconds before now, with `app`'s
 * `createAuth` and the step-up's options (a new authentication of the class `mfa`, as
 * src/pages/auth/step-up.ts asks). Only the clock of this process is moved, which the stand-in provider
 * and the helper read alike; it is put back before the jar is given.
 */
async function stepUpMadeAgo(account: string, ago: number): Promise<Jar> {
  const auth = createAuth(loadSettings(settingsOf(app.origin)), pool);
  const jar: Jar = new Map();
  const real = Date.now();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(real - ago);
  try {
    const start = await auth.signIn(contextFor(`${app.origin}${IDENTITY_PATHS.signIn}`, jar), {
      fresh: true,
      acrValues: [LOGTO_ACR.mfa],
    });
    const authorization = start.headers.get('location') ?? '';
    const done = await auth.callback(contextFor(provider.authorize(authorization, account), jar));
    expect(done.headers.get('location') ?? '', `the step-up of ${account}`).not.toContain(
      'auth_error',
    );
  } finally {
    vi.useRealTimers();
  }
  const session = jar.get(auth.cookieName);
  if (session === undefined) throw new Error(`the step-up of ${account} left no session cookie`);
  return new Map([[auth.cookieName, session]]);
}

/** The address of the step-up the page links to, as a path and query. */
function stepUpLinkOf(markup: string): URL {
  const found = /<a\b[^>]*\bhref="(\/auth\/step-up[^"]*)"/.exec(markup);
  if (found === null) throw new Error('the page has no link to the step-up');
  return new URL(decoded(found[1] ?? ''), app.origin);
}

// ---------------------------------------------------------------------------------------------------------
// What the database holds
// ---------------------------------------------------------------------------------------------------------

interface Assignment {
  id: string;
  role: string;
  active: boolean;
}

async function assignmentsOf(who: Someone): Promise<Assignment[]> {
  return withClient(
    database.urls.admin,
    async (client) =>
      (
        await client.query<Assignment>(
          `select id::text as id, role, active from role_assignment where person_id = $1
           order by role`,
          [who.person],
        )
      ).rows,
  );
}

interface Mark {
  audit: string;
  outbox: ReadonlySet<string>;
  assignments: string;
}

/** Where the audit and the outbox stand, and every assignment as it is: compared after a change. */
async function mark(): Promise<Mark> {
  return withClient(database.urls.admin, async (client) => {
    const audit = await client.query<{ last: string }>(
      'select coalesce(max(id), 0)::text as last from audit_event',
    );
    const outbox = await client.query<{ id: string }>('select id::text as id from email_outbox');
    const assignments = await client.query<{ row: string }>(
      `select concat_ws('|', id, person_id, role, active, ends_at, revoked_at) as row
       from role_assignment order by id`,
    );
    return {
      audit: audit.rows[0]?.last ?? '0',
      outbox: new Set(outbox.rows.map((row) => row.id)),
      assignments: assignments.rows.map((row) => row.row).join('\n'),
    };
  });
}

interface AuditEntry {
  actor_person: string | null;
  actor_system: string | null;
  action: string;
  entity: string;
  entity_id: string;
  fields: string[];
}

interface Queued {
  kind: string;
  recipient: string;
  /** The context the row records as its queuer: a system context's name, or a person's id. */
  queuedBy: string;
}

/** The audit entries and the messages written since `since`. */
async function writtenSince(since: Mark): Promise<{ audit: AuditEntry[]; outbox: Queued[] }> {
  return withClient(database.urls.admin, async (client) => {
    const audit = await client.query<AuditEntry>(
      `select actor_person::text as actor_person, actor_system, action, entity, entity_id, fields
       from audit_event where id > $1::bigint order by entity_id`,
      [since.audit],
    );
    const outbox = await client.query<{
      id: string;
      kind: string;
      recipient: string;
      queued_by: string;
    }>(
      `select id::text as id, kind, recipient,
              coalesce(queued_by_system, queued_by_person::text, '') as queued_by
       from email_outbox order by kind, recipient`,
    );
    return {
      audit: audit.rows,
      outbox: outbox.rows
        .filter((row) => !since.outbox.has(row.id))
        .map((row) => ({ kind: row.kind, recipient: row.recipient, queuedBy: row.queued_by })),
    };
  });
}

/** The address the platform holds for `who`, with whose word it was verified on; none when it holds none. */
async function addressOf(who: Someone): Promise<{ email: string; by: string | null } | undefined> {
  return withClient(database.urls.admin, async (client) => {
    const { rows } = await client.query<{ email: string; by: string | null }>(
      `select email, case when verified_at is not null then verified_by end as by
         from person_contact where person_id = $1`,
      [who.person],
    );
    return rows[0];
  });
}

/** Gives another person `who`'s address, verified by the provider. */
async function holdAddressOf(who: Someone): Promise<void> {
  await withClient(database.urls.admin, (client) =>
    client.query(
      'insert into person_contact (person_id, email, verified_at) values ($1, $2, now())',
      [holderOf(who), who.email],
    ),
  );
}

/** Someone of this file with an account and no address: one per address held. */
function holderOf(who: Someone): string {
  return who === MIA ? IDA.person : NED.person;
}

/** The text of each message queued to `who`. */
async function messagesTo(who: Someone): Promise<string[]> {
  return withClient(database.urls.admin, async (client) =>
    (
      await client.query<{ body_text: string | null }>(
        'select body_text from email_outbox where recipient = $1 order by created_at, id',
        [who.email],
      )
    ).rows.map((row) => row.body_text ?? ''),
  );
}

/** One `role_assignment.activate` entry per id, by `actor`, naming the field `active` and no value. */
function activations(
  ids: readonly string[],
  actor: { person: string } | { system: string },
): AuditEntry[] {
  return [...ids].sort().map((id) => ({
    actor_person: 'person' in actor ? actor.person : null,
    actor_system: 'system' in actor ? actor.system : null,
    action: 'role_assignment.activate',
    entity: 'role_assignment',
    entity_id: id,
    fields: ['active'],
  }));
}

// ---------------------------------------------------------------------------------------------------------
// Which context reads a person
// ---------------------------------------------------------------------------------------------------------

/**
 * Puts the probe into this file's database: a restrictive policy on `person` and on `role_assignment`
 * whose condition records the table and the context (`ctx_person()`, `ctx_system()`) of each row it is
 * asked about and lets the row through, so that it changes no answer. The recording function runs as its
 * owner, the superuser, so the contexts under test need no right on its table.
 */
async function startProbe(): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query(`create table test_context_read (
      id bigint generated always as identity primary key,
      tbl text not null,
      person uuid,
      system text
    )`);
    await client.query(`create function test_context_read(tbl text) returns boolean
      language plpgsql volatile security definer set search_path = public as $probe$
      begin
        insert into test_context_read (tbl, person, system) values (tbl, ctx_person(), ctx_system());
        return true;
      end
      $probe$`);
    await client.query('grant execute on function test_context_read(text) to public');
    for (const table of ['person', 'role_assignment']) {
      await client.query(
        `create policy test_context_read on ${table} as restrictive for select
         using (test_context_read('${table}'))`,
      );
    }
  });
}

async function stopProbe(): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    for (const table of ['person', 'role_assignment']) {
      await client.query(`drop policy if exists test_context_read on ${table}`);
    }
    await client.query('drop function if exists test_context_read(text)');
    await client.query('drop table if exists test_context_read');
  });
}

/** The last row the probe holds, to read what came after it. */
async function probeMark(): Promise<string> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ last: string }>(
      'select coalesce(max(id), 0)::text as last from test_context_read',
    );
    return result.rows[0]?.last ?? '0';
  });
}

/** The person contexts the probe saw reading a row since `since`: each table with the person's id. */
async function personReadsSince(since: string): Promise<string[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ read: string }>(
      `select distinct tbl || ' ' || person::text as read from test_context_read
       where id > $1::bigint and person is not null order by read`,
      [since],
    );
    return result.rows.map((row) => row.read);
  });
}

// ---------------------------------------------------------------------------------------------------------
// The provider's event
// ---------------------------------------------------------------------------------------------------------

/**
 * Posts `User.Data.Updated` for `who`'s account to the receiver as the provider sends it: the account in
 * `data` with its primary email (none when `email` is null), signed with the webhook's key. An event sent
 * again carries the delivery id of the first.
 */
function userDataUpdated(
  who: Someone,
  email: string | null,
  deliveryId: string = randomUUID(),
): Promise<Answer> {
  const body = JSON.stringify({
    hookId: 'example-hook',
    deliveryId,
    event: 'User.Data.Updated',
    createdAt: new Date().toISOString(),
    params: { userId: who.account },
    data: {
      id: who.account,
      username: who.account.replace(/-/g, '_'),
      name: `${who.given} Example`,
      avatar: null,
      primaryEmail: email,
      customData: {},
      isSuspended: false,
    },
  });
  const signature = createHmac('sha256', SIGNING_KEY).update(body).digest('hex');
  return send({
    method: 'POST',
    path: IDENTITY_PATHS.webhook,
    headers: { 'content-type': 'application/json', 'logto-signature-sha-256': signature },
    body,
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

/**
 * Writes the people with their accounts through the superuser's address, as the seed writes its own; then
 * Ana, a System Admin with a second factor, grants each the roles that wait through `grantRole`, to an
 * account without a second factor, so that each is stored waiting.
 */
async function writePeople(): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    for (const who of EVERYONE) {
      await client.query(
        `insert into person (id, given_name, family_name, locale, source, account_sub)
         values ($1, $2, 'Example', 'en', 'staff', $3)`,
        [who.person, who.given, who.account],
      );
      if (who.active !== undefined) {
        await client.query(
          `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
           values ($1, $2, $3, 'org', $4, 'Example: an active role of the second-factor test', true)`,
          [randomUUID(), who.person, who.active, ANA],
        );
      }
      if (who.closed !== undefined) {
        await client.query(
          `insert into role_assignment
             (id, person_id, role, scope_type, granted_by, reason, active, starts_at, ends_at)
           values ($1, $2, $3, 'org', $4, 'Example: a role that ended while it waited', false,
                   now() - interval '3 days', now() - interval '1 day')`,
          [randomUUID(), who.person, who.closed.ended, ANA],
        );
        await client.query(
          `insert into role_assignment
             (id, person_id, role, scope_type, granted_by, reason, active, starts_at, revoked_at, revoked_by)
           values ($1, $2, $3, 'org', $4, 'Example: a role revoked while it waited', false,
                   now() - interval '3 days', now() - interval '1 day', $4)`,
          [randomUUID(), who.person, who.closed.revoked, ANA],
        );
      }
    }
  });
  const ana: Actor | undefined = await loadActor(pool, ANA, { secondFactor: true });
  if (ana === undefined) throw new Error('Ana could not be loaded');
  for (const who of EVERYONE) {
    for (const { role, scope } of who.waiting) {
      const granted = await grantRole(pool, ana, {
        role,
        scope,
        to: who.person,
        secondFactor: false,
        reason: 'Example: a role of the second-factor test',
      });
      expect(granted.active, `the ${role} of ${who.given} waits`).toBe(false);
    }
  }
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  pool = createPool(database.urls.app, 2);
  await writePeople();
  provider = await startFakeLogto({
    apps: { [APP_ID]: APP_SECRET },
    users: EVERYONE.map((who) => ({
      id: who.account,
      username: who.account.replace(/-/g, '_'),
      name: `${who.given} Example`,
      primaryEmail: who.email,
      secondFactor: who.factor,
      skipMfaOnSignIn: true,
      bindsSecondFactor: who.binds,
    })),
  });
  const managementPort = await freePort();
  management = await startManagement(managementPort);
  managementOrigin = `http://127.0.0.1:${String(managementPort)}`;
  files = await mkdtemp(join(tmpdir(), 'second-factor-test-'));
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

const EDITOR_FOR_THE_ORGANISATION = t('account.secondFactor.item', {
  role: t('roles.role.editor'),
  scope: t('account.secondFactor.scope.org'),
});
const TREASURER_OF_SEASON_A = t('account.secondFactor.item', {
  role: t('roles.role.treasurer'),
  scope: t('account.secondFactor.scope.season', { name: SEASON_A_NAME }),
});

// ---------------------------------------------------------------------------------------------------------
// Test 25
// ---------------------------------------------------------------------------------------------------------

describe('test 25: a session created with a second factor activates a waiting staff role', () => {
  test('the role is refused before, made active by the session of the step-up, and carried by the next request', async () => {
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, WES.account);

    // A session of a first factor: the waiting Editor opens nothing.
    const before = await browse(jar, '/admin/pages');
    expect(before.status, 'the pages of an Editor before the role is active').toBe(403);
    expect(refusalOf(before)).toBe('forbidden');

    // The page says why and links to the step-up; it activates nothing for this session.
    const unchanged = await mark();
    const page = await browse(jar, SECOND_FACTOR_PATH);
    expect(page.status).toBe(200);
    const pageText = textOf(page.body);
    expect(pageText).toContain(t('account.secondFactor.why.title'));
    expect(pageText).toContain(t('account.secondFactor.waiting.title'));
    expect(pageText).toContain(EDITOR_FOR_THE_ORGANISATION);
    expect(pageText).not.toContain(t('account.secondFactor.activated.title'));
    expect(await mark()).toEqual(unchanged);
    expect(await assignmentsOf(WES)).toMatchObject([{ role: 'editor', active: false }]);
    const link = stepUpLinkOf(page.body);
    expect(link.searchParams.get('returnTo')).toBe(SECOND_FACTOR_PATH);

    // The step-up: the account binds a second factor at the provider, and comes back to the page.
    expect(provider.users.get(WES.account)?.secondFactor).toBe(false);
    const back = await signInOverHttp(jar, `${link.pathname}${link.search}`, WES.account);
    expect(provider.users.get(WES.account)?.secondFactor).toBe(true);
    expect(back).toBe(SECOND_FACTOR_PATH);
    const returned = await browse(jar, back);
    expect(returned.status).toBe(200);

    const [row] = await assignmentsOf(WES);
    expect(row).toMatchObject({ role: 'editor', active: true });
    const written = await writtenSince(unchanged);
    expect(written.audit).toEqual(activations([row?.id ?? ''], { person: WES.person }));
    expect(written.outbox).toEqual([
      { kind: 'role.active', recipient: WES.email, queuedBy: WES.person },
    ]);

    // The next request of that person carries the role.
    const after = await browse(jar, '/admin/pages');
    expect(refusalOf(after), 'the pages of an Editor once the role is active').toBeUndefined();
    expect(after.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 37
// ---------------------------------------------------------------------------------------------------------

describe('test 37: User.Data.Updated activates the waiting staff roles of an account with a factor', () => {
  beforeAll(startProbe, LONG_TIMEOUT);
  afterAll(stopProbe, LONG_TIMEOUT);

  test('with no factor in the list, nothing is written; the list was asked', async () => {
    factorLists.set(RAE.account, []);
    const before = await mark();
    const asked = managementRequests.length;
    const answer = await userDataUpdated(RAE, RAE.email);
    expect(answer.status, answer.body).toBe(200);
    expect(await mark()).toEqual(before);
    expect(managementRequests.slice(asked)).toContain(
      `GET /api/users/${RAE.account}/mfa-verifications`,
    );
  });

  test('with a backup code alone, nothing is written: it is no factor', async () => {
    factorLists.set(RAE.account, [BACKUP_CODE]);
    const before = await mark();
    const answer = await userDataUpdated(RAE, RAE.email);
    expect(answer.status, answer.body).toBe(200);
    expect(await mark()).toEqual(before);
    expect(await assignmentsOf(RAE)).toMatchObject([
      { role: 'coordinator', active: false },
      { role: 'editor', active: false },
    ]);
  });

  test('with a Totp, the waiting staff roles become active under idp-webhook and role.active is queued to the event email', async () => {
    factorLists.set(RAE.account, [BACKUP_CODE, TOTP]);
    const before = await mark();
    const probed = await probeMark();
    const answer = await userDataUpdated(RAE, RAE.email);
    expect(answer.status, answer.body).toBe(200);
    const rows = await assignmentsOf(RAE);
    expect(rows).toMatchObject([
      { role: 'coordinator', active: true },
      { role: 'editor', active: true },
    ]);
    const written = await writtenSince(before);
    expect(written.audit).toEqual(
      activations(
        rows.map((row) => row.id),
        { system: 'idp-webhook' },
      ),
    );
    // One `role.active` per role made active, queued under `idp-webhook`; `role.activated` to the granter
    // is owed (ruling 26).
    expect(written.outbox).toEqual([
      { kind: 'role.active', recipient: RAE.email, queuedBy: 'idp-webhook' },
      { kind: 'role.active', recipient: RAE.email, queuedBy: 'idp-webhook' },
    ]);
    // The message's reads, and they alone, ran under Rae's own context (ruling 32): her name and language,
    // and the assignments the activation gave. No other person's context was opened.
    expect(await personReadsSince(probed)).toEqual([
      `person ${RAE.person}`,
      `role_assignment ${RAE.person}`,
    ]);

    // The same event again finds nothing waiting: nothing more is written.
    const again = await mark();
    const repeated = await userDataUpdated(RAE, RAE.email);
    expect(repeated.status, repeated.body).toBe(200);
    expect(await mark()).toEqual(again);
  });

  test('an event without an email activates and queues nothing', async () => {
    const before = await mark();
    const answer = await userDataUpdated(UMA, null);
    expect(answer.status, answer.body).toBe(200);
    const rows = await assignmentsOf(UMA);
    expect(rows).toMatchObject([{ role: 'editor', active: true }]);
    const written = await writtenSince(before);
    expect(written.audit).toEqual(
      activations(
        rows.map((row) => row.id),
        { system: 'idp-webhook' },
      ),
    );
    expect(written.outbox).toEqual([]);
  });

  test('an account with no waiting assignment writes nothing and costs no call to the provider', async () => {
    const before = await mark();
    const asked = managementRequests.length;
    const probed = await probeMark();
    const answer = await userDataUpdated(ZED, ZED.email);
    expect(answer.status, answer.body).toBe(200);
    expect(await mark()).toEqual(before);
    expect(managementRequests.slice(asked), 'requests to the provider').toEqual([]);
    // Nothing was read under a person's context: the event's own context reads no person (ruling 32).
    expect(await personReadsSince(probed), 'rows read under a person context').toEqual([]);
  });

  test('a person who holds an active role beside the waiting one is told of the one made active now, and of no other', async () => {
    const before = await mark();
    const answer = await userDataUpdated(BEA, BEA.email);
    expect(answer.status, answer.body).toBe(200);
    const rows = await assignmentsOf(BEA);
    expect(rows).toMatchObject([
      { role: 'editor', active: true },
      { role: 'treasurer', active: true },
    ]);
    const written = await writtenSince(before);
    const treasurer = rows.find((row) => row.role === 'treasurer');
    expect(written.audit).toEqual(activations([treasurer?.id ?? ''], { system: 'idp-webhook' }));
    expect(written.outbox).toEqual([
      { kind: 'role.active', recipient: BEA.email, queuedBy: 'idp-webhook' },
    ]);
    const [text = ''] = await messagesTo(BEA);
    expect(text).toContain(t('roles.role.treasurer'));
    expect(text).not.toContain(t('roles.role.editor'));
  });

  test('an event whose factor list the provider refuses is answered 500, writes nothing and is logged by name and code; sent again under its delivery id, it activates', async () => {
    const delivery = randomUUID();
    const before = await mark();
    const from = app.output().length;
    refusedLists.add(TIA.account);
    try {
      const refused = await userDataUpdated(TIA, TIA.email, delivery);
      expect(refused.status, refused.body).toBe(500);
      expect(await mark()).toEqual(before);
      const lines = await linesOf(from, 'activation by the provider event failed');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ level: 'error', error: 'ProviderUnavailable', code: null });
      expect(app.output().slice(from)).not.toContain(TIA.account);
    } finally {
      refusedLists.delete(TIA.account);
    }

    const again = await userDataUpdated(TIA, TIA.email, delivery);
    expect(again.status, again.body).toBe(200);
    expect(await assignmentsOf(TIA)).toMatchObject([{ role: 'editor', active: true }]);
    expect((await writtenSince(before)).outbox).toEqual([
      { kind: 'role.active', recipient: TIA.email, queuedBy: 'idp-webhook' },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Rulings 34 and 35: the step-up's class on the page
// ---------------------------------------------------------------------------------------------------------

describe("rulings 34 and 35: the step-up's class on /account/second-factor", () => {
  test('with an empty factor list, a step-up of 16 minutes ago activates nothing; one of 14 minutes ago activates', async () => {
    factorLists.set(LEA.account, []);
    const before = await mark();

    // After the fifteen minutes the class no longer counts: the factor list is asked, and it is empty.
    const asked = managementRequests.length;
    const stale = await browse(await stepUpMadeAgo(LEA.account, 16 * MINUTE), SECOND_FACTOR_PATH);
    expect(stale.status).toBe(200);
    const staleText = textOf(stale.body);
    expect(staleText).toContain(t('account.secondFactor.waiting.title'));
    expect(staleText).toContain(EDITOR_FOR_THE_ORGANISATION);
    expect(staleText).not.toContain(t('account.secondFactor.activated.title'));
    expect(staleText).not.toContain(t('account.secondFactor.done'));
    expect(staleText).not.toContain(t('account.secondFactor.enrolled'));
    expect(stepUpLinkOf(stale.body).searchParams.get('returnTo')).toBe(SECOND_FACTOR_PATH);
    expect(managementRequests.slice(asked)).toContain(
      `GET /api/users/${LEA.account}/mfa-verifications`,
    );
    expect(await mark()).toEqual(before);

    // Within them the class answers, whatever the list says: the role is activated.
    const page = await browse(await stepUpMadeAgo(LEA.account, 14 * MINUTE), SECOND_FACTOR_PATH);
    expect(page.status).toBe(200);
    const pageText = textOf(page.body);
    expect(pageText).toContain(t('account.secondFactor.activated.title'));
    expect(pageText).toContain(EDITOR_FOR_THE_ORGANISATION);
    expect(pageText).toContain(t('account.secondFactor.done'));
    expect(pageText).not.toContain(t('account.secondFactor.enrolled'));
    const rows = await assignmentsOf(LEA);
    expect(rows).toMatchObject([{ role: 'editor', active: true }]);
    const written = await writtenSince(before);
    expect(written.audit).toEqual(
      activations(
        rows.map((row) => row.id),
        { person: LEA.person },
      ),
    );
    expect(written.outbox).toEqual([
      { kind: 'role.active', recipient: LEA.email, queuedBy: LEA.person },
    ]);
  });

  test('with a factor list that answers 503, a step-up of 16 minutes ago is answered 503; one of 14 minutes ago activates', async () => {
    refusedLists.add(PIA.account);
    const before = await mark();

    const stale = await browse(await stepUpMadeAgo(PIA.account, 16 * MINUTE), SECOND_FACTOR_PATH);
    expect(stale.status).toBe(503);
    const staleText = textOf(stale.body);
    expect(staleText).toContain(t('account.secondFactor.unknown'));
    expect(staleText).not.toContain(t('account.secondFactor.activated.title'));
    expect(staleText).not.toContain(t('account.secondFactor.done'));
    expect(await mark()).toEqual(before);

    const page = await browse(await stepUpMadeAgo(PIA.account, 14 * MINUTE), SECOND_FACTOR_PATH);
    expect(page.status).toBe(200);
    const pageText = textOf(page.body);
    expect(pageText).toContain(t('account.secondFactor.activated.title'));
    expect(pageText).toContain(t('account.secondFactor.done'));
    expect(await assignmentsOf(PIA)).toMatchObject([{ role: 'editor', active: true }]);
  });

  test('an ordinary sign-in whose factor list holds a factor is told the account has a second step, not that it signed in with one', async () => {
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, OLE.account);
    const page = await browse(jar, SECOND_FACTOR_PATH);
    expect(page.status).toBe(200);
    const pageText = textOf(page.body);
    expect(pageText).toContain(t('account.secondFactor.activated.title'));
    expect(pageText).toContain(t('account.secondFactor.enrolled'));
    expect(pageText).not.toContain(t('account.secondFactor.done'));
    expect(await assignmentsOf(OLE)).toMatchObject([{ role: 'editor', active: true }]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The page beside its one task
// ---------------------------------------------------------------------------------------------------------

/** The line of a role held for the organisation, as the page lists it. */
function forTheOrganisation(role: 'editor' | 'director'): string {
  return t('account.secondFactor.item', {
    role: t(`roles.role.${role}`),
    scope: t('account.secondFactor.scope.org'),
  });
}

describe('/account/second-factor: what waits, its language, and a database that fails', () => {
  test('a role that ended or was revoked while it waited is not said to wait; the one that still waits is', async () => {
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, GIL.account);
    const page = await browse(jar, SECOND_FACTOR_PATH);
    expect(page.status).toBe(200);
    const pageText = textOf(page.body);
    expect(pageText).toContain(t('account.secondFactor.waiting.title'));
    expect(pageText).toContain(TREASURER_OF_SEASON_A);
    expect(pageText, 'the role that ended').not.toContain(forTheOrganisation('editor'));
    expect(pageText, 'the role that was revoked').not.toContain(forTheOrganisation('director'));
  });

  test('a role that has not begun is written with the day it begins', async () => {
    await withClient(database.urls.admin, (client) =>
      client.query(
        `insert into role_assignment
           (id, person_id, role, scope_type, granted_by, reason, active, starts_at)
         values ($1, $2, 'coordinator', 'org', $3, 'Example: a role that begins later', false,
                 '2031-01-03T09:00:00Z')`,
        [randomUUID(), GIL.person, ANA],
      ),
    );
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, GIL.account);
    const page = await browse(jar, SECOND_FACTOR_PATH);
    expect(page.status).toBe(200);
    const pageText = textOf(page.body);
    expect(pageText).toContain(
      t('account.secondFactor.itemFrom', {
        role: t('roles.role.coordinator'),
        scope: t('account.secondFactor.scope.org'),
        date: 'January 3, 2031',
      }),
    );
    expect(pageText, 'a role that has begun carries no day').toContain(TREASURER_OF_SEASON_A);
    expect(pageText).not.toContain(`${TREASURER_OF_SEASON_A}, from`);
  });

  test('a person whose only roles ended or were revoked is told that none waits, the provider is not asked, and nothing is written', async () => {
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, IDA.account);
    const before = await mark();
    const asked = managementRequests.length;
    const page = await browse(jar, SECOND_FACTOR_PATH);
    expect(page.status).toBe(200);
    const pageText = textOf(page.body);
    expect(pageText).toContain(t('account.secondFactor.none'));
    expect(pageText).not.toContain(t('account.secondFactor.waiting.title'));
    expect(pageText).not.toContain(t('account.secondFactor.activated.title'));
    expect(managementRequests.slice(asked), 'requests to the provider').toEqual([]);
    expect(await mark()).toEqual(before);
  });

  test('the link to the step-up comes back to the page in the language its address named, and no other parameter', async () => {
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, NED.account);
    for (const [query, kept] of [
      ['?lang=ro', '?lang=ro'],
      ['?lang=es&example=1', '?lang=es'],
      ['?lang=xx', ''],
      ['', ''],
    ] as const) {
      const page = await browse(jar, `${SECOND_FACTOR_PATH}${query}`);
      expect(page.status, query).toBe(200);
      const link = stepUpLinkOf(page.body);
      expect(link.searchParams.getAll('returnTo'), query).toEqual([`${SECOND_FACTOR_PATH}${kept}`]);
    }
    // Followed, the step-up comes back to that address.
    const inRomanian = await browse(jar, `${SECOND_FACTOR_PATH}?lang=ro`);
    const link = stepUpLinkOf(inRomanian.body);
    const back = await signInOverHttp(jar, `${link.pathname}${link.search}`, NED.account);
    expect(back).toBe(`${SECOND_FACTOR_PATH}?lang=ro`);
  });

  test('a read of the database that fails is answered 500 with the sentence of a failure, and logged by name and code; nothing is activated', async () => {
    const detail = 'a detail of the test the service does not repeat';
    const jar: Jar = new Map();
    await signInOverHttp(jar, STEP_UP_TO_THE_PAGE, JON.account);
    // A restrictive policy that fails on Jon's assignments, as a fault of the database would; the guard of
    // the page reads the session and the person only.
    await withClient(database.urls.admin, async (client) => {
      await client.query(`create function test_unreadable(who uuid) returns boolean
        language plpgsql as $unreadable$
        begin
          if who = '${JON.person}' then
            raise exception '${detail}: %', who using errcode = '58030';
          end if;
          return true;
        end
        $unreadable$`);
      await client.query('grant execute on function test_unreadable(uuid) to public');
      await client.query(`create policy test_unreadable on role_assignment as restrictive for select
        using (test_unreadable(person_id))`);
    });
    const before = await mark();
    const from = app.output().length;
    try {
      const page = await browse(jar, SECOND_FACTOR_PATH);
      expect(page.status).toBe(500);
      const pageText = textOf(page.body);
      expect(pageText).toContain(t('error.server.title'));
      expect(pageText).toContain(t('error.server.text'));
      expect(pageText).not.toContain(t('account.secondFactor.none'));
      expect(pageText).not.toContain(t('account.secondFactor.done'));
      expect(page.body).not.toContain(detail);

      const lines = await linesOf(from, 'second factor page failed');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: 'error',
        msg: 'second factor page failed',
        code: '58030',
        page: 'account.secondFactor',
        requestId: headerOf(page, 'x-request-id'),
      });
      expect(Object.keys(lines[0] ?? {}).sort()).toEqual([
        'code',
        'error',
        'level',
        'msg',
        'page',
        'requestId',
        'service',
        'time',
      ]);
      const output = app.output().slice(from);
      expect(output).not.toContain(detail);
      expect(output).not.toContain(JON.person);
      expect(await mark()).toEqual(before);
    } finally {
      await withClient(database.urls.admin, async (client) => {
        await client.query('drop policy if exists test_unreadable on role_assignment');
        await client.query('drop function if exists test_unreadable(uuid)');
      });
    }

    // Read again with the database back, the same session activates the role.
    const page = await browse(jar, SECOND_FACTOR_PATH);
    expect(page.status).toBe(200);
    expect(textOf(page.body)).toContain(t('account.secondFactor.activated.title'));
    expect(await assignmentsOf(JON)).toMatchObject([{ role: 'editor', active: true }]);
  });

  test('a role.active the outbox refuses leaves the page at 200 and the role active, and is logged by name, code and count (ruling 26)', async () => {
    const jar: Jar = new Map();
    await signInOverHttp(jar, STEP_UP_TO_THE_PAGE, HAL.account);
    // The outbox of this file's database refuses a row to Hal's address, as a fault of the database would,
    // with a message that names the address.
    await withClient(database.urls.admin, async (client) => {
      await client.query(`create function test_refuse_hal() returns trigger
        language plpgsql as $refuse$
        begin
          if new.recipient = '${HAL.email}' then
            raise exception 'refused by the test: %', new.recipient using errcode = 'P0001';
          end if;
          return new;
        end
        $refuse$`);
      await client.query(`create trigger test_refuse_hal before insert on email_outbox
        for each row execute function test_refuse_hal()`);
    });
    const before = await mark();
    const from = app.output().length;
    try {
      const page = await browse(jar, SECOND_FACTOR_PATH);
      expect(page.status).toBe(200);
      const pageText = textOf(page.body);
      expect(pageText).toContain(t('account.secondFactor.activated.title'));
      expect(pageText).toContain(EDITOR_FOR_THE_ORGANISATION);

      const [row] = await assignmentsOf(HAL);
      expect(row).toMatchObject({ role: 'editor', active: true });
      const written = await writtenSince(before);
      expect(written.audit).toEqual(activations([row?.id ?? ''], { person: HAL.person }));
      expect(written.outbox).toEqual([]);

      const lines = await linesOf(from, 'role.active not queued');
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        level: 'error',
        msg: 'role.active not queued',
        code: 'P0001',
        count: 1,
        page: 'account.secondFactor',
        requestId: headerOf(page, 'x-request-id'),
      });
      expect(Object.keys(lines[0] ?? {}).sort()).toEqual([
        'code',
        'count',
        'error',
        'level',
        'msg',
        'page',
        'requestId',
        'service',
        'time',
      ]);
      const output = app.output().slice(from);
      expect(output).not.toContain(HAL.email);
      expect(output).not.toContain(HAL.person);
      expect(output).not.toContain(row?.id ?? 'no assignment');
    } finally {
      await withClient(database.urls.admin, async (client) => {
        await client.query('drop trigger if exists test_refuse_hal on email_outbox');
        await client.query('drop function if exists test_refuse_hal()');
      });
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// From a refused page of the panel to the step and back, and the address an activation records
// ---------------------------------------------------------------------------------------------------------

/** The links of the main region of a page, by their path and query. */
function waysOf(markup: string): string[] {
  const main = /<main\b[\s\S]*?<\/main>/i.exec(markup)?.[0] ?? '';
  return [...main.matchAll(/<a\b[^>]*\bhref="([^"]*)"/gi)].map((found) => decoded(found[1] ?? ''));
}

describe('a waiting role: the way from a refused page, and the address', () => {
  test('the refusal leads to the step, the step back to the page, and the page opens; the address is recorded', async () => {
    const asked = '/admin/pages?lang=en';
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, VAL.account);
    const refused = await send({
      path: asked,
      headers: { ...cookieHeader(jar), accept: 'text/html', 'x-forwarded-for': clientOf(jar) },
    });
    expect(refused.status).toBe(403);
    const text = textOf(refused.body);
    expect(text).toContain(t('refusedPage.roleWaits.title'));
    expect(text).not.toContain(t('refusedPage.forbidden.title'));
    const [way = '', ...others] = waysOf(refused.body);
    expect(others).toEqual([]);

    // Nothing is active and no address is recorded before the step.
    const page = await browse(jar, way);
    expect(textOf(page.body)).toContain(t('account.secondFactor.waiting.title'));
    expect(waysOf(page.body)).not.toContain(asked);
    expect(await addressOf(VAL)).toBeUndefined();

    const link = stepUpLinkOf(page.body);
    const back = await signInOverHttp(jar, `${link.pathname}${link.search}`, VAL.account);
    const returned = await browse(jar, back);
    expect(textOf(returned.body)).toContain(t('account.secondFactor.activated.title'));
    expect(waysOf(returned.body)).toContain(asked);
    expect((await browse(jar, asked)).status).toBe(200);
    expect(await addressOf(VAL)).toEqual({ email: VAL.email, by: 'provider' });

    // Read again, nothing waits and the way back is there still.
    expect(waysOf((await browse(jar, back)).body)).toContain(asked);
  });

  test('a page to go back to that is not of this service is left out', async () => {
    const jar: Jar = new Map();
    await signInOverHttp(jar, IDENTITY_PATHS.signIn, IDA.account);
    for (const foreign of [
      '//example.net',
      'https://example.net/',
      '/\\example.net',
      '/\t/a.net',
    ]) {
      const page = await browse(
        jar,
        `${SECOND_FACTOR_PATH}?returnTo=${encodeURIComponent(foreign)}`,
      );
      expect(page.status).toBe(200);
      expect(textOf(page.body)).not.toContain(t('account.secondFactor.goOn'));
      expect(waysOf(page.body)).not.toContain(foreign);
      expect(stepUpLinkOf(page.body).searchParams.get('returnTo')).toBe(SECOND_FACTOR_PATH);
    }
  });

  test('an address another person holds stays theirs, and the role becomes active all the same: on the page and by the event', async () => {
    await holdAddressOf(MIA);
    await holdAddressOf(SOL);
    const from = app.output().length;
    const jar: Jar = new Map();
    await signInOverHttp(jar, STEP_UP_TO_THE_PAGE, MIA.account);
    const page = await browse(jar, SECOND_FACTOR_PATH);
    expect(page.status).toBe(200);
    expect(textOf(page.body)).toContain(t('account.secondFactor.activated.title'));
    const event = await userDataUpdated(SOL, SOL.email);
    expect(event.status, event.body).toBe(200);
    for (const who of [MIA, SOL]) {
      expect(await assignmentsOf(who)).toMatchObject([{ role: 'editor', active: true }]);
      expect(await addressOf(who)).toBeUndefined();
      expect(app.output().slice(from)).not.toContain(who.email);
    }
    const lines = await linesOf(from, 'address of an activated person not recorded');
    expect(lines.map((line) => line['code'])).toEqual(['email-held', 'email-held']);
  });

  test('an event records the address it carries, and none when it carries none', async () => {
    expect(await addressOf(RAE)).toEqual({ email: RAE.email, by: 'provider' });
    expect(await addressOf(UMA)).toBeUndefined();
  });

  test('a later visit records the address that was not recorded, though nothing waits, and none for someone whose role still waits', async () => {
    const before = await mark();
    for (const [who, words] of [
      [UMA, 'account.secondFactor.none'],
      [GIL, 'account.secondFactor.waiting.title'],
    ] as const) {
      const jar: Jar = new Map();
      await signInOverHttp(jar, IDENTITY_PATHS.signIn, who.account);
      const page = await browse(jar, SECOND_FACTOR_PATH);
      expect(page.status).toBe(200);
      expect(textOf(page.body)).toContain(t(words));
    }
    expect(await addressOf(UMA)).toEqual({ email: UMA.email, by: 'provider' });
    expect(await addressOf(GIL)).toBeUndefined();
    expect((await writtenSince(before)).outbox).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Test 38
// ---------------------------------------------------------------------------------------------------------

describe('test 38: /account/second-factor read after a step-up', () => {
  test('activates the waiting staff roles under the person own context and says which', async () => {
    const jar: Jar = new Map();
    const before = await mark();
    const back = await signInOverHttp(jar, STEP_UP_TO_THE_PAGE, KIM.account);
    expect(back).toBe(SECOND_FACTOR_PATH);
    const page = await browse(jar, back);
    expect(page.status).toBe(200);
    const pageText = textOf(page.body);
    expect(pageText).toContain(t('account.secondFactor.activated.title'));
    expect(pageText).toContain(EDITOR_FOR_THE_ORGANISATION);
    expect(pageText).toContain(TREASURER_OF_SEASON_A);
    expect(pageText).not.toContain(t('account.secondFactor.none'));
    expect(pageText).not.toContain(t('account.secondFactor.waiting.title'));

    const rows = await assignmentsOf(KIM);
    expect(rows).toMatchObject([
      { role: 'editor', active: true },
      { role: 'treasurer', active: true },
    ]);
    const written = await writtenSince(before);
    expect(written.audit).toEqual(
      activations(
        rows.map((row) => row.id),
        { person: KIM.person },
      ),
    );
    expect(written.outbox).toEqual([
      { kind: 'role.active', recipient: KIM.email, queuedBy: KIM.person },
      { kind: 'role.active', recipient: KIM.email, queuedBy: KIM.person },
    ]);

    // Read again, nothing waits: it says so and writes nothing.
    const again = await mark();
    const reread = await browse(jar, SECOND_FACTOR_PATH);
    expect(reread.status).toBe(200);
    const rereadText = textOf(reread.body);
    expect(rereadText).toContain(t('account.secondFactor.none'));
    expect(rereadText).not.toContain(t('account.secondFactor.activated.title'));
    expect(await mark()).toEqual(again);
  });

  test('a person with nothing waiting is told that none waited, and nothing is written', async () => {
    const jar: Jar = new Map();
    const before = await mark();
    const back = await signInOverHttp(jar, STEP_UP_TO_THE_PAGE, NED.account);
    expect(back).toBe(SECOND_FACTOR_PATH);
    const page = await browse(jar, back);
    expect(page.status).toBe(200);
    const pageText = textOf(page.body);
    expect(pageText).toContain(t('account.secondFactor.none'));
    expect(pageText).not.toContain(t('account.secondFactor.activated.title'));
    expect(await mark()).toEqual(before);
  });

  test('no line the service logged in this file carries an email', () => {
    const output = app.output().toLowerCase();
    for (const who of EVERYONE) expect(output).not.toContain(who.email);
  });
});
