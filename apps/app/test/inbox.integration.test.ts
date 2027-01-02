/**
 * Acceptance test 25 and rulings 25 to 28 of docs/slices/P1-09.md (part 2) under the addresses and the chips of
 * docs/slices/P1-23.md (sections 4 and 10): the inbox at `/messages`, a message of it, whose forms post to
 * `/admin/inbox/<id>`, and the routes, over HTTP against the built service, on a migrated and seeded database of the
 * file's own. What the rendering tests (inbox.render.test.ts) read with stand-ins of the store is read here with the
 * database: whose messages a person is shown, the records of reads and changes, the version of a message,
 * and the email of a reply.
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * Dan, the seed's Director, is given an account here; Sam, the seed's Coordinator of one season, has his.
 * The others are this file's own: Tess, a Treasurer; Theo, a Treasurer who also coordinates the seeded
 * season; Uma, a Treasurer whose route fills more than one page; Noa, a Director whose account has no second
 * factor; Ola, an account without a role. Messages are written by the public site's own function, as
 * `web_ro`. Each test writes the messages it changes, so that no test needs another's. Forms are read from
 * the pages as drawn: a field the rulings leave to the page, such as the addressee of a route, is found by
 * what it offers. Every value is invented.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer as createHttpServer, request as httpRequest, type Server } from 'node:http';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

import { type CookieOptions, type RouteContext } from '@robyrew/astro-logto';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import {
  SEED_CONTACT_MESSAGES,
  SEED_PEOPLE,
  SEED_SEASONS,
} from '../../../packages/db/src/seed/data.ts';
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
const APP_ID = 'inbox-app';
const APP_SECRET = 'inbox-app-secret-0001';
const READER_ID = 'inbox-reader';
const READER_SECRET = 'inbox-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-inbox-test';
const WEB_ORIGIN = 'https://www.example.org';
const REPLY_TO = 'replies@example.org';

/** The browser's language, so that every page is drawn in English. */
const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';
const t = translator('en');

const LIST = '/messages';
/** Where the inbox stood before, which leads on, and where the forms of a message post. */
const POSTS = '/admin/inbox';
/** The section Contact form of Settings, and where its forms post, which leads on when it is read. */
const ROUTES_PATH = '/settings/contact';
const ROUTES_POST = '/admin/inbox/routes';

// ---------------------------------------------------------------------------------------------------------
// The people
// ---------------------------------------------------------------------------------------------------------

/** The id of a person of the seed by the name they go by. */
function seeded(givenName: string): string {
  const person = SEED_PEOPLE.find((each) => each.givenName === givenName);
  if (person === undefined) throw new Error(`The seed has no person named ${givenName}`);
  return person.id;
}

const ANA = seeded('Ana');
const MARA = seeded('Mara');
const DAN = seeded('Dan');
const SAM = seeded('Sam');
const TESS = '5eed0109-0000-4000-8000-000000000501';
const THEO = '5eed0109-0000-4000-8000-000000000502';
const UMA = '5eed0109-0000-4000-8000-000000000503';
const NOA = '5eed0109-0000-4000-8000-000000000504';
const OLA = '5eed0109-0000-4000-8000-000000000505';

/** The people this file adds, each with the roles they hold. */
const ADDED: readonly { id: string; name: string; roles: [string, 'org' | 'season'][] }[] = [
  { id: TESS, name: 'Tess', roles: [['treasurer', 'org']] },
  {
    id: THEO,
    name: 'Theo',
    roles: [
      ['coordinator', 'season'],
      ['treasurer', 'org'],
    ],
  },
  { id: UMA, name: 'Uma', roles: [['treasurer', 'org']] },
  { id: NOA, name: 'Noa', roles: [['director', 'org']] },
  { id: OLA, name: 'Ola', roles: [] },
];

/** The accounts that sign in; Noa's has no second factor. */
const ACCOUNTS = ['dan', 'sam', 'tess', 'theo', 'uma', 'noa', 'ola'] as const;
type Account = (typeof ACCOUNTS)[number];
const NO_FACTOR = 'user-noa';

/** Routes of this file: to the role `treasurer`, to Tess and to Uma. */
const TREASURY = 'treasury';
const TO_TESS = 'to_tess';
const TO_UMA = 'to_uma';

// ---------------------------------------------------------------------------------------------------------
// The stand-in of the provider's list of second factors
// ---------------------------------------------------------------------------------------------------------

/**
 * Answers the reader's two requests as the provider does (apps/app/src/factors.ts): a token, and for every
 * account but Noa's a TOTP entry created in 2020, long before any sign-in of this file.
 */
function startFactors(port: number): Promise<Server> {
  const server = createHttpServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://stand-in.invalid').pathname;
    const answer = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    request.resume();
    request.on('end', () => {
      if (request.method === 'POST' && path === '/oidc/token') {
        answer(200, { access_token: 'inbox-token', expires_in: 3600 });
        return;
      }
      const account = /^\/api\/users\/([^/]+)\/mfa-verifications$/.exec(path)?.[1];
      if (request.method === 'GET' && account !== undefined) {
        answer(
          200,
          account === NO_FACTOR ? [] : [{ type: 'Totp', createdAt: '2020-01-01T00:00:00.000Z' }],
        );
        return;
      }
      answer(404, { code: 'guard.not_found' });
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

/** The settings of `app` this file starts it with, and signs in with in this process. */
function settingsOf(origin: string): Record<string, string> {
  return {
    APP_ORIGIN: origin,
    WEB_ORIGIN,
    ORG_NAME: 'Example Mission',
    MAIL_REPLY_TO: REPLY_TO,
    APP_SESSION_SECRET: SESSION_SECRET,
    IDP_ENDPOINT: provider.endpoint,
    IDP_APP_ID: APP_ID,
    IDP_APP_SECRET: APP_SECRET,
    IDP_WEBHOOK_SIGNING_KEY: 'inbox-signing-key-0001',
    IDP_READER_APP_ID: READER_ID,
    IDP_READER_APP_SECRET: READER_SECRET,
    IDP_MANAGEMENT_RESOURCE: MANAGEMENT_RESOURCE,
    IDP_MANAGEMENT_ENDPOINT: factorsOrigin,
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

/** The `Cookie` header of a browser that signed in as `account`. */
async function signIn(account: string): Promise<string> {
  const auth = createAuth(loadSettings(settingsOf(app.origin)), pool);
  const jar = new Map<string, string>();
  const start = await auth.signIn(contextFor(`${app.origin}${IDENTITY_PATHS.signIn}`, jar));
  const authorization = start.headers.get('location') ?? '';
  const done = await auth.callback(contextFor(provider.authorize(authorization, account), jar));
  expect(done.headers.get('location') ?? '').not.toContain('auth_error');
  const value = jar.get(auth.cookieName);
  if (value === undefined) throw new Error('the sign-in left no session cookie');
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

/** The visible text of markup: without its tags, its style and its script. */
function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const [, name, double, single, bare] = match;
    if (name !== undefined)
      attributes.set(name.toLowerCase(), decoded(double ?? single ?? bare ?? ''));
  }
  return attributes;
}

interface Control {
  tag: 'input' | 'select' | 'textarea' | 'button';
  attributes: Map<string, string>;
  /** The value the browser would send: a text area's content, a select's chosen option. */
  value: string;
  /** The values a select offers; empty for any other control. */
  options: string[];
}

interface Form {
  attributes: Map<string, string>;
  markup: string;
  controls: Control[];
  /** The value of the field `action`, posted hidden or by the submit button. */
  action: string | undefined;
}

/** The options of a select, each with its value and whether it is chosen. */
function optionsOf(markup: string): { value: string; selected: boolean }[] {
  return [...markup.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((match) => {
    const attributes = attributesOf(match[1] ?? '');
    return {
      value: attributes.get('value') ?? textOf(match[2] ?? ''),
      selected: attributes.has('selected'),
    };
  });
}

function controlsOf(markup: string): Control[] {
  const controls: Control[] = [];
  const pattern =
    /<(input|button)\b((?:[^>"']|"[^"]*"|'[^']*')*)>|<(select)\b([^>]*)>([\s\S]*?)<\/select>|<(textarea)\b([^>]*)>([\s\S]*?)<\/textarea>/gi;
  for (const match of markup.matchAll(pattern)) {
    if (match[1] !== undefined) {
      const tag = match[1].toLowerCase() as 'input' | 'button';
      const attributes = attributesOf(match[2] ?? '');
      controls.push({ tag, attributes, value: attributes.get('value') ?? '', options: [] });
    } else if (match[3] !== undefined) {
      const attributes = attributesOf(match[4] ?? '');
      const options = optionsOf(match[5] ?? '');
      const chosen = options.find((option) => option.selected) ?? options[0];
      controls.push({
        tag: 'select',
        attributes,
        value: chosen?.value ?? '',
        options: options.map((option) => option.value),
      });
    } else if (match[6] !== undefined) {
      const attributes = attributesOf(match[7] ?? '');
      // A text area drops the one line break that follows its opening tag.
      controls.push({
        tag: 'textarea',
        attributes,
        value: decoded((match[8] ?? '').replace(/^\r?\n/, '')),
        options: [],
      });
    }
  }
  return controls;
}

/** Every form of a page's main region, with its controls; the frame's sign-out is none of them. */
function formsOf(markup: string): Form[] {
  return [...mainOf(markup).matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map((match) => {
    const inner = match[2] ?? '';
    const controls = controlsOf(inner);
    return {
      attributes: attributesOf(match[1] ?? ''),
      markup: inner,
      controls,
      action: controls.find((control) => control.attributes.get('name') === 'action')?.value,
    };
  });
}

function mainOf(markup: string): string {
  return /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(markup)?.[1] ?? '';
}

/** The page's own part, without the frame, which names the reader and their season. */
function ownPartOf(markup: string): string {
  return /<div class="pn-page">([\s\S]*)<\/main>/i.exec(markup)?.[1] ?? '';
}

function only<T>(found: readonly T[], what: string): T {
  const [one, ...others] = found;
  if (one === undefined || others.length > 0) {
    throw new Error(`${String(found.length)} of ${what}, not one`);
  }
  return one;
}

/** The controls of a form with a name. */
function named(form: Form, name: string): Control[] {
  return form.controls.filter((control) => control.attributes.get('name') === name);
}

function valueOf(form: Form, name: string): string | undefined {
  return named(form, name)[0]?.value;
}

/** The forms that post `action`, in a field of theirs or by one of their buttons, each as that button sends it. */
function posting(markup: string, action: string): Form[] {
  return formsOf(markup)
    .filter((form) => named(form, 'action').some((control) => control.value === action))
    .map((form) => ({ ...form, action }));
}

/** What the page says was just done: the line the heading of the message names. */
function doneOf(markup: string): string {
  return textOfId(markup, 'done-line');
}

/** Every value the forms that post `action` let a person send as `name`. */
function offered(markup: string, action: string, name: string): string[] {
  const values = posting(markup, action)
    .flatMap((form) => named(form, name))
    .flatMap((control) => (control.tag === 'select' ? control.options : [control.value]));
  return [...new Set(values)];
}

/** What a browser sends from `form`: each control with its value, then `changes` over them. */
function bodyOf(form: Form, changes: Record<string, string | null> = {}): URLSearchParams {
  const body = new URLSearchParams();
  for (const control of form.controls) {
    const name = control.attributes.get('name');
    if (name === undefined || control.attributes.has('disabled')) continue;
    const type = control.attributes.get('type') ?? (control.tag === 'button' ? 'submit' : 'text');
    // The button named `action` is the one pressed: the form was found by what one of them says.
    if (type === 'submit' && !(name === 'action' && control.value === form.action)) continue;
    if ((type === 'checkbox' || type === 'radio') && !control.attributes.has('checked')) continue;
    body.append(name, control.value);
  }
  for (const [name, value] of Object.entries(changes)) {
    body.delete(name);
    if (value !== null) body.append(name, value);
  }
  return body;
}

/** The text of the elements of a role, such as `status`; empty when there is none. */
function roleText(markup: string, role: string): string {
  return [
    ...markup.matchAll(new RegExp(`<(\\w+)\\b[^>]*role="${role}"[^>]*>([\\s\\S]*?)</\\1>`, 'gi')),
  ]
    .map((match) => textOf(match[2] ?? ''))
    .join(' ')
    .trim();
}

/** The text of the element whose id is `id`. */
function textOfId(markup: string, id: string): string {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`<(\\w+)\\b[^>]*\\bid="${escaped}"[^>]*>([\\s\\S]*?)</\\1>`).exec(
    markup,
  );
  return textOf(match?.[2] ?? '');
}

/** Checks that a control is marked at fault, with words beside it that its description names. */
function expectFault(markup: string, control: Control | undefined, what: string): void {
  expect(control?.attributes.get('aria-invalid'), `${what} is marked invalid`).toBe('true');
  const said = (control?.attributes.get('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => textOfId(markup, id));
  expect(said.join(''), `${what} is described`).not.toBe('');
}

/** The addresses the page's main region links to. */
function linksOf(markup: string): URL[] {
  return [...mainOf(markup).matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)].flatMap((match) => {
    const href = attributesOf(match[1] ?? '').get('href');
    return href === undefined ? [] : [new URL(href, `${app.origin}${LIST}`)];
  });
}

/** The messages a list links to, in their order, each once. */
function messagesOf(answer: Answer): string[] {
  const ids = linksOf(answer.body).flatMap((url) => {
    const id = /^\/messages\/([0-9a-f]{8}-[0-9a-f-]{27})$/.exec(url.pathname)?.[1];
    return id === undefined ? [] : [id];
  });
  return [...new Set(ids)];
}

// ---------------------------------------------------------------------------------------------------------
// The file's state
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;
let provider: FakeLogto;
let factors: Server;
let factorsOrigin: string;
let pool: pg.Pool;
let web: pg.Pool;
let app: Instance;
const cookies = new Map<Account, string>();

async function admin<T extends pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<T>(text, values);
    return result.rows;
  });
}

/** Writes the people of this file, their roles and its routes through the superuser's address. */
async function writePeople(): Promise<void> {
  // The panel is in the language saved on the person, and the sentences below are the English ones.
  await admin("update person set account_sub = $2, locale = 'en' where id = $1", [DAN, 'user-dan']);
  for (const { id, name, roles } of ADDED) {
    await admin(
      `insert into person (id, given_name, family_name, locale, source, account_sub)
       values ($1, $2, 'Example', 'en', 'staff', $3)`,
      [id, name, `user-${name.toLowerCase()}`],
    );
    for (const [role, scope] of roles) {
      await admin(
        `insert into role_assignment
           (person_id, role, scope_type, season_id, granted_by, reason, active)
         values ($1, $2, $3, $4, $5, 'A role of the inbox test', true)`,
        [id, role, scope, scope === 'season' ? (SEED_SEASONS[0]?.id ?? null) : null, ANA],
      );
    }
  }
  await admin(
    `insert into contact_route (key, label, addressed_role, addressed_person, listed, position) values
       ($1, '{"en": "The treasury"}', 'treasurer', null, true, 20),
       ($2, '{"en": "Write to Tess"}', null, $3, true, 21),
       ($4, '{"en": "Write to Uma"}', null, $5, true, 22)`,
    [TREASURY, TO_TESS, TESS, TO_UMA, UMA],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  await writePeople();
  provider = await startFakeLogto({
    apps: { [APP_ID]: APP_SECRET },
    users: ACCOUNTS.map((name) => ({
      id: `user-${name}`,
      username: `${name}_example`,
      primaryEmail: `${name}@example.org`,
    })),
  });
  const factorsPort = await freePort();
  factors = await startFactors(factorsPort);
  factorsOrigin = `http://127.0.0.1:${String(factorsPort)}`;
  pool = createPool(database.urls.app, 2);
  web = createPool(database.urls.web, 2);
  app = await startApp(await freePort());
  for (const name of ACCOUNTS) cookies.set(name, await signIn(`user-${name}`));
}, LONG_TIMEOUT);

afterAll(async () => {
  await stopApp(app);
  await pool.end();
  await web.end();
  await provider.close();
  await new Promise<void>((resolve) => {
    factors.close(() => {
      resolve();
    });
  });
  await database.drop();
}, LONG_TIMEOUT);

/** A read of `path` as an account. */
function view(who: Account, path: string): Promise<Answer> {
  return send(app, { path, headers: { cookie: cookies.get(who) ?? '' } });
}

/** A post of `body` to `path` as an account, from the service's own origin. */
function post(who: Account, path: string, body: URLSearchParams): Promise<Answer> {
  return send(app, {
    method: 'POST',
    path,
    headers: {
      cookie: cookies.get(who) ?? '',
      'content-type': 'application/x-www-form-urlencoded',
      origin: app.origin,
    },
    body: body.toString(),
  });
}

interface Written {
  route?: string;
  locale?: 'en' | 'ro' | 'es';
  name?: string;
  email?: string;
  body?: string;
  place?: string;
}

const VISITOR_WORDS = 'An example of what a visitor writes to the mission.';

/** Stores a message (a proposal when `place` is given) as the public site does, and gives its id. */
async function write(written: Written = {}): Promise<string> {
  const submission = randomUUID();
  const kind = written.place === undefined ? 'message' : 'location';
  await web.query('select submit_contact_message($1::uuid, $2, $3, $4, $5, $6, $7, $8::jsonb)', [
    submission,
    kind,
    written.route ?? 'general',
    written.locale ?? 'en',
    written.name ?? 'Vera Example',
    written.email ?? 'vera.example@example.org',
    kind === 'message' ? (written.body ?? VISITOR_WORDS) : null,
    kind === 'message'
      ? null
      : JSON.stringify({
          country: 'RO',
          place: written.place,
          site: 'church',
          aim: 'A week of example games for the village.',
          reason: 'The example hall stands empty in the summer.',
        }),
  ]);
  const [row] = await admin<{ id: string }>(
    'select id from contact_message where submission_id = $1',
    [submission],
  );
  if (row === undefined) throw new Error('The message was not stored');
  return row.id;
}

interface State {
  status: string;
  assignee: string | null;
  spam_at: Date | null;
  spam_by: string | null;
  addressed_role: string | null;
  addressed_person: string | null;
  version: number;
}

async function stateOf(id: string): Promise<State> {
  const [row] = await admin<State>(
    `select status, assignee, spam_at, spam_by, addressed_role, addressed_person, version
       from contact_message where id = $1`,
    [id],
  );
  if (row === undefined) throw new Error('The message is gone');
  return row;
}

interface Email {
  id: string;
  kind: string;
  recipient: string;
  locale: string;
  reply_to: string | null;
  subject: string | null;
  body_text: string | null;
  state: string;
  queued_by_person: string | null;
}

/** The emails queued to an address. */
function emailsTo(address: string): Promise<Email[]> {
  return admin<Email>(
    `select id, kind, recipient, locale, reply_to, subject, body_text, state, queued_by_person
       from email_outbox where recipient = $1 order by created_at, id`,
    [address],
  );
}

interface StoredReply {
  author: string;
  body: string;
  outbox_id: string;
}

function repliesTo(id: string): Promise<StoredReply[]> {
  return admin<StoredReply>(
    'select author, body, outbox_id from contact_reply where message_id = $1 order by created_at',
    [id],
  );
}

interface Change {
  actor_person: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  fields: string[];
}

interface Read {
  actor_person: string | null;
  kind: string;
  filter: Record<string, unknown>;
  row_count: number;
}

/** What `work` adds to the trail of changes, and to the records of reads of the messages. */
async function recorded<T>(
  work: () => Promise<T>,
): Promise<{ result: T; changes: Change[]; reads: Read[] }> {
  const [before] = await admin<{ changes: string; reads: string }>(
    `select coalesce((select max(id) from audit_event), 0)::text as changes,
            coalesce((select max(id) from data_access_event), 0)::text as reads`,
  );
  const result = await work();
  const changes = await admin<Change>(
    `select actor_person, action, entity, entity_id, fields from audit_event
      where id > $1 order by id`,
    [before?.changes ?? '0'],
  );
  const reads = await admin<Read>(
    `select actor_person, kind, filter, row_count from data_access_event
      where id > $1 and subject = 'contact_message' order by id`,
    [before?.reads ?? '0'],
  );
  return { result, changes, reads };
}

/** The form of a message that posts `action`, as `who` reads it now. */
async function formOf(who: Account, id: string, action: string): Promise<Form> {
  const answer = await view(who, `${LIST}/${id}`);
  expect(answer.status, `the read of ${id} as ${who}`).toBe(200);
  const [form] = posting(answer.body, action);
  if (form === undefined) throw new Error(`No form of the message posts ${action}`);
  return form;
}

/** Reads a message as `who` and posts its form of `action` with `changes`. */
async function act(
  who: Account,
  id: string,
  action: string,
  changes: Record<string, string>,
): Promise<Answer> {
  return post(who, `${POSTS}/${id}`, bodyOf(await formOf(who, id, action), changes));
}

/** Checks the 303 of an action done on a message: back to it, with `?done=`. */
function expectDone(answer: Answer, id: string, action: string): void {
  expect(answer.status, textOf(mainOf(answer.body))).toBe(303);
  const to = new URL(headerOf(answer, 'location'), app.origin);
  expect(to.origin).toBe(app.origin);
  expect(to.pathname).toBe(`${LIST}/${id}`);
  expect(to.searchParams.get('done')).toBe(action);
  expect(headerOf(answer, 'cache-control')).toContain('no-store');
}

/** A message of the seed by the name of who sent it. */
function seededMessage(name: string): string {
  const message = SEED_CONTACT_MESSAGES.find((each) => each.name.startsWith(name));
  if (message === undefined) throw new Error(`The seed has no message from ${name}`);
  return message.id;
}

const NORA = seededMessage('Nora');
const RADU = seededMessage('Radu');
const OFFERS = seededMessage('Best Offers');
const PILAR = seededMessage('Pilar');

// ---------------------------------------------------------------------------------------------------------
// 25. Who is let in
// ---------------------------------------------------------------------------------------------------------

describe('25. the guards of the inbox, end to end', () => {
  const add = new URLSearchParams({
    action: 'save',
    do: 'remove',
    key: TREASURY,
    expected: '1',
  });

  test('25. a Director reads the list, a message and the routes', async () => {
    for (const path of [LIST, `${LIST}/${NORA}`, ROUTES_PATH]) {
      const answer = await view('dan', path);
      expect(answer.status, `GET ${path}: ${textOf(answer.body).slice(0, 300)}`).toBe(200);
      expect(headerOf(answer, 'cache-control'), path).toContain('no-store');
      expect(headerOf(answer, 'x-robots-tag'), path).toContain('noindex');
      // The list of the routes counts its changes with a script.
      if (path !== ROUTES_PATH) expect(mainOf(answer.body), path).not.toMatch(/<script\b/i);
    }
  });

  test('P1-23, 4. the old addresses lead a Director on in one step, with what the address says', async () => {
    for (const [path, to] of [
      [`${POSTS}?spam=yes`, `${LIST}?spam=yes`],
      [`${POSTS}/${NORA}?assignee=me`, `${LIST}/${NORA}?assignee=me`],
      [`${ROUTES_POST}?done=save&subject=general`, `${ROUTES_PATH}?done=save&subject=general`],
    ] as const) {
      const answer = await view('dan', path);
      expect(answer.status, path).toBe(303);
      const target = new URL(headerOf(answer, 'location'), app.origin);
      expect(`${target.pathname}${target.search}`).toBe(to);
    }
  });

  test('P1-23, 4. the place itself is "For me" for whoever does not answer the inbox, and reads no message', async () => {
    const { changes, reads } = await recorded(async () => {
      // Noa is a Director whose account has no second factor.
      for (const who of ['sam', 'ola', 'noa'] as const) {
        const answer = await view(who, LIST);
        expect(answer.status, who).toBe(200);
        const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(answer.body)?.[1] ?? '';
        expect(textOf(title), who).toContain(t('app.view.forMe'));
        expect(messagesOf(answer), who).toEqual([]);
        expect(answer.body, who).not.toContain('Nora');
      }
    });
    expect(changes).toEqual([]);
    expect(reads).toEqual([]);
  });

  test('25. a Coordinator of one season alone, and an account without a role, are refused a message and the routes', async () => {
    const { changes, reads } = await recorded(async () => {
      for (const who of ['sam', 'ola'] as const) {
        for (const path of [
          POSTS,
          `${POSTS}/${NORA}`,
          `${LIST}/${NORA}`,
          ROUTES_PATH,
          ROUTES_POST,
        ]) {
          const answer = await view(who, path);
          expect(answer.status, `GET ${path} as ${who}`).toBe(403);
          expect(answer.body, `GET ${path} as ${who}`).toContain('forbidden');
          expect(answer.body).not.toContain('Nora');
        }
        for (const path of [`${POSTS}/${NORA}`, ROUTES_POST]) {
          expect((await post(who, path, add)).status, `POST ${path} as ${who}`).toBe(403);
        }
      }
    });
    expect(changes).toEqual([]);
    expect(reads).toEqual([]);
  });

  test('25. a Director without a second factor is told so', async () => {
    for (const path of [POSTS, `${LIST}/${NORA}`, ROUTES_PATH]) {
      const answer = await view('noa', path);
      expect(answer.status, path).toBe(403);
      expect(answer.body, path).toContain('second-factor');
    }
  });

  test('25. a visitor is sent to the sign-in from a page, and a post of theirs is 401', async () => {
    for (const path of [LIST, `${LIST}/${NORA}`, ROUTES_PATH]) {
      const answer = await send(app, { path });
      expect([302, 303], path).toContain(answer.status);
      // The card of the door, which knows the way back (docs/slices/P1-23.md, section 2).
      const door = new URL(headerOf(answer, 'location'), app.origin);
      expect(door.pathname, path).toBe('/');
      expect(door.searchParams.get('returnTo'), path).toBe(path);
    }
    const written = await send(app, {
      method: 'POST',
      path: `${POSTS}/${NORA}`,
      headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'action=status&status=closed&expected=1',
    });
    expect(written.status).toBe(401);
    expect((await stateOf(NORA)).version).toBe(1);
  });

  test('25. a Treasurer is refused the routes, by a read and by a post, and nothing is removed', async () => {
    for (const who of ['tess', 'theo'] as const) {
      expect((await view(who, ROUTES_PATH)).status, who).toBe(403);
      expect((await post(who, ROUTES_POST, add)).status, who).toBe(403);
    }
    expect(await admin('select key from contact_route where key = $1', [TREASURY])).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 25. The list
// ---------------------------------------------------------------------------------------------------------

describe('25. the list, over the database', () => {
  test('25. a Director sees every message but the spam, and under its chip the spam alone', async () => {
    const all = messagesOf(await view('dan', LIST));
    expect(all).toEqual(expect.arrayContaining([NORA, RADU, PILAR]));
    expect(all).not.toContain(OFFERS);
    // What waits for an answer first, the newest of it before the older; then what was answered.
    expect(all.filter((id) => [NORA, RADU, PILAR].includes(id))).toEqual([PILAR, NORA, RADU]);
    const marked = messagesOf(await view('dan', `${LIST}?spam=yes`));
    expect(marked).toContain(OFFERS);
    for (const id of [NORA, RADU, PILAR]) expect(marked).not.toContain(id);
  });

  test('25. the address of a sender is on no list', async () => {
    const id = await write({ email: 'hidden.example@example.org', name: 'Hidden Example' });
    for (const query of ['', '?spam=yes', '?assignee=me']) {
      const { body } = await view('dan', `${LIST}${query}`);
      for (const { email } of SEED_CONTACT_MESSAGES)
        expect(decoded(body), query).not.toContain(email);
      expect(decoded(body), query).not.toContain('hidden.example@example.org');
    }
    // The message itself shows it.
    expect(textOf((await view('dan', `${LIST}/${id}`)).body)).toContain(
      'hidden.example@example.org',
    );
  });

  test('25. a Treasurer sees what is addressed to them or to their role, and nothing else', async () => {
    const toRole = await write({ route: TREASURY, name: 'Tina Example' });
    const toTess = await write({ route: TO_TESS });
    const toUma = await write({ route: TO_UMA });
    const toTeam = await write({});
    const tess = messagesOf(await view('tess', LIST));
    expect(tess).toEqual(expect.arrayContaining([toRole, toTess]));
    for (const id of [toUma, toTeam, NORA, RADU, PILAR]) expect(tess).not.toContain(id);
    expect(messagesOf(await view('dan', LIST))).toEqual(
      expect.arrayContaining([toRole, toTess, toUma, toTeam]),
    );
    // Neither does a chip.
    expect(messagesOf(await view('tess', `${LIST}?spam=yes`))).not.toContain(OFFERS);
  });

  // Ruling 15: only an assignment that reaches the organisation opens the inbox. Theo holds the role
  // `coordinator` for one season, which makes a message to the role `coordinator` no message to him.
  test('25. a Treasurer who also coordinates one season sees what a Treasurer sees, and no more', async () => {
    const toRole = await write({ route: TREASURY });
    const toTess = await write({ route: TO_TESS });
    const toTeam = await write({});
    const answer = await view('theo', LIST);
    expect(answer.status).toBe(200);
    const theo = messagesOf(answer);
    expect(theo).toContain(toRole);
    for (const id of [toTess, RADU]) {
      expect(theo).not.toContain(id);
      expect((await view('theo', `${LIST}/${id}`)).status, id).toBe(404);
    }
    for (const [what, id] of [
      ['a message to the role coordinator', toTeam],
      ['a proposal', PILAR],
    ] as const) {
      expect(theo, `${what} on the list`).not.toContain(id);
      expect((await view('theo', `${LIST}/${id}`)).status, what).toBe(404);
    }
  });

  test('25. a message addressed to another is the 404 of one that does not exist', async () => {
    const own = await write({ route: TO_TESS });
    const absent = await view('tess', `${LIST}/${randomUUID()}`);
    expect(absent.status).toBe(404);
    expect((await view('tess', `${LIST}/${own}`)).status, 'one of their own').toBe(200);
    for (const [who, path] of [
      ['tess', `${LIST}/${NORA}`],
      ['theo', `${LIST}/${own}`],
      ['tess', `${LIST}/not-an-id`],
    ] as const) {
      const answer = await view(who, path);
      expect(answer.status, `${path} as ${who}`).toBe(404);
      expect(textOf(ownPartOf(answer.body)), path).toBe(textOf(ownPartOf(absent.body)));
      expect(textOf(ownPartOf(answer.body)), path).not.toBe('');
    }
    const { result, changes } = await recorded(() =>
      post(
        'tess',
        `${POSTS}/${NORA}`,
        new URLSearchParams({ action: 'status', status: 'closed', expected: '1' }),
      ),
    );
    expect(result.status).toBe(404);
    expect(result.body).not.toContain('Nora');
    expect(changes).toEqual([]);
    expect((await stateOf(NORA)).status).toBe('new');
  });

  test('P1-23, 10. the chips narrow the list, and a value that names nothing is read as absent', async () => {
    const own = await write({ name: 'Olga Example' });
    await admin(
      `update contact_message set status = 'open', assignee = $2, version = version + 1
        where id = $1`,
      [own, DAN],
    );
    const given = await write({ name: 'Greta Example' });
    await admin('update contact_message set assignee = $2, version = version + 1 where id = $1', [
      given,
      MARA,
    ]);
    const closed = await write({ name: 'Cora Example' });
    await admin(
      `update contact_message set status = 'closed', version = version + 1 where id = $1`,
      [closed],
    );
    const known = [own, given, closed, NORA, RADU, PILAR];
    const expectShown = async (query: string, ...ids: string[]): Promise<void> => {
      const answer = await view('dan', `${LIST}?${query}`);
      expect(answer.status, query).toBe(200);
      const found = messagesOf(answer);
      expect(
        known.filter((id) => found.includes(id)),
        query,
      ).toEqual(known.filter((id) => ids.includes(id)));
    };
    await expectShown('assignee=me', own, RADU);
    await expectShown('status=closed', closed);
    // The filters the inbox had beside the chips narrow nothing.
    await expectShown('status=open&kind=location', ...known);
    await expectShown(`assignee=${MARA}`, ...known);
    await expectShown('status=later&assignee=everyone&spam=perhaps&page=zero', ...known);
  });

  test('25. fifty a page, the newest first; a page beyond the last is empty with a way back', async () => {
    const ids: string[] = [];
    for (let index = 0; index < 51; index += 1) ids.push(await write({ route: TO_UMA }));
    ids.reverse();
    const uma = async (query: string): Promise<Answer> => {
      const answer = await view('uma', `${LIST}${query}`);
      expect(answer.status, query).toBe(200);
      return answer;
    };
    const first = await uma('');
    const shown = messagesOf(first);
    expect(shown).toHaveLength(50);
    expect(shown.filter((id) => ids.includes(id))).toEqual(ids.slice(0, shown.length));
    const next = linksOf(first.body).find((url) => url.searchParams.get('page') === '2');
    expect(next?.pathname).toBe(LIST);
    const second = messagesOf(await uma(next?.search ?? ''));
    expect(second).toContain(ids[50]);
    expect(second.filter((id) => shown.includes(id))).toEqual([]);
    const beyond = await uma('?page=9');
    expect(messagesOf(beyond)).toEqual([]);
    const back = linksOf(beyond.body).filter(
      (url) => url.pathname === LIST && !url.searchParams.has('page'),
    );
    expect(back.length, 'a link back to the first page').toBeGreaterThan(0);
    // A number beyond what the database counts to is no failure either.
    await uma('?page=99999999999');
  });

  test('25. one list is one record of a read, with its filter and the rows it gave', async () => {
    for (const [query, filter] of [
      ['', { spam: false }],
      ['?assignee=me', { spam: false, assignee: 'me' }],
      ['?status=closed', { spam: false, status: 'closed' }],
      ['?spam=yes', { spam: true }],
    ] as const) {
      const { result, changes, reads } = await recorded(() => view('dan', `${LIST}${query}`));
      expect(result.status).toBe(200);
      const read = only(reads, `records of the list ${query}`);
      expect(read).toMatchObject({ actor_person: DAN, kind: 'read' });
      expect(read.row_count).toBe(messagesOf(result).length);
      const { page = 1, ...rest } = read.filter;
      expect(page).toBe(1);
      expect(rest).toEqual(filter);
      expect(changes, 'a list changes nothing').toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 26. A message
// ---------------------------------------------------------------------------------------------------------

describe('26. a message, over the database', () => {
  test('26. opening one is a record of its read and one of the list beside it, and changes nothing of it', async () => {
    const id = await write();
    const before = await stateOf(id);
    const { result, changes, reads } = await recorded(() => view('dan', `${LIST}/${id}`));
    expect(result.status).toBe(200);
    expect(reads).toHaveLength(2);
    expect(
      only(
        reads.filter((read) => 'id' in read.filter),
        'records of the message',
      ),
    ).toEqual({ actor_person: DAN, kind: 'read', filter: { id }, row_count: 1 });
    expect(
      only(
        reads.filter((read) => !('id' in read.filter)),
        'records of the list',
      ),
    ).toMatchObject({ actor_person: DAN, kind: 'read', filter: { spam: false } });
    expect(changes).toEqual([]);
    expect(await stateOf(id)).toEqual(before);
  });

  test('26. what a visitor wrote reaches the page as text', async () => {
    const body =
      'An example <script>alert(1)</script> and <img src="x" onerror="alert(2)"> & "more".';
    const id = await write({ body, name: 'Vera <b>Bold</b>' });
    const answer = await view('dan', `${LIST}/${id}`);
    const main = mainOf(answer.body);
    expect(textOf(main)).toContain(body);
    expect(textOf(main)).toContain('Vera <b>Bold</b>');
    expect(main).not.toMatch(/<script\b/i);
    expect(main).not.toMatch(/<img\b/i);
  });

  test("39. the title of the document names the kind alone, the page's heading the place, and the record's its sender", async () => {
    for (const [written, kind, name] of [
      [{ name: 'Titus Example' }, 'message', 'Titus Example'],
      [
        { name: 'Titus Example', route: 'location', place: 'Example Village' },
        'location',
        'Offers a place in Example Village',
      ],
    ] as const) {
      const { body } = await view('dan', `${LIST}/${await write(written)}`);
      const title = textOf(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] ?? '');
      expect(title).toContain(t(`inbox.kind.${kind}`));
      expect(title).not.toContain('Titus');
      const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(mainOf(body))?.[1] ?? '';
      expect(textOf(heading)).toBe(t('panel.place.messages'));
      const records = [...mainOf(body).matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)].map((each) =>
        textOf(each[1] ?? ''),
      );
      expect(records).toContain(name);
      expect(textOf(mainOf(body))).toContain('Titus Example');
    }
  });

  test('26. the seeded proposal shows what was proposed, and the seeded thread its reply', async () => {
    const proposal = textOf(mainOf((await view('dan', `${LIST}/${PILAR}`)).body));
    for (const words of [
      'Pilar Example',
      'pilar.example@example.org',
      '+34 600 000 000',
      'Spain',
      'Example Region',
      'Example Village',
      t('proposal.site.school'),
      'Un patio cubierto y cuatro aulas',
      'Una semana de juegos',
      'En el pueblo no hay actividades',
    ]) {
      expect(proposal).toContain(words);
    }
    const answered = textOf(mainOf((await view('dan', `${LIST}/${RADU}`)).body));
    expect(answered).toContain('Spune-ne în ce zi putem vorbi');
    expect(answered).toContain('Dan Example');
    expect(answered).toMatch(/19 Nov(?: 2026)?, 10:05/);
  });

  /** The people the assign form of a new message to `route` offers, as Dan reads it. */
  async function offeredFor(route: string): Promise<string[]> {
    const id = await write({ route });
    const { body } = await view('dan', `${LIST}/${id}`);
    return offered(body, 'assign', 'assignee').filter((value) => /^[0-9a-f-]{36}$/.test(value));
  }

  test('26. the assignees offered are those the message is open to', async () => {
    const plainly = [ANA, MARA, DAN, NOA];
    for (const [route, readers] of [
      ['general', plainly],
      // The seed's own Treasurer (docs/slices/P4-06.md) reads the route beside the two of this file.
      [TREASURY, [...plainly, TESS, UMA, seeded('Teo')]],
      [TO_TESS, [...plainly, TESS]],
    ] as const) {
      // Theo, who holds two roles, is read in the test below.
      const people = (await offeredFor(route)).filter((person) => person !== THEO);
      expect(people.sort(), route).toEqual([...readers].sort());
    }
  });

  test('26. a Treasurer who also coordinates one season is offered as a Treasurer is (ruling 15)', async () => {
    expect(await offeredFor(TREASURY)).toContain(THEO);
    expect(await offeredFor(TO_TESS)).not.toContain(THEO);
    expect(await offeredFor('general')).not.toContain(THEO);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 27. The actions
// ---------------------------------------------------------------------------------------------------------

describe('27. each action is a 303 and one entry of the trail', () => {
  /** Runs one action and checks its answer and its one entry, by the names of the fields. */
  async function expectOneChange(
    id: string,
    action: string,
    changed: Record<string, string>,
    entry: { action: string; fields: string[] },
  ): Promise<void> {
    const form = await formOf('dan', id, action);
    const { result, changes } = await recorded(() =>
      post('dan', `${POSTS}/${id}`, bodyOf(form, changed)),
    );
    expectDone(result, id, action);
    const change = only(changes, `entries of ${action}`);
    expect(change).toMatchObject({
      actor_person: DAN,
      action: entry.action,
      entity: 'contact_message',
      entity_id: id,
    });
    expect(change.fields).toEqual(entry.fields);
    const after = await view('dan', headerOf(result, 'location'));
    expect(after.status).toBe(200);
    expect(doneOf(after.body), `what is said after ${action}`).not.toBe('');
  }

  test('27. assign, spam and status, one after the other on one message', async () => {
    const id = await write();
    await expectOneChange(
      id,
      'assign',
      { assignee: MARA },
      { action: 'contact_message.assign', fields: ['assignee'] },
    );
    expect(await stateOf(id)).toMatchObject({ assignee: MARA, version: 2 });
    await expectOneChange(
      id,
      'spam',
      { spam: 'yes' },
      { action: 'contact_message.spam', fields: ['spam_at', 'spam_by', 'status'] },
    );
    expect(await stateOf(id)).toMatchObject({ status: 'closed', spam_by: DAN, version: 3 });
    expect(messagesOf(await view('dan', LIST))).not.toContain(id);
    expect(messagesOf(await view('dan', `${LIST}?spam=yes`))).toContain(id);
    const marked = await view('dan', `${LIST}/${id}`);
    expect(offered(marked.body, 'reply', 'body')).toEqual([]);
    expect(offered(marked.body, 'status', 'status')).not.toContain('open');
    await expectOneChange(
      id,
      'spam',
      { spam: 'no' },
      { action: 'contact_message.spam', fields: ['spam_at', 'spam_by'] },
    );
    expect(await stateOf(id)).toMatchObject({ status: 'closed', spam_at: null, version: 4 });
    for (const [status, version] of [
      ['open', 5],
      ['closed', 6],
    ] as const) {
      await expectOneChange(
        id,
        'status',
        { status },
        { action: 'contact_message.status', fields: ['status'] },
      );
      expect(await stateOf(id)).toMatchObject({ status, version });
    }
  });

  test('27. a message is given to nobody again', async () => {
    const id = await write();
    expectDone(await act('dan', id, 'assign', { assignee: MARA }), id, 'assign');
    const { body } = await view('dan', `${LIST}/${id}`);
    const nobody = only(
      offered(body, 'assign', 'assignee').filter((value) => !/^[0-9a-f-]{36}$/.test(value)),
      'values for nobody',
    );
    expectDone(await act('dan', id, 'assign', { assignee: nobody }), id, 'assign');
    expect((await stateOf(id)).assignee).toBeNull();
  });

  test('27. a Treasurer changes a message addressed to them', async () => {
    const id = await write({ route: TREASURY });
    const form = await formOf('theo', id, 'status');
    const { result, changes } = await recorded(() =>
      post('theo', `${POSTS}/${id}`, bodyOf(form, { status: 'closed' })),
    );
    expectDone(result, id, 'status');
    expect(only(changes, 'entries').actor_person).toBe(THEO);
    expect((await stateOf(id)).status).toBe('closed');
  });
});

describe('27. an action refused changes nothing and records nothing', () => {
  async function expectRefused(
    id: string,
    body: URLSearchParams,
    status: number,
    who: Account = 'dan',
  ): Promise<Answer> {
    const before = await stateOf(id);
    const { result, changes } = await recorded(() => post(who, `${POSTS}/${id}`, body));
    expect(result.status, textOf(mainOf(result.body)).slice(0, 400)).toBe(status);
    expect(headerOf(result, 'location')).toBe('');
    expect(changes).toEqual([]);
    expect(await stateOf(id)).toEqual(before);
    return result;
  }

  test('27. stale: 409, with the message as it is now', async () => {
    const id = await write();
    const read = await formOf('dan', id, 'status');
    expectDone(await act('dan', id, 'assign', { assignee: MARA }), id, 'assign');
    const answer = await expectRefused(id, bodyOf(read, { status: 'closed' }), 409);
    const [again] = posting(answer.body, 'status');
    expect(again === undefined ? undefined : valueOf(again, 'expected')).toBe('2');
    expect(offered(answer.body, 'status', 'status')).toEqual(['closed']);
  });

  test('27. a move decision 16 does not list, and a reopening of spam, are 409', async () => {
    const id = await write();
    await expectRefused(
      id,
      new URLSearchParams({ action: 'status', status: 'new', expected: '1' }),
      409,
    );
    await expectRefused(
      OFFERS,
      new URLSearchParams({ action: 'status', status: 'open', expected: '2' }),
      409,
    );
  });

  test('27. a person the message is not open to is 422, said over the message', async () => {
    const id = await write();
    const form = await formOf('dan', id, 'assign');
    for (const person of [TESS, SAM, randomUUID(), 'everyone']) {
      const answer = await expectRefused(id, bodyOf(form, { assignee: person }), 422);
      expect(roleText(mainOf(answer.body), 'alert'), person).toContain(t('inbox.fault.assignee'));
    }
  });

  test('27. a post that names no action is 400', async () => {
    const id = await write();
    await expectRefused(id, new URLSearchParams({ expected: '1' }), 400);
    await expectRefused(id, new URLSearchParams({ action: 'remove', expected: '1' }), 400);
  });
});

describe('27. a reply', () => {
  const ANSWER = 'Dragă Vera,\n\nAcesta este un exemplu de răspuns: 1 < 2 & gata.';
  /** What the server writes under Dan's answers. */
  const SIGNATURE = '\n\nDan Example,\nExample Mission';

  /** An address of its own, so that the emails queued to it are one message's. */
  function address(): string {
    return `visitor.${randomUUID().slice(0, 8)}@example.org`;
  }

  test('27. is queued once, in the visitor’s language, with MAIL_REPLY_TO, and kept in the thread', async () => {
    const email = address();
    const id = await write({ email, locale: 'ro' });
    const form = await formOf('dan', id, 'reply');
    // A browser sends the line breaks of a text area as CR LF.
    const body = bodyOf(form, { body: ANSWER.replaceAll('\n', '\r\n') });
    const { result, changes } = await recorded(() => post('dan', `${POSTS}/${id}`, body));
    expectDone(result, id, 'reply');

    const queued = only(await emailsTo(email), 'emails to the visitor');
    expect(queued).toMatchObject({
      kind: 'contact.reply',
      locale: 'ro',
      reply_to: REPLY_TO,
      subject: translator('ro')('email.contact.reply.subject'),
      state: 'queued',
      queued_by_person: DAN,
    });
    expect(queued.body_text).toContain('Acesta este un exemplu de răspuns: 1 < 2 & gata.');
    expect(queued.body_text).toContain(SIGNATURE);
    expect(queued.body_text).not.toContain(VISITOR_WORDS);

    expect(await repliesTo(id)).toEqual([
      { author: DAN, body: `${ANSWER}${SIGNATURE}`, outbox_id: queued.id },
    ]);
    expect(await stateOf(id)).toMatchObject({ status: 'open', version: 2 });
    const change = only(changes, 'entries of the reply');
    expect(change).toMatchObject({
      actor_person: DAN,
      action: 'contact_reply.create',
      entity: 'contact_reply',
    });
    expect(change.fields).toEqual(['message_id', 'author', 'body', 'outbox_id', 'status']);
    const thread = textOf(mainOf((await view('dan', headerOf(result, 'location'))).body));
    expect(thread).toContain('Acesta este un exemplu de răspuns: 1 < 2 & gata.');

    // The same form sent a second time is stale: one email, one reply.
    expect((await post('dan', `${POSTS}/${id}`, body)).status).toBe(409);
    expect(await emailsTo(email)).toHaveLength(1);
    expect(await repliesTo(id)).toHaveLength(1);
  });

  test('27. a Treasurer answers a message addressed to them, in English to an English visitor', async () => {
    const email = address();
    const id = await write({ email, route: TO_TESS });
    expectDone(await act('tess', id, 'reply', { body: 'An example answer.' }), id, 'reply');
    expect(only(await emailsTo(email), 'emails to the visitor')).toMatchObject({
      locale: 'en',
      reply_to: REPLY_TO,
      queued_by_person: TESS,
    });
  });

  test('P1-22, 3.7. Send and close sends the answer and closes the message in one transaction', async () => {
    const email = address();
    const id = await write({ email });
    const form = await formOf('dan', id, 'reply-close');
    const { result, changes } = await recorded(() =>
      post('dan', `${POSTS}/${id}`, bodyOf(form, { body: ANSWER })),
    );
    expectDone(result, id, 'reply-close');
    expect(await stateOf(id)).toMatchObject({ status: 'closed', version: 3 });
    expect(changes.map(({ action }) => action).sort()).toEqual([
      'contact_message.status',
      'contact_reply.create',
    ]);
    expect(await emailsTo(email)).toHaveLength(1);
    expect(doneOf((await view('dan', headerOf(result, 'location'))).body)).toContain(
      'The message is closed.',
    );
  });

  test('P1-22, 3.7. a row says who answered, and stands under what was answered', async () => {
    const id = await write({ email: address(), name: 'Rita Example' });
    expectDone(await act('dan', id, 'assign', { assignee: DAN }), id, 'assign');
    expectDone(await act('dan', id, 'reply', { body: 'An example answer.' }), id, 'reply');
    const groups = [
      ...mainOf((await view('dan', `${LIST}?assignee=me`)).body).matchAll(
        /<section class="in-group"[^>]*>([\s\S]*?)<\/section>/g,
      ),
    ].map((group) => textOf(group[1] ?? ''));
    const holding = only(
      groups.filter((group) => group.includes('Rita Example')),
      'groups with the message',
    );
    expect(holding).toMatch(/^Answered/);
    expect(holding).toContain('You answered');
  });

  /** Posts a reply that is refused: the status, the text typed on the page, no email and no reply. */
  async function expectNotSent(
    id: string,
    email: string,
    body: URLSearchParams,
    status: number,
  ): Promise<Answer> {
    const before = { state: await stateOf(id), replies: await repliesTo(id) };
    const emails = await emailsTo(email);
    const { result, changes } = await recorded(() => post('dan', `${POSTS}/${id}`, body));
    expect(result.status, textOf(mainOf(result.body)).slice(0, 400)).toBe(status);
    expect(textOf(mainOf(result.body)), 'the text typed is kept').toContain(
      (body.get('body') ?? '').trim().replace(/\s+/g, ' '),
    );
    expect(changes).toEqual([]);
    expect({ state: await stateOf(id), replies: await repliesTo(id) }).toEqual(before);
    expect(await emailsTo(email)).toEqual(emails);
    return result;
  }

  test('27. a stale one sends nothing, keeps the text typed and shows the newer reply', async () => {
    const email = address();
    const id = await write({ email });
    const form = await formOf('dan', id, 'reply');
    expectDone(await act('dan', id, 'reply', { body: 'The first example answer.' }), id, 'reply');
    const answer = await expectNotSent(id, email, bodyOf(form, { body: ANSWER }), 409);
    expect(textOf(mainOf(answer.body))).toContain('The first example answer.');
    expect(roleText(mainOf(answer.body), 'alert')).toBe(t('inbox.refused.replyStale'));
    const again = only(posting(answer.body, 'reply'), 'reply forms');
    expect(valueOf(again, 'body')).toBe(ANSWER);
    expect(valueOf(again, 'expected')).toBe('2');
    // Sent again from there, it goes.
    expectDone(await post('dan', `${POSTS}/${id}`, bodyOf(again)), id, 'reply');
    expect(await emailsTo(email)).toHaveLength(2);
  });

  test('36. a long one in any script is read and sent, past the size of the other staff forms', async () => {
    const email = address();
    const id = await write({ email });
    // Seven paragraphs of Gothic letters, each four bytes and twelve characters of a form's body.
    const long = Array.from({ length: 7 }, () => '\u{10330}'.repeat(900)).join('\n\n');
    const body = bodyOf(await formOf('dan', id, 'reply'), { body: long });
    expect(body.toString().length).toBeGreaterThan(65_536);
    expectDone(await post('dan', `${POSTS}/${id}`, body), id, 'reply');
    expect((await repliesTo(id)).map((stored) => stored.body === `${long}${SIGNATURE}`)).toEqual([
      true,
    ]);
    expect(await emailsTo(email)).toHaveLength(1);
  });

  test('27. one the email does not take is 422 beside its field, the text kept', async () => {
    const email = address();
    const id = await write({ email });
    const form = await formOf('dan', id, 'reply');
    // An email of an answer takes eight paragraphs, and the signature is the last of them.
    const eight = Array.from({ length: 8 }, (_, index) => `Part ${String(index + 1)}.`).join(
      '\n\n',
    );
    for (const typed of [eight, 'x'.repeat(1001), '   ']) {
      const answer = await expectNotSent(id, email, bodyOf(form, { body: typed }), 422);
      const again = only(posting(answer.body, 'reply'), 'reply forms');
      expect(valueOf(again, 'body')).toBe(typed);
      expectFault(answer.body, named(again, 'body')[0], 'the text of the reply');
    }
  });

  test('27. one to a closed message or to spam is 409, the text kept, and nothing is sent', async () => {
    const closed = { email: address(), action: 'status', changes: { status: 'closed' } };
    const spam = { email: address(), action: 'spam', changes: { spam: 'yes' } };
    for (const { email, action, changes } of [closed, spam]) {
      const id = await write({ email });
      const form = await formOf('dan', id, 'reply');
      expectDone(await act('dan', id, action, changes), id, action);
      await expectNotSent(id, email, bodyOf(form, { body: ANSWER, expected: '2' }), 409);
    }
  });

  test('27. a failure of the outbox takes the reply back and is 500, the text kept', async () => {
    const email = address();
    const id = await write({ email });
    const form = await formOf('dan', id, 'reply');
    await admin(
      `create function inbox_test_refuse() returns trigger language plpgsql as $$
       begin
         raise exception 'an example failure for %', new.recipient using errcode = 'P0042';
       end $$`,
    );
    await admin(
      `create trigger inbox_test_refuse before insert on email_outbox
         for each row execute function inbox_test_refuse()`,
    );
    const logged = app.output().length;
    try {
      const answer = await expectNotSent(id, email, bodyOf(form, { body: ANSWER }), 500);
      expect(answer.body).not.toContain('an example failure');
    } finally {
      await admin('drop trigger inbox_test_refuse on email_outbox');
      await admin('drop function inbox_test_refuse()');
    }
    const lines = app.output().slice(logged);
    expect(lines).toContain('P0042');
    expect(lines).not.toContain('an example failure');
    expect(lines).not.toContain(email);
    expect(lines).not.toContain('exemplu de răspuns');
    // The same form is taken once the outbox takes it: nothing of the first attempt stayed.
    expectDone(await post('dan', `${POSTS}/${id}`, bodyOf(form, { body: ANSWER })), id, 'reply');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 28. The routes
// ---------------------------------------------------------------------------------------------------------

interface StoredRoute {
  key: string;
  label: Record<string, string> | null;
  addressed_person: string | null;
  addressed_role: string | null;
  listed: boolean;
  position: number;
  version: number;
}

async function routeOf(key: string): Promise<StoredRoute | undefined> {
  const [route] = await admin<StoredRoute>(
    `select key, label, addressed_person, addressed_role, listed, position, version
       from contact_route where key = $1`,
    [key],
  );
  return route;
}

/** The routes the contact form of the public site offers, as `web_ro` reads them. */
async function choices(): Promise<string[]> {
  const result = await web.query<{ key: string }>('select key from contact_route_public');
  return result.rows.map(({ key }) => key);
}

async function routesForms(): Promise<Form[]> {
  const answer = await view('dan', ROUTES_PATH);
  expect(answer.status).toBe(200);
  return formsOf(answer.body);
}

/** The form of the row of a route: it saves it, moves it and takes it away (`do`). */
function changing(forms: readonly Form[], key: string): Form {
  return only(
    forms.filter((form) => form.action === 'save' && valueOf(form, 'key') === key),
    `forms that change the route ${key}`,
  );
}

/** The form that adds a route. */
function adding(forms: readonly Form[]): Form {
  return only(
    forms.filter((form) => form.action === 'add'),
    'forms that add a route',
  );
}

/** The name of the addressee's select, the one that offers Dan. */
function addresseeName(form: Form): string {
  const select = only(
    form.controls.filter(
      (control) =>
        control.tag === 'select' && control.options.some((option) => option.includes(DAN)),
    ),
    'selects of the addressee',
  );
  return select.attributes.get('name') ?? '';
}

/** The fields that address a route to Dan, with `who` in his place: a person's id the select may not offer. */
function addressedTo(form: Form, who: string): Record<string, string> {
  const name = addresseeName(form);
  const dan = named(form, name)
    .flatMap((control) => control.options)
    .find((option) => option.includes(DAN));
  return { [name]: (dan ?? '').replace(DAN, who) };
}

/** The fields that address a route to the role `treasurer`, with `role` in its place. */
function addressedToRole(form: Form, role: string): Record<string, string> {
  const name = addresseeName(form);
  const treasurer = only(
    named(form, name)
      .flatMap((control) => control.options)
      .filter((option) => /(^|[^a-z_])treasurer$/.test(option)),
    'options for the role treasurer',
  );
  return { [name]: treasurer.replace('treasurer', role) };
}

/** The field that lists a route, with the value the form's own control gives for yes. */
function listing(form: Form): Record<string, string> {
  const [control] = named(form, 'listed');
  if (control === undefined) throw new Error('The form has no field listed');
  const value =
    control.tag === 'select'
      ? control.options.find((option) => /^(yes|true|on|1)$/.test(option))
      : control.value === ''
        ? 'on'
        : control.value;
  if (value === undefined) throw new Error('No option lists the route');
  return { listed: value };
}

function expectRoutesDone(answer: Answer): void {
  expect(answer.status, textOf(mainOf(answer.body)).slice(0, 400)).toBe(303);
  const to = new URL(headerOf(answer, 'location'), app.origin);
  expect(to.pathname).toBe(ROUTES_PATH);
  expect(to.searchParams.get('done') ?? '').not.toBe('');
}

describe('28. the routes, over the database', () => {
  const label = {
    'label.en': 'Write about a project',
    'label.ro': 'Scrie despre un proiect',
    'label.es': '',
  };
  /** The place after the last one, where a new subject stands. */
  const afterLast = async (): Promise<number> => {
    const [row] = await admin<{ last: number }>(
      'select max(position)::int as last from contact_route',
    );
    return Math.min(99, (row?.last ?? -1) + 1);
  };

  test('28. a route is added to a person, changed to a role, taken away, and put back by Undo', async () => {
    // Out of its English name: nobody is asked for a key, or for a place in the order (docs/slices/P1-23.md, section 5).
    const key = 'write_about_a_project';
    const position = await afterLast();
    const add = adding(await routesForms());
    for (const name of ['key', 'position']) expect(named(add, name), name).toEqual([]);
    const added = await recorded(() =>
      post(
        'dan',
        ROUTES_POST,
        bodyOf(add, { ...label, ...addressedTo(add, TESS), ...listing(add) }),
      ),
    );
    expectRoutesDone(added.result);
    const first = {
      key,
      label: { en: 'Write about a project', ro: 'Scrie despre un proiect' },
      addressed_person: TESS,
      addressed_role: null,
      listed: true,
      position,
      version: 1,
    };
    expect(await routeOf(key)).toEqual(first);
    expect(only(added.changes, 'entries')).toMatchObject({
      actor_person: DAN,
      action: 'contact_route.create',
      entity: 'contact_route',
      entity_id: key,
    });
    expect(await choices()).toContain(key);

    const change = changing(await routesForms(), key);
    const changed = await recorded(() =>
      post('dan', ROUTES_POST, bodyOf(change, addressedToRole(change, 'treasurer'))),
    );
    expectRoutesDone(changed.result);
    const second = {
      ...first,
      addressed_person: null,
      addressed_role: 'treasurer',
      version: 2,
    };
    expect(await routeOf(key)).toEqual(second);
    const entry = only(changed.changes, 'entries');
    expect(entry.action).toBe('contact_route.update');
    expect([...entry.fields].sort()).toEqual(['addressed_person', 'addressed_role']);

    // No question comes first: the list is drawn right after the post, with an Undo that holds all there was.
    const row = changing(await routesForms(), key);
    const removed = await recorded(() => post('dan', ROUTES_POST, bodyOf(row, { do: 'remove' })));
    expect(removed.result.status).toBe(200);
    expect(textOfId(removed.result.body, 'done-line')).toBe(
      t('lists.done.remove', { name: 'Write about a project' }),
    );
    expect(await routeOf(key)).toBeUndefined();
    expect(await choices()).not.toContain(key);
    expect(only(removed.changes, 'entries')).toMatchObject({
      action: 'contact_route.remove',
      entity_id: key,
    });
    const undo = only(
      formsOf(removed.result.body).filter(({ action }) => action === 'restore'),
      'forms that put the route back',
    );
    const back = await recorded(() => post('dan', ROUTES_POST, bodyOf(undo)));
    expectRoutesDone(back.result);
    expect(await routeOf(key)).toEqual({ ...second, version: 1 });
    expect(only(back.changes, 'entries')).toMatchObject({
      action: 'contact_route.create',
      entity_id: key,
    });

    const again = changing(await routesForms(), key);
    expect((await post('dan', ROUTES_POST, bodyOf(again, { do: 'remove' }))).status).toBe(200);
    expect(await routeOf(key)).toBeUndefined();
  });

  test('28. a changed addressee moves no message already sent', async () => {
    const id = await write({ route: 'director' });
    const change = changing(await routesForms(), 'director');
    expectRoutesDone(
      await post('dan', ROUTES_POST, bodyOf(change, addressedToRole(change, 'treasurer'))),
    );
    expect(await routeOf('director')).toMatchObject({ addressed_role: 'treasurer' });
    expect(await stateOf(id)).toMatchObject({ addressed_role: 'director', addressed_person: null });
    expect((await view('tess', `${LIST}/${id}`)).status).toBe(404);
    // Put back as the seed has it.
    const back = changing(await routesForms(), 'director');
    expectRoutesDone(
      await post('dan', ROUTES_POST, bodyOf(back, addressedToRole(back, 'director'))),
    );
    expect(await routeOf('director')).toMatchObject({ addressed_role: 'director' });
  });

  /** Posts to the routes what is refused: the status, and the routes as they were. */
  async function expectRefused(body: URLSearchParams, status: number): Promise<Answer> {
    const stored = (): Promise<StoredRoute[]> =>
      admin<StoredRoute>('select * from contact_route order by key');
    const before = await stored();
    const { result, changes } = await recorded(() => post('dan', ROUTES_POST, body));
    expect(result.status, textOf(mainOf(result.body)).slice(0, 400)).toBe(status);
    expect(headerOf(result, 'location')).toBe('');
    expect(changes).toEqual([]);
    expect(await stored()).toEqual(before);
    return result;
  }

  test('28. an addressee who does not hold the inbox is 422 beside the field, the rest kept', async () => {
    const form = adding(await routesForms());
    const name = addresseeName(form);
    const fields = { 'label.en': 'Example route', 'label.ro': 'Cuvinte de exemplu' };
    for (const addressee of [
      // Sam coordinates one season, Ola holds no role, and an Editor reads no message.
      addressedTo(form, SAM),
      addressedTo(form, OLA),
      addressedToRole(form, 'editor'),
    ]) {
      const answer = await expectRefused(bodyOf(form, { ...fields, ...addressee }), 422);
      const again = adding(formsOf(answer.body));
      expectFault(answer.body, named(again, name)[0], 'the addressee');
      for (const [field, value] of Object.entries(fields)) {
        expect(valueOf(again, field), field).toBe(value);
      }
    }
    // The same fields with a Treasurer are taken: the addressee was the fault.
    expectRoutesDone(
      await post('dan', ROUTES_POST, bodyOf(form, { ...fields, ...addressedTo(form, TESS) })),
    );
    expect(await routeOf('example_route')).toMatchObject({ addressed_person: TESS });
  });

  test('28. the name of another route and a missing English label are 422 beside the label', async () => {
    const form = adding(await routesForms());
    for (const changed of [
      // The route the test before added.
      { 'label.en': 'example ROUTE' },
      { 'label.en': '', 'label.ro': 'Cuvinte de exemplu' },
      { 'label.en': 'x'.repeat(61) },
    ]) {
      const answer = await expectRefused(
        bodyOf(form, { ...changed, ...addressedTo(form, TESS) }),
        422,
      );
      const again = adding(formsOf(answer.body));
      expectFault(answer.body, named(again, 'label.en')[0], 'the English label');
    }
  });

  test('28. a change made against an older version is 409, and so is a removal', async () => {
    const form = changing(await routesForms(), TO_TESS);
    expectRoutesDone(await post('dan', ROUTES_POST, bodyOf(form, { 'label.es': 'Ejemplo uno' })));
    await expectRefused(bodyOf(form, { 'label.es': 'Ejemplo dos' }), 409);
    const answer = await expectRefused(bodyOf(form, { do: 'remove' }), 409);
    expect(roleText(mainOf(answer.body), 'alert')).toBe(t('inbox.refused.routeStale'));
  });

  test('28. a built-in route is not removed, by its page or by a post made by hand', async () => {
    const forms = await routesForms();
    const removes = (form: Form): boolean =>
      named(form, 'do').some((control) => control.value === 'remove');
    expect(removes(changing(forms, 'director'))).toBe(true);
    for (const key of ['general', 'location']) {
      const form = changing(forms, key);
      expect(removes(form), key).toBe(false);
      const answer = await expectRefused(bodyOf(form, { do: 'remove' }), 409);
      expect(roleText(mainOf(answer.body), 'alert')).toBe(t('inbox.refused.routeBuiltIn'));
    }
  });

  test('28. a built-in route saved from its form keeps its empty label and whether the form offers it', async () => {
    const forms = await routesForms();
    for (const [key, listed] of [
      ['general', true],
      ['location', false],
    ] as const) {
      const before = await routeOf(key);
      expectRoutesDone(await post('dan', ROUTES_POST, bodyOf(changing(forms, key))));
      expect(await routeOf(key), key).toMatchObject({
        label: null,
        listed,
        position: before?.position,
      });
    }
  });

  test('28. a route moved up stands before its neighbour, and its row is open again', async () => {
    const order = async (): Promise<string[]> =>
      (
        await admin<{ key: string }>(
          "select key from contact_route where key <> 'location' order by position, key",
        )
      ).map(({ key }) => key);
    const before = await order();
    const last = before.at(-1) ?? '';
    const form = changing(await routesForms(), last);
    const answer = await post('dan', ROUTES_POST, bodyOf(form, { do: 'up' }));
    expectRoutesDone(answer);
    const to = new URL(headerOf(answer, 'location'), app.origin);
    expect(to.searchParams.get('open')).toBe('1');
    expect(await order()).toEqual([...before.slice(0, -2), last, ...before.slice(-2, -1)]);
    const back = changing(await routesForms(), last);
    expectRoutesDone(await post('dan', ROUTES_POST, bodyOf(back, { do: 'down' })));
    expect(await order()).toEqual(before);
  });

  test('28. a route that messages name is not removed: 409', async () => {
    await write({ route: TO_TESS });
    const form = changing(await routesForms(), TO_TESS);
    await expectRefused(bodyOf(form, { do: 'remove' }), 409);
  });
});
