/**
 * Acceptance tests 27 and 28 of docs/slices/P1-01.md (part 2; rulings 24 to 26 and 37), and the reach of a
 * Coordinator of one season: the season editor and the regions screen of `app` over HTTP against the built
 * service, on a migrated and seeded database of the file's own.
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * The people are the seed's (packages/db/src/seed/data.ts): Ana, a System Admin, holds the account
 * `user-ana`; Sam, the Coordinator of the seeded season (season A), holds `user-sam`. Each signs in through
 * the session helper's stand-in provider, which runs in this process, with `app`'s own `createAuth` on the
 * same database and session secret: the cookie it leaves is the one the service reads. Both accounts have a
 * second factor enrolled long before the sign-in, which a stand-in of the provider's Management API answers
 * (`IDP_MANAGEMENT_ENDPOINT`). Season B is a draft Ana creates through `/admin/seasons/new`.
 *
 * The forms are read from the pages as drawn: a post sends the fields of the form that carries the action,
 * with the changes a test makes, as a browser would send them. Every value is invented.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer, request as httpRequest, type Server } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type CookieOptions, type RouteContext } from '@robyrew/astro-logto';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { type MessageKey, translator } from '../../../packages/i18n/src/index.ts';
import { history, listRegions, listWords } from '../../../packages/season/src/store.ts';
import { createAuth } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';

const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

/** Invented credentials of this file. */
const APP_ID = 'season-editor-app';
const APP_SECRET = 'season-editor-app-secret-0001';
const READER_ID = 'season-editor-reader';
const READER_SECRET = 'season-editor-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-season-editor-test';
const WEB_ORIGIN = 'https://www.example.org';

const ANA_ACCOUNT = 'user-ana';
const SAM_ACCOUNT = 'user-sam';
if (!SEED_PEOPLE.some((person) => person.accountSub === ANA_ACCOUNT)) {
  throw new Error('The seed has no person for the account user-ana');
}
if (!SEED_PEOPLE.some((person) => person.accountSub === SAM_ACCOUNT)) {
  throw new Error('The seed has no person for the account user-sam');
}

/** Season A: the seed's first season, which Sam coordinates. */
const [SEASON_A_ROW] = SEED_SEASONS;
if (SEASON_A_ROW === undefined) throw new Error('The seed has no season');
const SEASON_A = SEASON_A_ROW.id;

/** An id of the right form that names no season. */
const NO_SEASON = '0b6f1c52-8d7e-4a43-9a51-3f2c1e0d9b11';

/** The browser's language, so that every page is drawn in English. */
const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';
const t = translator('en');

// ---------------------------------------------------------------------------------------------------------
// The stand-in of the provider's list of second factors
// ---------------------------------------------------------------------------------------------------------

/**
 * Answers the reader's two requests as the provider does (apps/app/src/factors.ts): a token for the
 * reader's `client_credentials` grant, and for every account a TOTP entry created in 2020, long before any
 * sign-in of this file.
 */
function startFactors(port: number): Promise<Server> {
  const server = createHttpServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://stand-in.invalid').pathname;
    const reply = (status: number, body: unknown): void => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    request.resume();
    request.on('end', () => {
      if (request.method === 'POST' && path === '/oidc/token') {
        reply(200, { access_token: 'season-editor-token', expires_in: 3600 });
        return;
      }
      if (request.method === 'GET' && /^\/api\/users\/[^/]+\/mfa-verifications$/.test(path)) {
        reply(200, [{ type: 'Totp', createdAt: '2020-01-01T00:00:00.000Z' }]);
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
    APP_SESSION_SECRET: SESSION_SECRET,
    IDP_ENDPOINT: provider.endpoint,
    IDP_APP_ID: APP_ID,
    IDP_APP_SECRET: APP_SECRET,
    IDP_WEBHOOK_SIGNING_KEY: 'season-editor-signing-key-0001',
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
  /** Sends the body in chunks without `Content-Length`. */
  chunked?: boolean;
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
          ...(body === undefined || sent.chunked === true
            ? {}
            : { 'content-length': String(body.length) }),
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
}

interface Form {
  attributes: Map<string, string>;
  markup: string;
  controls: Control[];
  /** The value of the field `action`, posted hidden or by the submit button. */
  action: string | undefined;
}

/** The options of a select, each with its value and whether it is chosen. */
function optionsOf(markup: string): { value: string; selected: boolean; text: string }[] {
  return [...markup.matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((match) => {
    const attributes = attributesOf(match[1] ?? '');
    const text = textOf(match[2] ?? '');
    return { value: attributes.get('value') ?? text, selected: attributes.has('selected'), text };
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
      controls.push({ tag, attributes, value: attributes.get('value') ?? '' });
    } else if (match[3] !== undefined) {
      const attributes = attributesOf(match[4] ?? '');
      const options = optionsOf(match[5] ?? '');
      const chosen = options.find((option) => option.selected) ?? options[0];
      controls.push({ tag: 'select', attributes, value: chosen?.value ?? '' });
    } else if (match[6] !== undefined) {
      const attributes = attributesOf(match[7] ?? '');
      // A text area drops the one line break that follows its opening tag.
      controls.push({
        tag: 'textarea',
        attributes,
        value: decoded((match[8] ?? '').replace(/^\r?\n/, '')),
      });
    }
  }
  return controls;
}

/** The page's own part, without the frame, whose forms change the language and sign out. */
function ownPartOf(markup: string): string {
  return /<div class="pn-page">([\s\S]*)<\/main>/i.exec(markup)?.[1] ?? '';
}

/** Every form of a page, with its controls. */
function formsOf(markup: string): Form[] {
  return [...markup.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map((match) => {
    const inner = match[2] ?? '';
    const controls = controlsOf(inner);
    const named = controls.find(
      (control) =>
        control.attributes.get('name') === 'action' &&
        (control.tag !== 'input' || control.attributes.get('type') === 'hidden'),
    );
    const submit = controls.find(
      (control) => control.tag === 'button' && control.attributes.get('name') === 'action',
    );
    return {
      attributes: attributesOf(match[1] ?? ''),
      markup: inner,
      controls,
      action: (named ?? submit)?.value,
    };
  });
}

/** The forms of a page that post `action`; `where` picks among them. */
function formsFor(markup: string, action: string): Form[] {
  return formsOf(markup).filter((form) => form.action === action);
}

function formFor(markup: string, action: string, where?: (form: Form) => boolean): Form {
  const found = formsFor(markup, action).filter((form) => where?.(form) ?? true);
  const [form] = found;
  if (form === undefined) {
    const actions = formsOf(markup).map((each) => each.action ?? '(none)');
    throw new Error(
      `No form posts the action ${action}; the page's forms post ${actions.join(', ')}`,
    );
  }
  return form;
}

/** Whether a form holds a control named `name`. */
function holds(form: Form, name: string): boolean {
  return form.controls.some((control) => control.attributes.get('name') === name);
}

/**
 * What a browser sends from `form` when its submit button is pressed: every named control with its value
 * (a checkbox or radio only when checked; the button pressed only), then `changes` set over it.
 */
function bodyOf(form: Form, changes: Record<string, string | null> = {}): URLSearchParams {
  const body = new URLSearchParams();
  let pressed = false;
  for (const control of form.controls) {
    const name = control.attributes.get('name');
    if (control.attributes.has('disabled')) continue;
    const type = control.attributes.get('type') ?? (control.tag === 'button' ? 'submit' : 'text');
    // The first button of the form is the one pressed, named or not.
    if (control.tag === 'button' || type === 'submit') {
      if (pressed || type !== 'submit') continue;
      pressed = true;
      if (name !== undefined) body.append(name, control.value);
      continue;
    }
    if (name === undefined) continue;
    if ((type === 'checkbox' || type === 'radio') && !control.attributes.has('checked')) continue;
    if (type === 'file') continue;
    body.append(name, control.value);
  }
  for (const [name, value] of Object.entries(changes)) {
    body.delete(name);
    if (value !== null) body.append(name, value);
  }
  return body;
}

/** The path a form posts to: its `action` attribute against the page's own path. */
function targetOf(form: Form, page: string): string {
  const action = form.attributes.get('action');
  if (action === undefined || action === '') return page;
  const url = new URL(action, `http://page.invalid${page}`);
  return `${url.pathname}${url.search}`;
}

// ---------------------------------------------------------------------------------------------------------
// The file's state
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;
let provider: FakeLogto;
let factors: Server;
let factorsOrigin: string;
let pool: pg.Pool;
let app: Instance;
let files: string;
let ana: string;
let sam: string;
/** Season B: a draft Ana creates, which Sam does not coordinate. */
let seasonB: string;

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await seed({ adminUrl: database.urls.admin });
  provider = await startFakeLogto({
    apps: { [APP_ID]: APP_SECRET },
    users: [
      { id: ANA_ACCOUNT, username: 'ana_example', primaryEmail: 'ana@example.org' },
      { id: SAM_ACCOUNT, username: 'sam_example', primaryEmail: 'sam@example.org' },
    ],
  });
  const factorsPort = await freePort();
  factors = await startFactors(factorsPort);
  factorsOrigin = `http://127.0.0.1:${String(factorsPort)}`;
  files = await mkdtemp(join(tmpdir(), 'season-editor-'));
  pool = createPool(database.urls.app, 2);
  app = await startApp(await freePort());
  ana = await signIn(ANA_ACCOUNT);
  sam = await signIn(SAM_ACCOUNT);
}, LONG_TIMEOUT);

afterAll(async () => {
  await stopApp(app);
  await pool.end();
  await provider.close();
  await new Promise<void>((resolve) => {
    factors.close(() => {
      resolve();
    });
  });
  await database.drop();
  await rm(files, { recursive: true, force: true });
}, LONG_TIMEOUT);

/** A read of `path` as the person of `cookie`. */
function view(cookie: string, path: string): Promise<Answer> {
  return send(app, { path, headers: { cookie } });
}

/** A post of `body` to `path` as the person of `cookie`, from the service's own origin unless told. */
function post(
  cookie: string,
  path: string,
  body: URLSearchParams | string,
  options: { origin?: string | null; type?: string; chunked?: boolean } = {},
): Promise<Answer> {
  const origin = options.origin === undefined ? app.origin : options.origin;
  return send(app, {
    method: 'POST',
    path,
    headers: {
      cookie,
      'content-type': options.type ?? 'application/x-www-form-urlencoded',
      ...(origin === null ? {} : { origin }),
    },
    body: body.toString(),
    ...(options.chunked === true ? { chunked: true } : {}),
  });
}

/** The page of a season, and its state page. */
function seasonPage(season: string): string {
  return `/admin/seasons/${season}`;
}

function statePage(season: string): string {
  return `/admin/seasons/${season}/state`;
}

/** Picks a form by the value of one of its controls, such as the region or the state it is for. */
function having(name: string, value: string): (form: Form) => boolean {
  return (form) =>
    form.controls.some(
      (control) => control.attributes.get('name') === name && control.value === value,
    );
}

interface Submitted {
  answer: Answer;
  /** The form as the page drew it before the post. */
  form: Form;
  /** What was posted. */
  body: URLSearchParams;
}

/**
 * Reads `page` as the person of `cookie`, takes the form that posts `action` (the one `where` picks), and
 * posts it with `changes` as a browser would.
 */
async function submit(
  cookie: string,
  page: string,
  action: string,
  changes: Record<string, string | null> = {},
  where?: (form: Form) => boolean,
): Promise<Submitted> {
  const drawn = await view(cookie, page);
  expect(drawn.status, `the read of ${page} before the post`).toBe(200);
  const form = formFor(drawn.body, action, where);
  const body = bodyOf(form, changes);
  const answer = await post(cookie, targetOf(form, page), body);
  return { answer, form, body };
}

/** The version the season's page carries in its forms (`expected`), as the season's page draws it. */
async function versionOf(season: string): Promise<string> {
  const drawn = await view(ana, seasonPage(season));
  const form = formFor(drawn.body, 'save');
  const expected = form.controls.find((control) => control.attributes.get('name') === 'expected');
  if (expected === undefined) throw new Error('The form save carries no expected');
  return expected.value;
}

/** The text of the elements of a role, such as `status` or `alert`; empty when there is none. */
function roleText(markup: string, role: string): string {
  const found = [
    ...markup.matchAll(new RegExp(`<(\\w+)\\b[^>]*role="${role}"[^>]*>([\\s\\S]*?)</\\1>`, 'gi')),
  ];
  return found
    .map((match) => textOf(match[2] ?? ''))
    .join(' ')
    .trim();
}

/** The control named `name` of `form`. */
function controlOf(form: Form, name: string): Control {
  const control = form.controls.find((each) => each.attributes.get('name') === name);
  if (control === undefined) throw new Error(`The form has no control named ${name}`);
  return control;
}

/**
 * Checks that the redrawn `form` marks the control `name` as at fault, beside it: `aria-invalid`, and a
 * described element of the page that says what is wrong.
 */
function expectFault(markup: string, form: Form, name: string): void {
  const control = controlOf(form, name);
  expect(control.attributes.get('aria-invalid'), `the control ${name} is marked invalid`).toBe(
    'true',
  );
  const described = (control.attributes.get('aria-describedby') ?? '').split(/\s+/);
  const texts = described
    .map((id) => {
      const match = new RegExp(`<(\\w+)\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(markup);
      return textOf(match?.[2] ?? '');
    })
    .filter((text) => text !== '');
  const faults = (Object.keys(FAULTS) as MessageKey[]).map((code) => t(code));
  expect(
    texts.some((text) => faults.some((fault) => text.includes(fault))),
    `the control ${name} is described by a fault of season.fault.*: ${texts.join(' | ')}`,
  ).toBe(true);
}

/** The faults the messages give a field. */
const FAULTS: Readonly<Partial<Record<MessageKey, true>>> = {
  'season.fault.blank': true,
  'season.fault.too_long': true,
  'season.fault.format': true,
  'season.fault.order': true,
  'season.fault.unknown': true,
  'season.fault.repeated': true,
  'season.fault.markup': true,
  'season.fault.control_character': true,
  'season.fault.candidate': true,
  'season.fault.invalid': true,
};

/** Makes a season through the form of `/admin/seasons/new` as Ana; returns its id. */
async function newSeason(name: string, slug: string): Promise<string> {
  const { answer } = await submitNew({ 'name.en': name, slug, time_zone: 'Europe/Madrid' });
  expect(answer.status, answer.body.slice(0, 400)).toBe(303);
  const location = new URL(headerOf(answer, 'location'), app.origin);
  const id = /^\/admin\/seasons\/([0-9a-f-]{36})$/.exec(location.pathname)?.[1];
  if (id === undefined) throw new Error(`The creation led to ${location.pathname}`);
  return id;
}

/** Posts the form of `/admin/seasons/new` with `changes`. */
async function submitNew(changes: Record<string, string | null>): Promise<Submitted> {
  const drawn = await view(ana, '/admin/seasons/new');
  expect(drawn.status).toBe(200);
  const form = formsOf(drawn.body).find((each) => holds(each, 'slug'));
  if (form === undefined) throw new Error('The page of a new season has no form with a slug');
  const body = bodyOf(form, changes);
  const answer = await post(ana, targetOf(form, '/admin/seasons/new'), body);
  return { answer, form, body };
}

/** The season's row as the cluster's superuser reads it. */
async function seasonRow(
  season: string,
): Promise<{ version: number; state: string; training_venue: string | null }> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{
      version: number;
      state: string;
      training_venue: string | null;
    }>('select version, state, training_venue from season where id = $1', [season]);
    const [row] = result.rows;
    if (row === undefined) throw new Error('no such season');
    return row;
  });
}

/** The season's changes of state as the cluster's superuser reads them through the store. */
async function historyOf(
  season: string,
): Promise<{ from: string; to: string; automatic: boolean }[]> {
  return withClient(database.urls.admin, async (client) =>
    (await history(client, season)).map(({ from, to, automatic }) => ({ from, to, automatic })),
  );
}

/** A text of `length` characters. */
function text(length: number, character = 'x'): string {
  return character.repeat(length);
}

/** Season C: a draft Ana creates for the state page's tests (28). */
let seasonC: string;

beforeAll(async () => {
  seasonB = await newSeason('Example Autumn Season', 'example-autumn');
  seasonC = await newSeason('Example Winter Season', 'example-winter');
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// 27. The guard's origin check, the schemas with their lengths, `expected`, and the redirect after a change
// ---------------------------------------------------------------------------------------------------------

describe('27. a post without a matching origin is refused by the guard', () => {
  test('27. a post to the season page without Origin or Referer is 403 origin and changes nothing', async () => {
    const before = await seasonRow(seasonB);
    const drawn = await view(ana, seasonPage(seasonB));
    const form = formFor(drawn.body, 'save');
    const body = bodyOf(form, { training_venue: 'Example Hall Without Origin' });
    const answer = await post(ana, seasonPage(seasonB), body, { origin: null });
    expect(answer.status).toBe(403);
    expect(JSON.parse(answer.body)).toEqual({ error: 'origin' });
    expect(await seasonRow(seasonB)).toEqual(before);
  });

  test('27. a post from another origin is 403 origin on every page that takes a post', async () => {
    const before = await seasonRow(seasonB);
    const foreign = 'https://elsewhere.example.org';
    for (const path of [
      seasonPage(seasonB),
      statePage(seasonB),
      '/admin/seasons/new',
      '/admin/regions',
      `${seasonPage(seasonB)}/feature`,
    ]) {
      const answer = await post(ana, path, 'action=save', { origin: foreign });
      expect(answer.status, `POST ${path}`).toBe(403);
      expect(JSON.parse(answer.body), `POST ${path}`).toEqual({ error: 'origin' });
    }
    expect(await seasonRow(seasonB)).toEqual(before);
  });

  test('27. a post with a matching origin passes the guard (positive control)', async () => {
    const { answer } = await submit(ana, seasonPage(seasonB), 'save', {
      training_venue: 'Example Hall With Origin',
    });
    expect(answer.status).toBe(303);
    expect((await seasonRow(seasonB)).training_venue).toBe('Example Hall With Origin');
  });
});

describe('27. the body of a post (ruling 25)', () => {
  test('27. a body of another type is 415, one above 64 KiB or without Content-Length is 413', async () => {
    const before = await seasonRow(seasonB);
    const version = await versionOf(seasonB);
    const json = await post(
      ana,
      seasonPage(seasonB),
      JSON.stringify({ action: 'save', expected: version }),
      { type: 'application/json' },
    );
    expect(json.status).toBe(415);
    const large = new URLSearchParams({ action: 'save', expected: version, note: text(70_000) });
    expect((await post(ana, seasonPage(seasonB), large)).status).toBe(413);
    const unmeasured = new URLSearchParams({ action: 'auto_advance', expected: version });
    expect((await post(ana, seasonPage(seasonB), unmeasured, { chunked: true })).status).toBe(413);
    expect(await seasonRow(seasonB)).toEqual(before);
  });

  test('27. an action the page does not know is refused and changes nothing', async () => {
    const before = await seasonRow(seasonB);
    const { answer } = await submit(ana, seasonPage(seasonB), 'save', { action: 'season.drop' });
    expect([400, 422]).toContain(answer.status);
    expect(await seasonRow(seasonB)).toEqual(before);
  });
});

/**
 * One refusal of 27: the form of `action` (the one `where` picks) on `page`, posted with `changes`, is
 * answered 422 without a redirect; the redrawn form marks `control` beside it and keeps the value posted,
 * and the summary names the field by its label.
 */
async function expectRefused(options: {
  page: string;
  action: string;
  changes: Record<string, string>;
  control: string;
  label: string;
  where?: (form: Form) => boolean;
  cookie?: string;
}): Promise<void> {
  const { page, action, changes, control, label, where } = options;
  const cookie = options.cookie ?? ana;
  const season = /\/admin\/seasons\/([0-9a-f-]{36})/.exec(page)?.[1];
  const before = season === undefined ? undefined : await seasonRow(season);
  const { answer } = await submit(cookie, page, action, changes, where);
  const what = `${action} with ${Object.keys(changes).join(', ')}`;
  expect(answer.status, `${what}: ${roleText(answer.body, 'alert')}`).toBe(422);
  expect(headerOf(answer, 'location'), what).toBe('');
  const alert = roleText(answer.body, 'alert');
  expect(alert, what).toContain(t('season.refused.invalid'));
  expect(alert, what).toContain(label);
  const redrawn = formFor(answer.body, action, where);
  expectFault(answer.body, redrawn, control);
  const posted = changes[control];
  if (posted !== undefined && controlOf(redrawn, control).tag !== 'select') {
    expect(controlOf(redrawn, control).value, `${what}: the value posted is kept`).toBe(posted);
  }
  if (season !== undefined) expect(await seasonRow(season), what).toEqual(before);
}

describe('27. every action of the season page checks its input with its lengths (422, the field named)', () => {
  test('27. save: the name, the slug, the venue and the address above their lengths', async () => {
    const page = seasonPage(seasonB);
    const cases: [string, string, MessageKey][] = [
      ['name.en', text(201), 'season.field.name'],
      ['name.ro', text(201, 'ă'), 'season.field.name'],
      ['name.es', text(201, 'ñ'), 'season.field.name'],
      // docs/slices/P1-21.md, "The season's place": 60 characters in each language.
      ['place.en', text(61), 'season.field.place'],
      ['place.ro', text(61, 'ă'), 'season.field.place'],
      ['place.es', text(61, 'ñ'), 'season.field.place'],
      ['slug', text(61, 'a'), 'season.field.slug'],
      ['slug', 'Not A Slug', 'season.field.slug'],
      ['training_venue', text(201), 'season.field.training_venue'],
      ['training_address', text(301), 'season.field.training_address'],
      ['starts_on', '2030-02-30', 'season.field.starts_on'],
      ['training_hour', '25:00', 'season.field.training_hour'],
    ];
    for (const [control, value, label] of cases) {
      await expectRefused({
        page,
        action: 'save',
        changes: { [control]: value },
        control,
        label: t(label),
      });
    }
  });

  test('27. save: the dates out of order are refused with the later field', async () => {
    await expectRefused({
      page: seasonPage(seasonB),
      action: 'save',
      changes: { starts_on: '2031-07-10', ends_on: '2031-07-01' },
      control: 'ends_on',
      label: t('season.field.ends_on'),
    });
  });

  test('27. save: the lengths are counted in characters, and a name of exactly 200 passes', async () => {
    const { answer } = await submit(ana, seasonPage(seasonB), 'save', {
      'name.en': text(200),
      'name.ro': text(200, 'ă'),
    });
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    await submit(ana, seasonPage(seasonB), 'save', {
      'name.en': 'Example Autumn Season',
      'name.ro': '',
    });
  });

  test('P1-21. save: a place of exactly 60 characters is kept, and one emptied is none', async () => {
    const placeOf = async (): Promise<unknown> =>
      (
        await withClient(database.urls.admin, (client) =>
          client.query<{ place: unknown }>('select place from season where id = $1', [seasonB]),
        )
      ).rows[0]?.place;
    const save = async (en: string, ro: string): Promise<void> => {
      const { answer } = await submit(ana, seasonPage(seasonB), 'save', {
        'place.en': en,
        'place.ro': ro,
      });
      expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    };
    await save(text(60), text(60, 'ă'));
    expect(await placeOf()).toEqual({ en: text(60), ro: text(60, 'ă') });
    const redrawn = formFor((await view(ana, seasonPage(seasonB))).body, 'save');
    expect(controlOf(redrawn, 'place.ro').value).toBe(text(60, 'ă'));
    await save('', '');
    expect(await placeOf()).toBeNull();
    // Romanian without English names the English field, as the name's does.
    await expectRefused({
      page: seasonPage(seasonB),
      action: 'save',
      changes: { 'place.en': '', 'place.ro': 'Valea Exemplu' },
      control: 'place.en',
      label: t('season.field.place'),
    });
  });

  test('27. new: the name and the slug above their lengths', async () => {
    for (const [control, value, label] of [
      ['name.en', text(201), 'season.field.name'],
      ['slug', text(61, 'a'), 'season.field.slug'],
    ] as const) {
      const { answer, form } = await submitNew({
        'name.en': 'Example Spring Season',
        slug: 'example-spring',
        time_zone: 'Europe/Madrid',
        [control]: value,
      });
      expect(answer.status, control).toBe(422);
      expect(roleText(answer.body, 'alert')).toContain(t(label));
      const redrawn = formsOf(answer.body).find((each) => holds(each, 'slug'));
      if (redrawn === undefined) throw new Error('The refusal drew no form of a new season');
      expectFault(answer.body, redrawn, control);
      expect(controlOf(redrawn, control).value).toBe(value);
      expect(form.action).toBeUndefined();
    }
    const listed = await view(ana, '/admin/seasons');
    expect(textOf(listed.body)).not.toContain('Example Spring Season');
  });

  test('27. cost.set: the amount, the currency and the note above their lengths', async () => {
    const page = seasonPage(seasonB);
    const where = having('region', 'east');
    const cases: [Record<string, string>, string, MessageKey][] = [
      [{ amount_minor: '120.00', currency: 'EURO' }, 'currency', 'season.field.currency'],
      [{ amount_minor: '120.00', currency: 'XYZ' }, 'currency', 'season.field.currency'],
      [
        { amount_minor: text(17, '9'), currency: 'EUR' },
        'amount_minor',
        'season.field.amount_minor',
      ],
      [{ amount_minor: 'many', currency: 'EUR' }, 'amount_minor', 'season.field.amount_minor'],
      [{ 'note.en': text(121) }, 'note.en', 'season.field.note'],
      [{ 'note.en': 'A note', 'note.es': text(121, 'ñ') }, 'note.es', 'season.field.note'],
    ];
    for (const [changes, control, label] of cases) {
      await expectRefused({ page, action: 'cost.set', changes, control, label: t(label), where });
    }
  });

  test('27. cost.set: a note of exactly 120 characters passes', async () => {
    const { answer } = await submit(
      ana,
      seasonPage(seasonB),
      'cost.set',
      { amount_minor: '', currency: '', 'note.en': text(120, 'é') },
      having('region', 'east'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
  });

  test('27. words.set: the headline and the sentence above their lengths', async () => {
    const page = seasonPage(seasonB);
    const where = having('state', 'announced');
    const cases: [Record<string, string>, string, MessageKey][] = [
      [{ 'headline.en': text(41) }, 'headline.en', 'season.field.headline'],
      [
        { 'headline.en': 'Coming soon', 'headline.ro': text(41, 'ș') },
        'headline.ro',
        'season.field.headline',
      ],
      [
        { 'headline.en': 'Coming soon', 'sentence.en': text(121) },
        'sentence.en',
        'season.field.sentence',
      ],
      [{ 'headline.en': 'Coming <b>soon</b>' }, 'headline.en', 'season.field.headline'],
    ];
    for (const [changes, control, label] of cases) {
      await expectRefused({ page, action: 'words.set', changes, control, label: t(label), where });
    }
  });

  test('47. words.set: each line break of the sentence becomes one space, and the store keeps one line', async () => {
    const { answer } = await submit(
      ana,
      seasonPage(seasonB),
      'words.set',
      {
        'headline.en': 'Example thanks',
        'sentence.en': 'Thank you for coming.\r\nSee you next year.\nBring\ra friend.',
        'sentence.ro': '',
        'sentence.es': 'Gracias.\n\nHasta pronto.',
      },
      having('state', 'thanks'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    const words = await withClient(database.urls.admin, (client) => listWords(client, seasonB));
    expect(words.find((row) => row.state === 'thanks')?.sentence).toEqual({
      en: 'Thank you for coming. See you next year. Bring a friend.',
      es: 'Gracias.  Hasta pronto.',
    });
  });

  test('47. words.set: any other control character in the sentence is still refused', async () => {
    await expectRefused({
      page: seasonPage(seasonB),
      action: 'words.set',
      changes: { 'headline.en': 'Example thanks', 'sentence.en': 'Thank you\u0007 for coming.' },
      control: 'sentence.en',
      label: t('season.field.sentence'),
      where: having('state', 'thanks'),
    });
  });

  test('27. words.set: a headline of exactly 40 characters passes', async () => {
    const { answer } = await submit(
      ana,
      seasonPage(seasonB),
      'words.set',
      { 'headline.en': text(40, 'ă') },
      having('state', 'announced'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
  });

  test('27. contact.set: a person who is no candidate is refused with the contact field', async () => {
    const page = seasonPage(seasonB);
    const before = await seasonRow(seasonB);
    const { answer } = await submit(
      ana,
      page,
      'contact.set',
      { person_id: NO_SEASON },
      having('region', 'east'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(422);
    expect(roleText(answer.body, 'alert')).toContain(t('season.field.person_id'));
    expect(await seasonRow(seasonB)).toEqual(before);
  });

  test('27. auto_advance: a value that is no switch is refused with its field', async () => {
    const before = await seasonRow(seasonB);
    const { answer } = await submit(ana, seasonPage(seasonB), 'auto_advance', {
      auto_advance: 'perhaps',
    });
    expect(answer.status, roleText(answer.body, 'alert')).toBe(422);
    expect(roleText(answer.body, 'alert')).toContain(t('season.field.auto_advance'));
    expect(await seasonRow(seasonB)).toEqual(before);
  });

  test('27. cost.remove and contact.remove: a region that does not exist is refused', async () => {
    const before = await seasonRow(seasonB);
    for (const action of ['cost.remove', 'contact.remove'] as const) {
      const version = await versionOf(seasonB);
      const answer = await post(
        ana,
        seasonPage(seasonB),
        new URLSearchParams({ action, expected: version, region: 'no-such-region' }),
      );
      expect([404, 422], action).toContain(answer.status);
    }
    expect(await seasonRow(seasonB)).toEqual(before);
  });

  test('27. state: a target that is no state is refused', async () => {
    const before = await seasonRow(seasonB);
    const version = await versionOf(seasonB);
    const answer = await post(
      ana,
      statePage(seasonB),
      new URLSearchParams({ target: 'everywhere', expected: version }),
    );
    expect([400, 403, 422]).toContain(answer.status);
    expect(await seasonRow(seasonB)).toEqual(before);
  });
});

describe('27. expected that is not the current version is 409', () => {
  const ACTIONS: [string, Record<string, string>, ((form: Form) => boolean) | undefined][] = [
    ['save', { training_venue: 'Example Stale Hall' }, undefined],
    ['cost.set', { amount_minor: '75.00', currency: 'EUR' }, having('region', 'west')],
    ['words.set', { 'headline.en': 'Example stale words' }, having('state', 'preparation')],
    ['auto_advance', {}, undefined],
  ];

  for (const [action, changes, where] of ACTIONS) {
    test(`27. ${action} with an older version is 409, the page read again with nothing of the post kept`, async () => {
      const page = seasonPage(seasonB);
      const drawn = await view(ana, page);
      const form = formFor(drawn.body, action, where);
      // Someone else changes the season between the read and the post.
      const other = await submit(ana, page, 'save', {
        training_address: `Example Street ${action}`,
      });
      expect(other.answer.status).toBe(303);
      const before = await seasonRow(seasonB);
      const answer = await post(ana, targetOf(form, page), bodyOf(form, changes));
      expect(answer.status, roleText(answer.body, 'alert')).toBe(409);
      expect(headerOf(answer, 'location')).toBe('');
      expect(roleText(answer.body, 'alert')).toContain(t('season.error.stale'));
      for (const value of Object.values(changes)) {
        if (value.startsWith('Example')) expect(textOf(answer.body)).not.toContain(value);
        if (value.startsWith('Example')) expect(answer.body).not.toContain(value);
      }
      expect(await seasonRow(seasonB)).toEqual(before);
      // The page drawn again carries the version as it is now.
      const redrawn = formFor(answer.body, 'save');
      expect(controlOf(redrawn, 'expected').value).toBe(String(before.version));
    });
  }

  test('27. a version that is no number is refused and changes nothing', async () => {
    const before = await seasonRow(seasonB);
    const { answer } = await submit(ana, seasonPage(seasonB), 'save', {
      expected: 'latest',
      training_venue: 'Example Hall Of No Version',
    });
    expect([400, 409, 422]).toContain(answer.status);
    expect(await seasonRow(seasonB)).toEqual(before);
  });

  test('27. every form of the season page and the state page carries expected', async () => {
    for (const path of [seasonPage(seasonB), statePage(seasonA())]) {
      const drawn = await view(ana, path);
      const forms = formsOf(ownPartOf(drawn.body));
      expect(forms.length, path).toBeGreaterThan(0);
      for (const form of forms) {
        expect(
          holds(form, 'expected'),
          `${path}: ${form.action ?? form.attributes.get('action') ?? ''}`,
        ).toBe(true);
      }
    }
  });
});

/** Season A's id, as a function so that a list of paths can name it beside season B. */
function seasonA(): string {
  return SEASON_A;
}

describe('27. after a change the answer is 303 to the page with ?done', () => {
  const ACTIONS: [string, Record<string, string>, ((form: Form) => boolean) | undefined][] = [
    ['save', { training_venue: 'Example Done Hall' }, undefined],
    ['cost.set', { amount_minor: '250.00', currency: 'EUR' }, having('region', 'west')],
    ['cost.remove', {}, having('region', 'west')],
    ['words.set', { 'headline.en': 'Example preparation words' }, having('state', 'preparation')],
    ['auto_advance', {}, undefined],
  ];

  for (const [action, changes, where] of ACTIONS) {
    test(`27. ${action} answers 303 to the season's page with ?done=${action}, which says so in a status`, async () => {
      const before = await seasonRow(seasonB);
      const { answer } = await submit(ana, seasonPage(seasonB), action, changes, where);
      expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
      expect(headerOf(answer, 'location')).toBe(`${seasonPage(seasonB)}?done=${action}`);
      expect(headerOf(answer, 'cache-control')).toContain('no-store');
      expect(answer.body).toBe('');
      expect((await seasonRow(seasonB)).version).toBe(before.version + 1);
      const followed = await view(ana, headerOf(answer, 'location'));
      expect(followed.status).toBe(200);
      expect(roleText(followed.body, 'status')).toContain(t(`season.done.${action}` as MessageKey));
    });
  }

  test('27. contact.set and contact.remove answer 303 with ?done, the contact a candidate of the page', async () => {
    const drawn = await view(ana, seasonPage(seasonB));
    const form = formFor(drawn.body, 'contact.set', having('region', 'east'));
    const select = /<select\b[^>]*name="person_id"[^>]*>([\s\S]*?)<\/select>/.exec(form.markup);
    const candidate = optionsOf(select?.[1] ?? '').find((option) => option.value !== '');
    if (candidate === undefined) throw new Error('The contact of East offers no candidate');
    const set = await submit(
      ana,
      seasonPage(seasonB),
      'contact.set',
      { person_id: candidate.value },
      having('region', 'east'),
    );
    expect(set.answer.status, roleText(set.answer.body, 'alert')).toBe(303);
    expect(headerOf(set.answer, 'location')).toBe(`${seasonPage(seasonB)}?done=contact.set`);
    const shown = await view(ana, headerOf(set.answer, 'location'));
    expect(roleText(shown.body, 'status')).toContain(t('season.done.contact.set'));
    const removed = await submit(
      ana,
      seasonPage(seasonB),
      'contact.remove',
      {},
      having('region', 'east'),
    );
    expect(removed.answer.status).toBe(303);
    expect(headerOf(removed.answer, 'location')).toBe(`${seasonPage(seasonB)}?done=contact.remove`);
  });

  test('27. the creation answers 303 to the new season with ?done=create', async () => {
    const { answer } = await submitNew({
      'name.en': 'Example Created Season',
      slug: 'example-created',
      time_zone: 'UTC',
    });
    expect(answer.status).toBe(303);
    const location = headerOf(answer, 'location');
    expect(location).toMatch(/^\/admin\/seasons\/[0-9a-f-]{36}\?done=create$/);
    const followed = await view(ana, location);
    expect(followed.status).toBe(200);
    expect(roleText(followed.body, 'status')).toContain(t('season.done.create'));
  });

  test('27. a done the page does not know shows nothing, and a page without done no status', async () => {
    const unknown = await view(ana, `${seasonPage(seasonB)}?done=season.drop`);
    expect(unknown.status).toBe(200);
    expect(roleText(unknown.body, 'status')).toBe('');
    const plain = await view(ana, seasonPage(seasonB));
    expect(roleText(plain.body, 'status')).toBe('');
  });

  test('27. a season that does not exist is 404 to its reader and to a post', async () => {
    expect((await view(ana, seasonPage(NO_SEASON))).status).toBe(404);
    expect((await view(ana, statePage(NO_SEASON))).status).toBe(404);
    const version = await versionOf(seasonB);
    const answer = await post(
      ana,
      seasonPage(NO_SEASON),
      new URLSearchParams({ action: 'auto_advance', expected: version, auto_advance: 'false' }),
    );
    expect(answer.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 28. The state page
// ---------------------------------------------------------------------------------------------------------

/** The part of the state page for `target`: from its heading to the next part or section. */
function partOf(markup: string, target: string): string {
  const start = markup.indexOf(`id="step-${target}"`);
  if (start < 0) throw new Error(`The state page has no part for ${target}`);
  const rest = markup.slice(start);
  const ends = [rest.indexOf('id="step-', 1), rest.indexOf('</section>')].filter((at) => at > 0);
  return rest.slice(0, Math.min(...ends));
}

/**
 * The items of the list that follows `heading` in a part, in order, as their visible texts. The items are
 * grouped by their code (ruling 48): the list's own entries are the groups, each the sentence of its code
 * with the items it names, so an entry is read up to its own end, past the list it holds.
 */
function itemsAfter(part: string, heading: string): string[] {
  const at = part.indexOf(`>${heading}<`);
  if (at < 0) return [];
  const rest = part.slice(at);
  const start = rest.search(/<ul\b/);
  if (start < 0) return [];
  const entries: string[] = [];
  let depth = 0;
  let entry = -1;
  for (const match of rest.slice(start).matchAll(/<(\/?)(ul|li)\b[^>]*>/g)) {
    const [tag, closing, name] = match;
    const index = start + match.index;
    if (name === 'ul') depth += closing === '' ? 1 : -1;
    else if (depth === 1 && closing === '') entry = index + tag.length;
    else if (depth === 1 && entry >= 0) {
      entries.push(textOf(rest.slice(entry, index)));
      entry = -1;
    }
    if (depth === 0) break;
  }
  return entries;
}

describe('28. the state page', () => {
  test('28. lists the blocking items first and offers no change while one stands', async () => {
    const drawn = await view(ana, statePage(seasonC));
    expect(drawn.status).toBe(200);
    expect(textOf(drawn.body)).toContain(t('season.state.draft'));
    const part = partOf(drawn.body, 'announced');
    const blockingAt = part.indexOf(`>${t('season.statePage.blocking')}<`);
    const warningsAt = part.indexOf(`>${t('season.statePage.warnings')}<`);
    expect(blockingAt, 'the part names its blocking items').toBeGreaterThan(-1);
    expect(warningsAt, 'the part names its warnings').toBeGreaterThan(-1);
    expect(blockingAt, 'the blocking items come before the warnings').toBeLessThan(warningsAt);
    const blocking = itemsAfter(part, t('season.statePage.blocking'));
    expect(blocking.length).toBeGreaterThan(0);
    for (const item of blocking) expect(item).toContain(t('season.item.date_missing'));
    expect(textOf(part)).toContain(t('season.statePage.blocked'));
    // No form posts the change a blocking item holds; a change that needs no readiness may stay offered.
    expect(formsOf(drawn.body).filter(having('target', 'announced'))).toEqual([]);
    expect(part).not.toContain('<form');
    expect(textOf(drawn.body)).toContain(t('season.statePage.noHistory'));
  });

  test('28. a post of the change anyway is 409 not_ready, the items listed, nothing changed', async () => {
    const before = await seasonRow(seasonC);
    const answer = await post(
      ana,
      statePage(seasonC),
      new URLSearchParams({ target: 'announced', expected: String(before.version) }),
    );
    expect(answer.status).toBe(409);
    expect(textOf(answer.body)).toContain(t('season.refused.not_ready'));
    expect(textOf(answer.body)).toContain(t('season.item.date_missing'));
    expect(await seasonRow(seasonC)).toEqual(before);
    expect(await historyOf(seasonC)).toEqual([]);
  });

  test('28. once nothing blocks, the change is offered with its warnings; made, it shows them and the history gains the row', async () => {
    const dated = await submit(ana, seasonPage(seasonC), 'save', {
      registration_opens_on: '2031-01-10',
      registration_closes_on: '2031-05-01',
      starts_on: '2031-07-01',
      ends_on: '2031-07-14',
    });
    expect(dated.answer.status, roleText(dated.answer.body, 'alert')).toBe(303);

    const drawn = await view(ana, statePage(seasonC));
    const part = partOf(drawn.body, 'announced');
    expect(part).not.toContain(`>${t('season.statePage.blocking')}<`);
    const warnings = itemsAfter(part, t('season.statePage.warnings'));
    expect(warnings.length, 'the draft has warnings: no words, costs or contacts').toBeGreaterThan(
      0,
    );
    expect(warnings.join(' ')).toContain(t('season.item.cost_missing'));
    const [offer] = formsOf(drawn.body).filter(having('target', 'announced'));
    if (offer === undefined) throw new Error('The state page offers no change to announced');
    expect(controlOf(offer, 'expected').value).toBe(String((await seasonRow(seasonC)).version));

    // The first press draws the question and changes nothing (docs/panel.md, "Asking before it is done").
    const drawnAgain = await post(ana, targetOf(offer, statePage(seasonC)), bodyOf(offer));
    expect(drawnAgain.status, roleText(drawnAgain.body, 'alert')).toBe(200);
    expect((await seasonRow(seasonC)).state).toBe('draft');
    const [question] = formsOf(drawnAgain.body).filter(having('target', 'announced'));
    if (question === undefined) throw new Error('The state page asks nothing before the change');
    const confirmed = bodyOf(question);
    confirmed.set('confirm', 'yes');
    const answer = await post(ana, targetOf(question, statePage(seasonC)), confirmed);
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    // The question holds the box of the newsletter's notice, ticked (docs/slices/P2-08.md, choice 6): the change
    // asks for the notice too, and the page says so.
    expect(headerOf(answer, 'location')).toBe(`${statePage(seasonC)}?done=state&notice=sent`);
    expect((await seasonRow(seasonC)).state).toBe('announced');

    const followed = await view(ana, headerOf(answer, 'location'));
    expect(followed.status).toBe(200);
    expect(roleText(followed.body, 'status')).toContain(t('season.done.state'));
    expect(textOf(followed.body)).toContain(t('season.state.announced'));
    // The warnings of the change are shown with it.
    const changedAt = followed.body.indexOf(`>${t('season.statePage.changed')}<`);
    expect(changedAt, 'the page shows the warnings of the change').toBeGreaterThan(-1);
    const shown = itemsAfter(followed.body.slice(changedAt - 1), t('season.statePage.changed'));
    expect(shown.join(' ')).toContain(t('season.item.cost_missing'));

    // The history gains the row: from Draft to Announced, by a person.
    const historyAt = followed.body.indexOf(`>${t('season.statePage.history')}<`);
    const table = followed.body.slice(historyAt);
    const rows = [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)]
      .map((match) =>
        [...(match[1] ?? '').matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map((cell) =>
          textOf(cell[1] ?? ''),
        ),
      )
      // The row of the columns' names, then the change: the state it led to heads it.
      .slice(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.slice(0, 3)).toEqual([
      t('season.state.announced'),
      t('season.state.draft'),
      t('season.statePage.person'),
    ]);
    expect(await historyOf(seasonC)).toEqual([
      { from: 'draft', to: 'announced', automatic: false },
    ]);
  });

  test('28. the same change posted again with the old version is 409 stale, and the history keeps one row', async () => {
    const answer = await post(
      ana,
      statePage(seasonC),
      new URLSearchParams({ target: 'announced', expected: '1' }),
    );
    expect(answer.status).toBe(409);
    expect(await historyOf(seasonC)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 24: the regions screen
// ---------------------------------------------------------------------------------------------------------

/** The headings of the regions as the screen draws them, in order. */
function regionHeadings(markup: string): string[] {
  return [...markup.matchAll(/<h2\b[^>]*id="region-([^"]+)"[^>]*>([\s\S]*?)<\/h2>/g)]
    .filter((match) => match[1] !== '_new' && match[1] !== 'new')
    .map((match) => textOf(match[2] ?? ''));
}

async function regionRows(): Promise<
  { key: string; name: Record<string, string>; position: number; countries: string[] }[]
> {
  return withClient(database.urls.admin, async (client) =>
    (await listRegions(client)).map(({ key, name, position, countries }) => ({
      key,
      name: { ...name },
      position,
      countries: [...countries].sort(),
    })),
  );
}

const NEW_REGION = having('form', '_new');

describe('ruling 24. the regions screen', () => {
  test('24. lists the regions in their order with their countries, each a form of region.save', async () => {
    const drawn = await view(ana, '/admin/regions');
    expect(drawn.status).toBe(200);
    const rows = await regionRows();
    const ordered = [...rows].sort((a, b) => a.position - b.position);
    expect(regionHeadings(drawn.body).slice(0, ordered.length)).toEqual(
      ordered.map((row) => row.name['en']),
    );
    for (const row of ordered) {
      const form = formFor(drawn.body, 'region.save', having('key', row.key));
      for (const name of ['key', 'name.en', 'name.ro', 'name.es', 'position', 'countries']) {
        expect(holds(form, name), `${row.key}: ${name}`).toBe(true);
      }
      expect(controlOf(form, 'name.en').value).toBe(row.name['en']);
      expect(controlOf(form, 'position').value).toBe(String(row.position));
      expect(
        controlOf(form, 'countries')
          .value.split(/[\s,]+/)
          .filter(Boolean)
          .sort(),
      ).toEqual(row.countries);
    }
    expect(formsFor(drawn.body, 'region.save').filter(NEW_REGION)).toHaveLength(1);
  });

  test('24. a region saved from the screen: 303 to the screen with ?done=region.save, and its row written', async () => {
    const { answer } = await submit(
      ana,
      '/admin/regions',
      'region.save',
      {
        key: 'example-north',
        'name.en': 'Example North',
        'name.ro': 'Nordul Exemplu',
        'name.es': 'Norte Ejemplo',
        position: '7',
        countries: 'NO SE',
      },
      NEW_REGION,
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    expect(headerOf(answer, 'location')).toBe('/admin/regions?done=region.save');
    const followed = await view(ana, headerOf(answer, 'location'));
    expect(roleText(followed.body, 'status')).toContain(t('season.done.region.save'));
    expect(regionHeadings(followed.body)).toContain('Example North');
    const row = (await regionRows()).find((each) => each.key === 'example-north');
    expect(row).toEqual({
      key: 'example-north',
      name: { en: 'Example North', ro: 'Nordul Exemplu', es: 'Norte Ejemplo' },
      position: 7,
      countries: ['NO', 'SE'],
    });
  });

  test('24. a region changed from its own form keeps its key and takes the new name', async () => {
    const { answer } = await submit(
      ana,
      '/admin/regions',
      'region.save',
      { 'name.es': 'Norte de Ejemplo', 'name.en': text(60, 'é') },
      having('key', 'example-north'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    const row = (await regionRows()).find((each) => each.key === 'example-north');
    expect(row?.name).toEqual({ en: text(60, 'é'), ro: 'Nordul Exemplu', es: 'Norte de Ejemplo' });
  });

  test('24. a country chosen in the list joins those of the region, and the row is open again for the next', async () => {
    const form = { key: 'example-north' };
    const { answer } = await submit(
      ana,
      '/admin/regions',
      'region.save',
      { country: 'FI' },
      having('key', form.key),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    expect(headerOf(answer, 'location')).toBe(
      '/admin/regions?done=region.save&region=example-north#region-example-north',
    );
    expect((await regionRows()).find((each) => each.key === form.key)?.countries).toEqual([
      'FI',
      'NO',
      'SE',
    ]);
  });

  test('24. a region moved up trades places with the one before it, its typed name saved with the move', async () => {
    const order = async (): Promise<string[]> =>
      [...(await regionRows())].sort((a, b) => a.position - b.position).map((row) => row.key);
    const before = await order();
    const last = before.at(-1) ?? '';
    const { answer } = await submit(
      ana,
      '/admin/regions',
      'region.save',
      { move: 'up', 'name.en': 'Example moved' },
      having('key', last),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    expect(await order()).toEqual([...before.slice(0, -2), last, ...before.slice(-2, -1)]);
    expect((await regionRows()).find((each) => each.key === last)?.name['en']).toBe(
      'Example moved',
    );
    await submit(ana, '/admin/regions', 'region.save', { move: 'down' }, having('key', last));
    expect(await order()).toEqual(before);
  });

  test('24. a region refused with its field: 422, the field marked beside it, the values kept, nothing written', async () => {
    const before = await regionRows();
    const base = { 'name.en': 'Example South', position: '8', countries: 'PT' };
    const cases: [Record<string, string>, string, MessageKey][] = [
      [{ ...base, key: 'Example South' }, 'key', 'season.field.key'],
      [{ ...base, key: `s${text(30, 'a')}` }, 'key', 'season.field.key'],
      [{ ...base, key: 'example-south', 'name.en': text(61) }, 'name.en', 'season.field.name'],
      [{ ...base, key: 'example-south', 'name.ro': text(61, 'ș') }, 'name.ro', 'season.field.name'],
      [{ ...base, key: 'example-south', position: '1000' }, 'position', 'season.field.position'],
      [{ ...base, key: 'example-south', position: 'first' }, 'position', 'season.field.position'],
      [{ ...base, key: 'example-south', countries: 'ZZ' }, 'countries', 'season.field.countries'],
      [
        { ...base, key: 'example-south', countries: 'PT PT' },
        'countries',
        'season.field.countries',
      ],
    ];
    for (const [changes, control, label] of cases) {
      await expectRefused({
        page: '/admin/regions',
        action: 'region.save',
        changes,
        control,
        label: t(label),
        where: NEW_REGION,
      });
    }
    expect(await regionRows()).toEqual(before);
  });
});

/** The entries of the audit the region screen's saves write. */
async function regionEntries(): Promise<{ entity_id: string | null; fields: string[] }[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ entity_id: string | null; fields: string[] }>(
      `select entity_id, fields from audit_event where action = 'region.save' order by id`,
    );
    return result.rows;
  });
}

/** Each country with the key of its region. */
async function countryRegions(): Promise<Record<string, string>> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ country: string; key: string }>(
      `select cr.country, r.key from country_region cr join region r on r.id = cr.region_id
        order by cr.country`,
    );
    return Object.fromEntries(result.rows.map((row) => [row.country, row.key]));
  });
}

describe("ruling 41. the add form adds a region under a key not taken; a region's own form edits its own", () => {
  test('41. the add form with a key a region has: 422, taken beside the key, the region and the audit unchanged', async () => {
    const before = await regionRows();
    const countries = await countryRegions();
    const entries = await regionEntries();
    const east = before.find((row) => row.key === 'east');
    expect(east, 'the seed has the region east').toBeDefined();
    const { answer } = await submit(
      ana,
      '/admin/regions',
      'region.save',
      {
        key: 'east',
        'name.en': 'Example Taken East',
        'name.ro': 'Estul Exemplu Luat',
        'name.es': 'Este Ejemplo Tomado',
        position: '99',
        countries: 'ES US',
      },
      NEW_REGION,
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(422);
    expect(headerOf(answer, 'location')).toBe('');
    const alert = roleText(answer.body, 'alert');
    expect(alert).toContain(t('season.refused.invalid'));
    expect(alert).toContain(t('season.field.key'));
    const redrawn = formFor(answer.body, 'region.save', NEW_REGION);
    const key = controlOf(redrawn, 'key');
    expect(key.attributes.get('aria-invalid')).toBe('true');
    expect(key.value, 'the key posted is kept').toBe('east');
    const described = (key.attributes.get('aria-describedby') ?? '').split(/\s+/).map((id) => {
      const match = new RegExp(`<(\\w+)\\b[^>]*id="${id}"[^>]*>([\\s\\S]*?)</\\1>`).exec(
        answer.body,
      );
      return textOf(match?.[2] ?? '');
    });
    expect(described.join(' | ')).toContain(t('season.fault.taken'));
    expect(controlOf(redrawn, 'name.en').value).toBe('Example Taken East');
    // The region east as it was: its row, its position, its names and its countries; nothing audited.
    expect(await regionRows()).toEqual(before);
    expect(await countryRegions()).toEqual(countries);
    expect(await regionEntries()).toEqual(entries);
  });

  test('41. the add form with a new key: 303, the region added, one audit entry naming its fields', async () => {
    const entries = (await regionEntries()).length;
    const { answer } = await submit(
      ana,
      '/admin/regions',
      'region.save',
      {
        key: 'example-centre',
        'name.en': 'Example Centre',
        'name.ro': 'Centrul Exemplu',
        'name.es': 'Centro Ejemplo',
        position: '11',
        countries: 'AT',
      },
      NEW_REGION,
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    expect(headerOf(answer, 'location')).toBe('/admin/regions?done=region.save');
    expect((await regionRows()).find((row) => row.key === 'example-centre')).toEqual({
      key: 'example-centre',
      name: { en: 'Example Centre', ro: 'Centrul Exemplu', es: 'Centro Ejemplo' },
      position: 11,
      countries: ['AT'],
    });
    const after = await regionEntries();
    expect(after).toHaveLength(entries + 1);
    expect([...(after.at(-1)?.fields ?? [])].sort()).toEqual([
      'countries',
      'key',
      'name',
      'position',
    ]);
  });

  test("41. a region's own form with another key in its body: 422 on the key, nothing changed", async () => {
    const before = await regionRows();
    const countries = await countryRegions();
    const entries = await regionEntries();
    const { answer } = await submit(
      ana,
      '/admin/regions',
      'region.save',
      { key: 'west', 'name.en': 'Example Moved West', position: '42' },
      having('form', 'east'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(422);
    expect(headerOf(answer, 'location')).toBe('');
    expect(roleText(answer.body, 'alert')).toContain(t('season.field.key'));
    const redrawn = formFor(answer.body, 'region.save', having('form', 'east'));
    expect(controlOf(redrawn, 'key').attributes.get('aria-invalid')).toBe('true');
    const west = formFor(answer.body, 'region.save', having('form', 'west'));
    expect(controlOf(west, 'key').attributes.get('aria-invalid')).toBeUndefined();
    expect(await regionRows()).toEqual(before);
    expect(await countryRegions()).toEqual(countries);
    expect(await regionEntries()).toEqual(entries);
  });

  test('41. a form that names no region: 404, nothing changed', async () => {
    const before = await regionRows();
    const entries = await regionEntries();
    const { answer } = await submit(
      ana,
      '/admin/regions',
      'region.save',
      { form: 'example-none', key: 'example-none', 'name.en': 'Example None' },
      having('form', 'east'),
    );
    expect(answer.status).toBe(404);
    expect(headerOf(answer, 'location')).toBe('');
    expect(await regionRows()).toEqual(before);
    expect(await regionEntries()).toEqual(entries);
  });
});

// ---------------------------------------------------------------------------------------------------------
// The reach of a Coordinator of season A
// ---------------------------------------------------------------------------------------------------------

describe("a Coordinator of season A reaches A's pages and not B's", () => {
  test("reads A's page and A's state page", async () => {
    expect((await view(sam, seasonPage(SEASON_A))).status).toBe(200);
    expect((await view(sam, statePage(SEASON_A))).status).toBe(200);
  });

  test("changes A from A's page: 303 with ?done", async () => {
    const { answer } = await submit(
      sam,
      seasonPage(SEASON_A),
      'words.set',
      { 'headline.en': 'Example preparation of A' },
      having('state', 'preparation'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    expect(headerOf(answer, 'location')).toBe(`${seasonPage(SEASON_A)}?done=words.set`);
  });

  test("is refused B's pages, the list, new, the regions and the feature with 403 forbidden", async () => {
    for (const path of [
      seasonPage(seasonB),
      statePage(seasonB),
      '/admin/seasons',
      '/admin/seasons/new',
      '/admin/regions',
    ]) {
      const answer = await view(sam, path);
      expect(answer.status, `GET ${path}`).toBe(403);
      expect(JSON.parse(answer.body), `GET ${path}`).toEqual({ error: 'forbidden' });
    }
    const before = await seasonRow(seasonB);
    const version = String(before.version);
    for (const [path, body] of [
      [seasonPage(seasonB), { action: 'auto_advance', expected: version, auto_advance: 'false' }],
      [statePage(seasonB), { target: 'announced', expected: version }],
      ['/admin/seasons/new', { 'name.en': 'Example Sam Season', slug: 'example-sam' }],
      [
        '/admin/regions',
        { action: 'region.save', key: 'example-sam', 'name.en': 'Sam', position: '9' },
      ],
      [`${seasonPage(SEASON_A)}/feature`, { season: SEASON_A }],
      [`${seasonPage(seasonB)}/hero`, { expected: version }],
    ] as const) {
      const answer = await post(sam, path, new URLSearchParams(body));
      expect(answer.status, `POST ${path}`).toBe(403);
      expect(JSON.parse(answer.body), `POST ${path}`).toEqual({ error: 'forbidden' });
    }
    expect(await seasonRow(seasonB)).toEqual(before);
  });

  test('is refused a season that does not exist with 403, and an address that names no id with 404', async () => {
    const none = await view(sam, seasonPage(NO_SEASON));
    expect(none.status).toBe(403);
    const malformed = await view(sam, '/admin/seasons/not-an-id');
    expect(malformed.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 36: the feature route, as Ana, who holds seasons.manage for the organisation
// ---------------------------------------------------------------------------------------------------------

/** Whether the season is featured, and its version, as the cluster's superuser reads them. */
async function featureRow(season: string): Promise<{ featured: boolean; version: number }> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ featured: boolean; version: number }>(
      'select featured, version from season where id = $1',
      [season],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no such season');
    return row;
  });
}

/** The form of the question that features or unfeatures `season`, as the list draws it now; its act is `confirm`. */
async function featureForm(season: string): Promise<Form> {
  const drawn = await view(ana, '/admin/seasons');
  expect(drawn.status).toBe(200);
  const form = formsOf(drawn.body).find(
    (each) =>
      (each.attributes.get('action') ?? '').split('?')[0] === `${seasonPage(season)}/feature` &&
      having('season', season)(each),
  );
  if (form === undefined) throw new Error(`The list has no form of the feature of ${season}`);
  return form;
}

/** Follows a 303 of the feature route: the list it leads to, as Ana reads it. */
async function followed(answer: Answer): Promise<{ location: URL; list: Answer }> {
  expect(answer.status, answer.body.slice(0, 300)).toBe(303);
  const location = new URL(headerOf(answer, 'location'), app.origin);
  expect(location.pathname).toBe('/admin/seasons');
  return { location, list: await view(ana, `${location.pathname}${location.search}`) };
}

describe('ruling 36. the feature route of the list', () => {
  // Season A is the seed's featured season, in a public state: the tests take its feature off and put it
  // back, so that it is featured at the end as the seed has it.
  test('36. featuring a public season answers 303 to the list with ?done=feature, said in a status region', async () => {
    expect((await featureRow(SEASON_A)).featured).toBe(true);
    const off = await featureForm(SEASON_A);
    expect(controlOf(off, 'featured').value).toBe('false');
    const unfeatured = await followed(
      await post(ana, targetOf(off, '/admin/seasons'), bodyOf(off, { confirm: 'yes' })),
    );
    expect(unfeatured.location.searchParams.get('done')).toBe('feature');
    expect((await featureRow(SEASON_A)).featured).toBe(false);

    const on = await featureForm(SEASON_A);
    expect(controlOf(on, 'featured').value).toBe('true');
    const featured = await followed(
      await post(ana, targetOf(on, '/admin/seasons'), bodyOf(on, { confirm: 'yes' })),
    );
    expect(featured.location.searchParams.get('done')).toBe('feature');
    expect(featured.location.searchParams.get('error')).toBeNull();
    expect((await featureRow(SEASON_A)).featured).toBe(true);
    expect(featured.list.status).toBe(200);
    expect(roleText(featured.list.body, 'status')).toContain(t('season.done.feature'));
  });

  test('36. a post without the answer of the question goes back to the season’s line, and nothing changes', async () => {
    // docs/slices/P1-22.md, 3.1: showing a season on the website and taking it off ask first.
    const before = await featureRow(SEASON_A);
    const form = await featureForm(SEASON_A);
    const answer = await post(
      ana,
      targetOf(form, '/admin/seasons'),
      bodyOf(form, { confirm: null }),
    );
    expect(answer.status).toBe(303);
    expect(headerOf(answer, 'location')).toBe(`/admin/seasons#season-${SEASON_A}`);
    expect(await featureRow(SEASON_A)).toEqual(before);
  });

  test('36. a stale expected answers 303 with ?error=feature.stale, said in a status region, and nothing changes', async () => {
    const before = await featureRow(SEASON_A);
    const form = await featureForm(SEASON_A);
    expect(controlOf(form, 'expected').value).toBe(String(before.version));
    const body = bodyOf(form, { expected: String(before.version - 1), confirm: 'yes' });
    const answer = await followed(await post(ana, targetOf(form, '/admin/seasons'), body));
    expect(answer.location.searchParams.get('error')).toBe('feature.stale');
    expect(answer.location.searchParams.get('done')).toBeNull();
    expect(await featureRow(SEASON_A)).toEqual(before);
    expect(answer.list.status).toBe(200);
    expect(roleText(answer.list.body, 'status')).toContain(t('season.error.stale'));
    expect(roleText(answer.list.body, 'status')).not.toContain(t('season.done.feature'));
  });

  test('36. a question that named another season to give way on the home page is stale, and nothing changes', async () => {
    const off = await featureForm(SEASON_A);
    await post(ana, targetOf(off, '/admin/seasons'), bodyOf(off, { confirm: 'yes' }));
    const on = await featureForm(SEASON_A);
    expect(controlOf(on, 'instead').value).toBe('');
    const before = await featureRow(SEASON_A);
    const body = bodyOf(on, { confirm: 'yes', instead: seasonB });
    const answer = await followed(await post(ana, targetOf(on, '/admin/seasons'), body));
    expect(answer.location.searchParams.get('error')).toBe('feature.stale');
    expect(await featureRow(SEASON_A)).toEqual(before);
    await post(ana, targetOf(on, '/admin/seasons'), bodyOf(on, { confirm: 'yes' }));
    expect((await featureRow(SEASON_A)).featured).toBe(true);
  });

  test("36. a season named in the body that is not the address's is 400, and nothing changes", async () => {
    const a = await featureRow(SEASON_A);
    const b = await featureRow(seasonB);
    const form = await featureForm(SEASON_A);
    for (const changes of [{ season: seasonB }, { season: null }]) {
      const body = bodyOf(form, { ...changes, featured: 'false', confirm: 'yes' });
      const answer = await post(ana, targetOf(form, '/admin/seasons'), body);
      expect(answer.status, JSON.stringify(changes)).toBe(400);
      expect(headerOf(answer, 'location')).toBe('');
    }
    expect(await featureRow(SEASON_A)).toEqual(a);
    expect(await featureRow(seasonB)).toEqual(b);
  });
});
