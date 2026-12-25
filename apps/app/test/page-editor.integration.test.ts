/**
 * Acceptance tests 32, 33 and 36 of docs/slices/P1-04.md (part 2; rulings 28 to 32 and 36, and 45 to 48 of
 * the review of part 2): the page editor
 * of `app` over HTTP against the built service, on a migrated and seeded database of the file's own.
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * The people are the seed's (packages/db/src/seed/data.ts): Ana, a System Admin, holds the account
 * `user-ana`; Sam, the Coordinator of the seeded season only, holds `user-sam`. Each signs in through the
 * session helper's stand-in provider, which runs in this process, with `app`'s own `createAuth` on the same
 * database and session secret. Both accounts have a second factor enrolled long before the sign-in, which a
 * stand-in of the provider's Management API answers (`IDP_MANAGEMENT_ENDPOINT`).
 *
 * The seed publishes revision 1 of every page key but `resources`. Each group of tests works on a page of
 * its own, so that one group's draft is not another's. The forms are read from the pages as drawn: a post
 * sends the fields of the form that carries the action, with the changes a test makes, as a browser would.
 * Every value is invented.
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

import { PAGE_KEYS } from '../../../packages/content/src/blocks.ts';
import {
  BUTTON_LABEL_MAX,
  HEADLINE_MAX,
  HEADING_MAX,
  RICH_TEXT_MAX,
  SENTENCE_MAX,
} from '../../../packages/content/src/limits.ts';
import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { SEED_PEOPLE } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { type MessageKey, translator } from '../../../packages/i18n/src/index.ts';
import { createAuth } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';

const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

/** Invented credentials of this file. */
const APP_ID = 'page-editor-app';
const APP_SECRET = 'page-editor-app-secret-0001';
const READER_ID = 'page-editor-reader';
const READER_SECRET = 'page-editor-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-page-editor-test';
const WEB_ORIGIN = 'https://www.example.org';

const ANA_ACCOUNT = 'user-ana';
const SAM_ACCOUNT = 'user-sam';
const ANA_PERSON = SEED_PEOPLE.find((person) => person.accountSub === ANA_ACCOUNT)?.id;
if (ANA_PERSON === undefined) throw new Error('The seed has no person for the account user-ana');
if (!SEED_PEOPLE.some((person) => person.accountSub === SAM_ACCOUNT)) {
  throw new Error('The seed has no person for the account user-sam');
}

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
        reply(200, { access_token: 'page-editor-token', expires_in: 3600 });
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
    IDP_WEBHOOK_SIGNING_KEY: 'page-editor-signing-key-0001',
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

function formFor(markup: string, action: string, where?: (form: Form) => boolean): Form {
  const found = formsOf(markup).filter((form) => form.action === action && (where?.(form) ?? true));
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

/** The control named `name` of `form`. */
function controlOf(form: Form, name: string): Control {
  const control = form.controls.find((each) => each.attributes.get('name') === name);
  if (control === undefined) {
    const names = form.controls.map((each) => each.attributes.get('name') ?? '(none)');
    throw new Error(`The form has no control named ${name}; it has ${names.join(', ')}`);
  }
  return control;
}

/** Picks a form by the value of one of its controls, such as the block it is for. */
function having(value: string): (form: Form) => boolean {
  return (form) =>
    form.controls.some((control) => control.tag !== 'button' && control.value === value);
}

/**
 * What a browser sends from `form` when its submit button is pressed: every named control with its value
 * (a checkbox or radio only when checked; the button pressed only), then `changes` set over it. `press`
 * names the value of the button pressed, when the form has more than one.
 */
function bodyOf(
  form: Form,
  changes: Record<string, string | null> = {},
  press?: string,
): URLSearchParams {
  const body = new URLSearchParams();
  let pressed = false;
  for (const control of form.controls) {
    const name = control.attributes.get('name');
    if (name === undefined || control.attributes.has('disabled')) continue;
    // A control that names another form by `form` is that form's, wherever it is drawn.
    if (control.attributes.has('form')) continue;
    const type = control.attributes.get('type') ?? (control.tag === 'button' ? 'submit' : 'text');
    if (control.tag === 'button' || type === 'submit') {
      if (pressed || type !== 'submit') continue;
      if (press !== undefined && control.value !== press) continue;
      pressed = true;
      body.append(name, control.value);
      continue;
    }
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

/** The text of the element of `markup` whose id is `id`; empty when there is none. */
function textOfId(markup: string, id: string): string {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`<(\\w+)\\b[^>]*\\bid="${escaped}"[^>]*>([\\s\\S]*?)</\\1>`).exec(
    markup,
  );
  return textOf(match?.[2] ?? '');
}

/** The faults the messages give a field (ruling 32). */
const FAULTS: readonly MessageKey[] = [
  'content.fault.blank',
  'content.fault.too_long',
  'content.fault.too_few',
  'content.fault.too_many',
  'content.fault.markup',
  'content.fault.control_character',
  'content.fault.link',
  'content.fault.type',
  'content.fault.duplicate_key',
  'content.fault.position',
  'content.fault.too_large',
  'content.fault.not_ready',
  'content.fault.format',
  'content.fault.invalid',
];

/**
 * Checks that the redrawn `form` marks the control `name` as at fault, beside it: `aria-invalid`, and a
 * described element of the page that says `fault`, or any fault of `content.fault.*` when none is named.
 */
function expectFault(markup: string, form: Form, name: string, fault?: MessageKey): void {
  const control = controlOf(form, name);
  expect(control.attributes.get('aria-invalid'), `the control ${name} is marked invalid`).toBe(
    'true',
  );
  const texts = (control.attributes.get('aria-describedby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => textOfId(markup, id))
    .filter((each) => each !== '');
  const wanted = fault === undefined ? FAULTS.map((code) => t(code)) : [t(fault)];
  expect(
    texts.some((each) => wanted.some((words) => each.includes(words))),
    `the control ${name} is described by ${fault ?? 'a fault of content.fault.*'}: ${texts.join(' | ')}`,
  ).toBe(true);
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
  files = await mkdtemp(join(tmpdir(), 'page-editor-'));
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
  options: { origin?: string | null } = {},
): Promise<Answer> {
  const origin = options.origin === undefined ? app.origin : options.origin;
  return send(app, {
    method: 'POST',
    path,
    headers: {
      cookie,
      'content-type': 'application/x-www-form-urlencoded',
      ...(origin === null ? {} : { origin }),
    },
    body: body.toString(),
  });
}

/** The editor of a page. */
function editor(key: string): string {
  return `/admin/pages/${key}`;
}

interface Submitted {
  answer: Answer;
  /** The form as the page drew it before the post. */
  form: Form;
  /** What was posted. */
  body: URLSearchParams;
}

/**
 * Reads the editor of `key` as Ana, takes the form that posts `action` (the one `where` picks), and posts
 * it with `changes` as a browser would.
 */
async function submit(
  key: string,
  action: string,
  changes: Record<string, string | null> = {},
  where?: (form: Form) => boolean,
  press?: string,
): Promise<Submitted> {
  const drawn = await view(ana, editor(key));
  expect(drawn.status, `the read of ${editor(key)} before the post`).toBe(200);
  const form = formFor(drawn.body, action, where);
  const body = bodyOf(form, changes, press);
  const answer = await post(ana, targetOf(form, editor(key)), body);
  return { answer, form, body };
}

interface Row {
  id: string;
  number: number;
  status: string;
  version: number;
  blocks: unknown;
}

/** The draft of a page as the cluster's superuser reads it; `null` when it has none. */
async function draftOf(key: string): Promise<Row | null> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<Row>(
      `select r.id, r.number, r.status, r.version, r.blocks
         from page_revision r join page p on p.id = r.page_id
        where p.key = $1 and r.status = 'draft'`,
      [key],
    );
    return result.rows[0] ?? null;
  });
}

/** Every revision of a page, by number, as the cluster's superuser reads them. */
async function revisionsOf(key: string): Promise<Row[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<Row>(
      `select r.id, r.number, r.status, r.version, r.blocks
         from page_revision r join page p on p.id = r.page_id
        where p.key = $1
        order by r.number`,
      [key],
    );
    return result.rows;
  });
}

/** A block as the table stores it, read without the library. */
interface StoredBlock {
  key?: unknown;
  type?: unknown;
  [field: string]: unknown;
}

/** The blocks of a page's draft; fails when it has none. */
async function draftBlocks(key: string): Promise<StoredBlock[]> {
  const draft = await draftOf(key);
  if (draft === null) throw new Error(`The page ${key} has no draft`);
  return draft.blocks as StoredBlock[];
}

/** Opens a draft of a page by its form, as Ana, when it has none; returns the draft. */
async function opened(key: string): Promise<Row> {
  const existing = await draftOf(key);
  if (existing !== null) return existing;
  const { answer } = await submit(key, 'open');
  expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
  const draft = await draftOf(key);
  if (draft === null) throw new Error(`Opening ${key} left no draft`);
  return draft;
}

interface AuditRow {
  id: string;
  actor_person: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  fields: string[];
}

/** Every row of the audit trail, in order, as the cluster's superuser reads it. */
async function auditRows(): Promise<AuditRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<AuditRow>(
      `select id::text, actor_person, action, entity, entity_id, fields from audit_event order by audit_event.id`,
    );
    return result.rows;
  });
}

/** A text of `length` characters. */
function text(length: number, character = 'x'): string {
  return character.repeat(length);
}

/** The `left` parameter of a redirect, as its pairs. */
function leftOf(location: string): string[] {
  const value = new URL(location, 'http://page.invalid').searchParams.get('left');
  return value === null ? [] : value.split(',').filter((pair) => pair !== '');
}

/** The first text control of a form whose name is a dotted path ending in `.en`, as the save form draws it. */
function firstEnglish(form: Form): string {
  const control = form.controls.find(
    (each) =>
      (each.tag === 'input' || each.tag === 'textarea') &&
      !each.attributes.has('form') &&
      (each.attributes.get('name') ?? '').endsWith('.en'),
  );
  const name = control?.attributes.get('name');
  if (name === undefined) throw new Error('The form has no English text field');
  return name;
}

/**
 * Picks the form of the history that restores revision `number`: the one with a control other than
 * `action`, `expected` and `confirm` whose value is that number.
 */
function restoring(number: number): (form: Form) => boolean {
  return (form) =>
    form.controls.some(
      (control) =>
        control.tag !== 'button' &&
        !['action', 'expected', 'confirm'].includes(control.attributes.get('name') ?? '') &&
        control.value === String(number),
    );
}

/** The keys of the stored blocks, in their order. */
function keysOf(blocks: readonly StoredBlock[]): unknown[] {
  return blocks.map((block) => block.key);
}

/** The value of a dotted path in a stored block. */
function valueAt(block: StoredBlock | undefined, path: string): unknown {
  let value: unknown = block;
  for (const part of path.split('.')) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

// ---------------------------------------------------------------------------------------------------------
// 32. The guard of the editor's routes, end to end
// ---------------------------------------------------------------------------------------------------------

/** Every route of ruling 30 with a method it takes, as a request of this file makes it. */
const ROUTES_OF_30: readonly { method: 'GET' | 'POST'; path: string }[] = [
  { method: 'GET', path: '/admin/pages' },
  { method: 'GET', path: '/admin/pages/terms' },
  { method: 'POST', path: '/admin/pages/terms' },
  { method: 'POST', path: '/admin/pages/terms/upload' },
  { method: 'GET', path: '/admin/pages/terms/preview?revision=1&lang=en' },
  { method: 'GET', path: '/admin/pages/terms/history' },
  {
    method: 'GET',
    path: '/admin/pages/files/5eed0099-0000-4000-8000-000000000001/640.webp',
  },
];

describe('32. every route of the editor is content.manage for the organisation', () => {
  test('32. a System Admin with a second factor reads the list, the editor, the history and the preview', async () => {
    for (const path of [
      '/admin/pages',
      editor('terms'),
      `${editor('terms')}/history`,
      `${editor('terms')}/preview?revision=1&lang=en`,
    ]) {
      const answer = await view(ana, path);
      expect(answer.status, `GET ${path}: ${answer.body.slice(0, 300)}`).toBe(200);
      expect(headerOf(answer, 'cache-control'), path).toContain('no-store');
      expect(headerOf(answer, 'x-robots-tag'), path).toContain('noindex');
    }
  });

  test('32. a Coordinator of one season is refused every route with 403 forbidden, and nothing is opened', async () => {
    for (const { method, path } of ROUTES_OF_30) {
      const answer =
        method === 'GET'
          ? await view(sam, path)
          : await post(sam, path, new URLSearchParams({ action: 'open' }));
      expect(answer.status, `${method} ${path} as Sam`).toBe(403);
      expect(answer.body, `${method} ${path} as Sam`).toContain('forbidden');
    }
    expect(await draftOf('terms')).toBeNull();
  });

  test('32. a visitor is sent to the card of the door from a page, and refused a post with 401', async () => {
    const read = await send(app, { path: '/admin/pages' });
    expect([302, 303]).toContain(read.status);
    const door = new URL(headerOf(read, 'location'), app.origin);
    expect(door.pathname).toBe('/');
    expect(door.searchParams.get('returnTo')).toBe('/admin/pages');
    const write = await send(app, {
      method: 'POST',
      path: editor('terms'),
      headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: 'action=open',
    });
    expect(write.status).toBe(401);
    expect(await draftOf('terms')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33. The guard's origin check
// ---------------------------------------------------------------------------------------------------------

describe('33. a post without a matching origin is refused by the guard', () => {
  test('33. a post to the editor without Origin or Referer is 403 origin and opens nothing', async () => {
    const answer = await post(ana, editor('privacy'), 'action=open', { origin: null });
    expect(answer.status).toBe(403);
    expect(JSON.parse(answer.body)).toEqual({ error: 'origin' });
    expect(await draftOf('privacy')).toBeNull();
  });

  test('33. a post from another origin is 403 origin on the editor and on the upload', async () => {
    const foreign = 'https://elsewhere.example.org';
    for (const path of [editor('privacy'), `${editor('privacy')}/upload`]) {
      const answer = await post(ana, path, 'action=open', { origin: foreign });
      expect(answer.status, `POST ${path}`).toBe(403);
      expect(JSON.parse(answer.body), `POST ${path}`).toEqual({ error: 'origin' });
    }
    expect(await draftOf('privacy')).toBeNull();
  });

  test('33. the same post with the matching origin passes the guard and opens the draft (positive control)', async () => {
    const answer = await post(ana, editor('privacy'), 'action=open');
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    expect(await draftOf('privacy')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33. Each action's input with its lengths
// ---------------------------------------------------------------------------------------------------------

/**
 * One refusal of 33: the save form of `block` on `key`, posted with `changes`, is answered 422 without a
 * redirect; the redrawn form marks `control` beside it with `fault` and keeps the value posted; the draft is
 * as it was.
 */
async function expectSaveRefused(options: {
  key: string;
  block: string;
  changes: Record<string, string>;
  control: string;
  fault: MessageKey;
}): Promise<void> {
  const { key, block, changes, control, fault } = options;
  const before = await draftOf(key);
  const { answer } = await submit(key, 'save', changes, having(block));
  const what = `save ${block} with ${Object.keys(changes).join(', ')}`;
  expect(answer.status, `${what}: ${roleText(answer.body, 'alert')}`).toBe(422);
  expect(headerOf(answer, 'location'), what).toBe('');
  expect(textOf(answer.body), what).toContain(t('content.refused.invalid'));
  const redrawn = formFor(answer.body, 'save', having(block));
  expectFault(answer.body, redrawn, control, fault);
  const posted = changes[control];
  if (posted !== undefined && controlOf(redrawn, control).tag !== 'select') {
    expect(controlOf(redrawn, control).value, `${what}: the value posted is kept`).toBe(posted);
  }
  expect(await draftOf(key), what).toEqual(before);
}

describe('33. save checks each field of a block with its length, the field named by its dotted path (422)', () => {
  beforeAll(async () => {
    await opened('home');
    await opened('contact');
  }, LONG_TIMEOUT);

  test('33. the headline of a hero one beyond its limit, in each language', async () => {
    for (const [control, character] of [
      ['headline.en', 'x'],
      ['headline.ro', 'ă'],
      ['headline.es', 'ñ'],
    ] as const) {
      await expectSaveRefused({
        key: 'home',
        block: 'bseedhero01',
        changes: { [control]: text(HEADLINE_MAX + 1, character) },
        control,
        fault: 'content.fault.too_long',
      });
    }
  });

  test('33. a sentence, a link label, a heading and a question one beyond their limits', async () => {
    const cases: [string, string, string][] = [
      ['bseedhero01', 'sentence.en', text(SENTENCE_MAX + 1)],
      ['bseedhero01', 'link.label.en', text(BUTTON_LABEL_MAX + 1)],
      ['bseedfacts1', 'heading.en', text(HEADING_MAX + 1)],
      ['bseedquest1', 'items.0.question.es', text(91, 'é')],
    ];
    for (const [block, control, value] of cases) {
      await expectSaveRefused({
        key: 'home',
        block,
        changes: { [control]: value },
        control,
        fault: 'content.fault.too_long',
      });
    }
  });

  test('33. a rich text one beyond its limit', async () => {
    await expectSaveRefused({
      key: 'contact',
      block: 'bseedctext1',
      changes: { 'body.en': text(RICH_TEXT_MAX + 1, 'a') },
      control: 'body.en',
      fault: 'content.fault.too_long',
    });
  });

  test('33. markup in a text and a refused address in a link', async () => {
    await expectSaveRefused({
      key: 'home',
      block: 'bseedhero01',
      changes: { 'headline.en': 'Example <b>bold</b>' },
      control: 'headline.en',
      fault: 'content.fault.markup',
    });
    await expectSaveRefused({
      key: 'home',
      block: 'bseedhero01',
      changes: { 'link.href': 'javascript:alert(1)' },
      control: 'link.href',
      fault: 'content.fault.link',
    });
  });

  test('33. the region beside a person takes a region, and no village of the list in any language', async () => {
    await opened('about');
    for (const [control, village] of [
      ['people.1.region.en', 'Example Hill'],
      ['people.1.region.ro', 'Nord, example-hill'],
    ] as const) {
      await expectSaveRefused({
        key: 'about',
        block: 'bseedteam01',
        changes: { [control]: village },
        control,
        fault: 'content.fault.village',
      });
    }
    const { answer } = await submit(
      'about',
      'save',
      { 'people.1.region.en': 'The north' },
      having('bseedteam01'),
    );
    expect(answer.status).toBe(303);
  });

  test('33. a value out of its form is 422 with the fault format beside its field', async () => {
    await expectSaveRefused({
      key: 'home',
      block: 'bseedcall01',
      changes: { 'action.kind': 'teleport' },
      control: 'action.kind',
      fault: 'content.fault.format',
    });
  });

  test('33. a field the schema of the block does not take is 422, and nothing is saved', async () => {
    const before = await draftOf('home');
    const { answer } = await submit(
      'home',
      'save',
      { 'headline.fr': 'Un exemple' },
      having('bseedhero01'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(422);
    expect(await draftOf('home')).toEqual(before);
  });

  test('33. the lengths are counted in characters: a headline of exactly 40, of letters or of emoji, is saved', async () => {
    for (const value of [text(HEADLINE_MAX, 'y'), text(HEADLINE_MAX, '\u{1F600}')]) {
      const { answer } = await submit(
        'home',
        'save',
        { 'headline.en': value },
        having('bseedhero01'),
      );
      expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
      const blocks = await draftBlocks('home');
      expect(valueAt(blocks[0], 'headline.en')).toBe(value);
    }
  });

  test('45. a rich text at its limit in the three languages, with Romanian and Spanish letters, is saved', async () => {
    // Prose of each language repeated to exactly RICH_TEXT_MAX code points: a post of more than 64 KiB
    // once written as a form, which the staff pages' cap refused with 413.
    // Ended by a letter: the library trims a text (`normaliseText`), so one ending in a space is stored shorter.
    const atLimit = (words: string): string =>
      `${words.repeat(RICH_TEXT_MAX).slice(0, RICH_TEXT_MAX - 1)}z`;
    const body = {
      'body.en': atLimit('Example words of the contact page. '),
      'body.ro': atLimit('Cuvinte în română, scrise și păstrate. '),
      'body.es': atLimit('Palabras en español, también guardadas. '),
    };
    for (const value of Object.values(body)) expect(Array.from(value)).toHaveLength(RICH_TEXT_MAX);
    const { answer, body: sent } = await submit('contact', 'save', body, having('bseedctext1'));
    expect(sent.toString().length, 'the post is above 64 KiB').toBeGreaterThan(65_536);
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    const block = (await draftBlocks('contact')).find((each) => each.key === 'bseedctext1');
    expect(valueAt(block, 'body.en')).toBe(body['body.en']);
    expect(valueAt(block, 'body.ro')).toBe(body['body.ro']);
    expect(valueAt(block, 'body.es')).toBe(body['body.es']);
  });

  test('47. a field posted twice is read by its first value, and the form is drawn again with the value refused', async () => {
    const before = await draftOf('home');
    const drawn = await view(ana, editor('home'));
    const form = formFor(drawn.body, 'save', having('bseedhero01'));
    const body = bodyOf(form, { 'headline.en': 'Example <b>bold</b>' });
    body.append('headline.en', 'Example fine headline');
    const answer = await post(ana, targetOf(form, editor('home')), body);
    expect(answer.status, roleText(answer.body, 'alert')).toBe(422);
    const redrawn = formFor(answer.body, 'save', having('bseedhero01'));
    expectFault(answer.body, redrawn, 'headline.en', 'content.fault.markup');
    expect(controlOf(redrawn, 'headline.en').value).toBe('Example <b>bold</b>');
    expect(await draftOf('home')).toEqual(before);
  });
});

describe('33. the other actions check their input (422 out of form, 404 for what names nothing, 400 for no action)', () => {
  beforeAll(async () => {
    await opened('home');
  }, LONG_TIMEOUT);

  /** Posts the form of `action` on home with `changes` and expects `status`, with the draft unchanged. */
  async function expectStatus(
    action: string,
    changes: Record<string, string | null>,
    status: number,
    where?: (form: Form) => boolean,
  ): Promise<Answer> {
    const before = await draftOf('home');
    const { answer } = await submit('home', action, changes, where);
    const what = `${action} with ${JSON.stringify(changes)}`;
    expect(answer.status, `${what}: ${roleText(answer.body, 'alert')}`).toBe(status);
    expect(headerOf(answer, 'location'), what).toBe('');
    expect(await draftOf('home'), what).toEqual(before);
    return answer;
  }

  test('33. add: a type that is not a block type is 422 with format beside the type', async () => {
    const answer = await expectStatus('add', { type: 'countdown' }, 422, having('bseedfacts1'));
    const redrawn = formFor(answer.body, 'add', having('bseedfacts1'));
    expectFault(answer.body, redrawn, 'type', 'content.fault.format');
  });

  test('33. add: an after out of form is 422; one that names no block is 404', async () => {
    await expectStatus(
      'add',
      { type: 'rich_text', after: 'Not A Key' },
      422,
      having('bseedfacts1'),
    );
    await expectStatus(
      'add',
      { type: 'rich_text', after: 'bnoblock001' },
      404,
      having('bseedfacts1'),
    );
  });

  test('33. move: a direction that is neither up nor down is 422', async () => {
    await expectStatus('move', { direction: 'sideways' }, 422, having('bseedfacts1'));
  });

  test('33. move and remove: a block out of form is 422; one that names no block is 404', async () => {
    await expectStatus('move', { block: 'Not A Key' }, 422, having('bseedfacts1'));
    await expectStatus('move', { block: 'bnoblock001' }, 404, having('bseedfacts1'));
    await expectStatus('remove', { block: 'Not A Key' }, 422, having('bseedfacts1'));
    await expectStatus('remove', { block: 'bnoblock001' }, 404, having('bseedfacts1'));
  });

  test('33. save: a block that names no block is 404', async () => {
    await expectStatus('save', { block: 'bnoblock001' }, 404, having('bseedhero01'));
  });

  test('33, 46. a version that is no whole number is 409 stale and changes nothing', async () => {
    // Ruling 46: a text that is no version names no draft the editor drew, so it is `stale`, as in the
    // season editor; ruling 32's "a value out of its form" does not cover `expected`.
    for (const expected of ['latest', '-1', '1.5', '']) {
      const before = await draftOf('home');
      const { answer } = await submit('home', 'save', { expected }, having('bseedhero01'));
      expect(answer.status, `expected=${expected}`).toBe(409);
      expect(textOf(answer.body), `expected=${expected}`).toContain(t('content.refused.stale'));
      expect(headerOf(answer, 'location')).toBe('');
      expect(await draftOf('home')).toEqual(before);
    }
  });

  test('33. a post that names no action of the page is 400', async () => {
    await expectStatus('save', { action: 'drop' }, 400, having('bseedhero01'));
    await expectStatus('save', { action: null }, 400, having('bseedhero01'));
  });

  test('33. every form of the editor but open carries expected, the version of the draft', async () => {
    const draft = await draftOf('home');
    const drawn = await view(ana, editor('home'));
    // The sheet that asks before typed text is left waits in a template (docs/slices/P1-22.md, repair 8): it is no form of
    // the page, and its script answers it without a post.
    const page = ownPartOf(drawn.body).replace(/<template data-leaving>[\s\S]*?<\/template>/, '');
    const forms = formsOf(page);
    expect(forms.length).toBeGreaterThan(0);
    for (const form of forms) {
      const name = form.action ?? form.attributes.get('action') ?? '';
      expect(holds(form, 'expected'), name).toBe(true);
      expect(controlOf(form, 'expected').value, name).toBe(String(draft?.version));
    }
    const plain = await view(ana, editor('resources'));
    expect(holds(formFor(plain.body, 'open'), 'expected')).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33. expected that is not the draft's version, and the other refusals of ruling 32
// ---------------------------------------------------------------------------------------------------------

describe("33. expected that is not the draft's version is 409, the editor drawn with the newer draft", () => {
  /**
   * Each action with the form that posts it on the page about (the one `where` picks) and its changes.
   * Discard and restore are posted with confirm=yes, the form a question draws.
   */
  const ACTIONS: [string, Record<string, string>, (form: Form) => boolean][] = [
    ['save', { 'body.en': 'Example stale words of a save' }, having('bseedtext01')],
    ['add', { type: 'rich_text' }, having('bseedtext01')],
    ['move', {}, having('bseedtext01')],
    ['remove', {}, having('bseedteam01')],
    ['discard', { confirm: 'yes' }, () => true],
    ['publish', {}, () => true],
  ];

  beforeAll(async () => {
    await opened('about');
  }, LONG_TIMEOUT);

  for (const [action, changes, where] of ACTIONS) {
    test(`33. ${action} with the version before someone else's save is 409 stale, and nothing of the post is kept`, async () => {
      const drawn = await view(ana, editor('about'));
      const form = formFor(drawn.body, action, where);
      // Someone else saves the draft between the read and the post.
      const other = await submit(
        'about',
        'save',
        { 'body.en': `Example words saved by someone else before ${action}` },
        having('bseedtext01'),
      );
      expect(other.answer.status, roleText(other.answer.body, 'alert')).toBe(303);
      const before = await draftOf('about');
      const answer = await post(ana, targetOf(form, editor('about')), bodyOf(form, changes));
      expect(answer.status, `${action}: ${roleText(answer.body, 'alert')}`).toBe(409);
      expect(headerOf(answer, 'location')).toBe('');
      expect(textOf(answer.body)).toContain(t('content.refused.stale'));
      expect(answer.body).not.toContain('Example stale words');
      expect(textOf(answer.body)).toContain(`Example words saved by someone else before ${action}`);
      expect(await draftOf('about')).toEqual(before);
      // The editor drawn again carries the version as it is now.
      const redrawn = formFor(answer.body, 'save', having('bseedtext01'));
      expect(controlOf(redrawn, 'expected').value).toBe(String(before?.version));
    });
  }

  test("33. restore with the version before someone else's save is 409 stale, and the draft is kept", async () => {
    const history = await view(ana, `${editor('about')}/history`);
    expect(history.status).toBe(200);
    const form = formFor(history.body, 'restore', restoring(1));
    const other = await submit(
      'about',
      'save',
      { 'body.en': 'Example words saved by someone else before restore' },
      having('bseedtext01'),
    );
    expect(other.answer.status).toBe(303);
    const before = await draftOf('about');
    const answer = await post(
      ana,
      targetOf(form, `${editor('about')}/history`),
      bodyOf(form, { confirm: 'yes', expected: String((before?.version ?? 2) - 1) }),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(409);
    expect(textOf(answer.body)).toContain(t('content.refused.stale'));
    expect(await draftOf('about')).toEqual(before);
  });
});

describe('32. the other refusals: no_draft and not_ready are 409, each saying which', () => {
  test('32. a save posted after the draft was discarded is 409 no_draft, and no draft is made', async () => {
    await opened('mission');
    const drawn = await view(ana, editor('mission'));
    const form = formFor(drawn.body, 'save', having('bseedmstep1'));
    const discard = await submit('mission', 'discard', { confirm: 'yes' });
    expect(discard.answer.status, roleText(discard.answer.body, 'alert')).toBe(303);
    expect(await draftOf('mission')).toBeNull();
    const answer = await post(ana, targetOf(form, editor('mission')), bodyOf(form));
    expect(answer.status, roleText(answer.body, 'alert')).toBe(409);
    expect(textOf(answer.body)).toContain(t('content.refused.no_draft'));
    expect(await draftOf('mission')).toBeNull();
  });

  test('32. a publication of a draft whose picture is pending is 409 not_ready, naming the block, nothing published', async () => {
    const draft = await opened('contact');
    const asset = '5eed0099-0000-4000-8000-0000000000c1';
    await withClient(database.urls.admin, async (client) => {
      await client.query(
        `insert into media_asset (id, kind, content_type, hash, byte_size, state, uploaded_by)
         values ($1, 'image', 'image/jpeg', $2, 1, 'pending', $3)`,
        [asset, 'a'.repeat(64), ANA_PERSON],
      );
      const blocks = draft.blocks as StoredBlock[];
      const people = blocks.find((block) => block.key === 'bseedcteam1') as {
        people: StoredBlock[];
      };
      const [first] = people.people;
      if (first === undefined) throw new Error('The contact page has no person');
      first['picture'] = { asset, alt: { en: 'Example portrait' } };
      await client.query(
        'update page_revision set blocks = $1::jsonb, version = version + 1 where id = $2',
        [JSON.stringify(blocks), draft.id],
      );
      await client.query(
        'insert into page_revision_media (revision_id, asset_id) values ($1, $2)',
        [draft.id, asset],
      );
    });
    const before = await draftOf('contact');
    const { answer } = await submit('contact', 'publish');
    expect(answer.status, roleText(answer.body, 'alert')).toBe(409);
    const words = textOf(answer.body);
    expect(words).toContain(t('content.refused.not_ready'));
    const named =
      words.includes('bseedcteam1') ||
      words.includes(t('content.block.heading', { type: t('content.type.people'), place: '2' }));
    expect(named, 'the people block is named').toBe(true);
    expect(await draftOf('contact')).toEqual(before);
    expect((await revisionsOf('contact')).filter((row) => row.status === 'published')).toHaveLength(
      1,
    );
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33. After a change, 303 to the editor with ?done
// ---------------------------------------------------------------------------------------------------------

/** Checks a 303 to the editor of `key` with `?done=action`, and that the editor then says so. */
async function expectDone(answer: Answer, key: string, action: string): Promise<URL> {
  expect(answer.status, `${action}: ${roleText(answer.body, 'alert')}`).toBe(303);
  expect(answer.body, action).toBe('');
  expect(headerOf(answer, 'cache-control'), action).toContain('no-store');
  const location = new URL(headerOf(answer, 'location'), app.origin);
  expect(location.origin, action).toBe(app.origin);
  expect(location.pathname, action).toBe(editor(key));
  expect(location.searchParams.get('done'), action).toBe(action);
  const followed = await view(ana, `${location.pathname}${location.search}`);
  expect(followed.status, action).toBe(200);
  expect(roleText(followed.body, 'status'), action).toContain(
    t(`content.done.${action}` as MessageKey),
  );
  return location;
}

describe('33. after a change the answer is 303 to the editor with ?done, and each action makes its one change', () => {
  test('33. open: 303 with ?done=open, a draft holding the current blocks', async () => {
    expect(await draftOf('rules')).toBeNull();
    const { answer } = await submit('rules', 'open');
    const location = await expectDone(answer, 'rules', 'open');
    expect([...location.searchParams.keys()].filter((name) => name !== 'left')).toEqual(['done']);
    expect(leftOf(location.href)).toEqual([]);
    const [published] = await revisionsOf('rules');
    expect(await draftBlocks('rules')).toEqual(published?.blocks);
  });

  test('33. save: 303 with ?done=save; the one field changes, every other block is as it was', async () => {
    const before = await draftBlocks('rules');
    const { answer } = await submit(
      'rules',
      'save',
      { 'body.en': 'Example rules, saved once.' },
      having('bseedrtext1'),
    );
    await expectDone(answer, 'rules', 'save');
    const after = await draftBlocks('rules');
    expect(keysOf(after)).toEqual(keysOf(before));
    expect(valueAt(after[0], 'body.en')).toBe('Example rules, saved once.');
    expect(valueAt(after[0], 'body.ro')).toEqual(valueAt(before[0], 'body.ro'));
    expect(after.slice(1)).toEqual(before.slice(1));
  });

  test('33. add: 303 with ?done=add; a block of the type after the named one, under a new key, its fields empty', async () => {
    const before = await draftBlocks('rules');
    const { answer } = await submit('rules', 'add', { type: 'rich_text' }, having('bseedrtext1'));
    await expectDone(answer, 'rules', 'add');
    const after = await draftBlocks('rules');
    expect(after).toHaveLength(before.length + 1);
    const added = after[1];
    expect(added?.type).toBe('rich_text');
    expect(String(added?.key)).toMatch(/^b[a-z0-9]{10}$/);
    expect(keysOf(before)).not.toContain(added?.key);
    expect(valueAt(added, 'body.en') ?? '').toBe('');
    expect(valueAt(added, 'body.ro')).toBeUndefined();
    expect(valueAt(added, 'body.es')).toBeUndefined();
    expect([after[0], ...after.slice(2)]).toEqual(before);
  });

  test('33. move: 303 with ?done=move; the block one place down, the others in their order', async () => {
    const before = await draftBlocks('rules');
    const { answer } = await submit(
      'rules',
      'move',
      {},
      (form) => having('bseedrtext1')(form) && having('down')(form),
    );
    await expectDone(answer, 'rules', 'move');
    const after = await draftBlocks('rules');
    expect(keysOf(after)).toEqual([before[1]?.key, before[0]?.key, ...keysOf(before.slice(2))]);
  });

  test('33. remove: 303 with ?done=remove; the block is gone, the others as they were', async () => {
    const before = await draftBlocks('rules');
    const added = before[0];
    if (typeof added?.key !== 'string') throw new Error('The added block has no key');
    const { answer } = await submit('rules', 'remove', {}, having(added.key));
    await expectDone(answer, 'rules', 'remove');
    expect(await draftBlocks('rules')).toEqual(before.slice(1));
  });

  test('33. publish: 303 with ?done=publish; the draft becomes revision 2 and no draft is left', async () => {
    const draft = await draftOf('rules');
    const { answer } = await submit('rules', 'publish');
    await expectDone(answer, 'rules', 'publish');
    expect(await draftOf('rules')).toBeNull();
    const published = await revisionsOf('rules');
    expect(published.map((row) => [row.number, row.status])).toEqual([
      [1, 'published'],
      [2, 'published'],
    ]);
    expect(published[1]?.id).toBe(draft?.id);
  });

  test('33. restore without a draft asks nothing: 303 with ?done=restore, a draft holding revision 1', async () => {
    const history = await view(ana, `${editor('rules')}/history`);
    expect(history.status).toBe(200);
    const form = formFor(history.body, 'restore', restoring(1));
    const answer = await post(ana, targetOf(form, `${editor('rules')}/history`), bodyOf(form));
    const location = await expectDone(answer, 'rules', 'restore');
    expect(leftOf(location.href)).toEqual([]);
    const [first] = await revisionsOf('rules');
    expect(await draftBlocks('rules')).toEqual(first?.blocks);
  });

  test('33. discard, confirmed: 303 with ?done=discard, and no draft is left', async () => {
    const { answer } = await submit('rules', 'discard', { confirm: 'yes' });
    await expectDone(answer, 'rules', 'discard');
    expect(await draftOf('rules')).toBeNull();
  });

  test('33. a page opened with ?lang keeps it in the redirect after a change', async () => {
    await opened('rules');
    const path = `${editor('rules')}?lang=es`;
    const drawn = await view(ana, path);
    expect(drawn.status).toBe(200);
    const form = formFor(drawn.body, 'save', having('bseedrtext1'));
    const answer = await post(
      ana,
      targetOf(form, path),
      bodyOf(form, { 'body.en': 'Example rules, saved in Spanish.' }),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    const location = new URL(headerOf(answer, 'location'), app.origin);
    expect(location.pathname).toBe(editor('rules'));
    expect(location.searchParams.get('done')).toBe('save');
    expect(location.searchParams.get('lang')).toBe('es');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33. Discard and restore over a draft ask first
// ---------------------------------------------------------------------------------------------------------

describe('33. discard, and restore over a draft, change nothing without confirm=yes', () => {
  beforeAll(async () => {
    await opened('get-involved');
    const drawn = await view(ana, editor('get-involved'));
    const field = firstEnglish(formFor(drawn.body, 'save', having('bseedgcall1')));
    const { answer } = await submit(
      'get-involved',
      'save',
      { [field]: 'Example words kept by the question' },
      having('bseedgcall1'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
  }, LONG_TIMEOUT);

  test('33. discard: the first post draws the question and a form with confirm=yes; nothing changes', async () => {
    const before = await draftOf('get-involved');
    const { answer } = await submit('get-involved', 'discard', { confirm: null });
    expect(answer.status, roleText(answer.body, 'alert')).not.toBe(303);
    expect(answer.status).toBeLessThan(400);
    expect(headerOf(answer, 'location')).toBe('');
    expect(textOf(answer.body)).toContain(t('content.confirm.discard'));
    const confirm = formFor(answer.body, 'discard', having('yes'));
    expect(controlOf(confirm, 'confirm').value).toBe('yes');
    expect(controlOf(confirm, 'expected').value).toBe(String(before?.version));
    expect(await draftOf('get-involved')).toEqual(before);
  });

  test('33. discard: a confirm other than yes is 422 with the fault format beside confirm, and changes nothing', async () => {
    const before = await draftOf('get-involved');
    const { answer } = await submit('get-involved', 'discard', { confirm: 'no' });
    expect(answer.status, roleText(answer.body, 'alert')).toBe(422);
    expect(headerOf(answer, 'location')).toBe('');
    // The page draws no control of confirm: the line of the refusal names the fault as the page's.
    const alert = roleText(answer.body, 'alert');
    expect(alert).toContain(t('content.refused.invalid'));
    expect(alert).toContain(`${t('content.refused.page')} ${t('content.fault.format')}`);
    // And it asks no question: a confirm out of form is not read as a first post.
    expect(textOf(answer.body)).not.toContain(t('content.confirm.discard'));
    expect(await draftOf('get-involved')).toEqual(before);
  });

  test('33. restore over a draft: the first post draws the question and a form with confirm=yes; nothing changes', async () => {
    const before = await draftOf('get-involved');
    const history = await view(ana, `${editor('get-involved')}/history`);
    expect(history.status).toBe(200);
    const form = formFor(history.body, 'restore', restoring(1));
    const answer = await post(
      ana,
      targetOf(form, `${editor('get-involved')}/history`),
      bodyOf(form, { confirm: null }),
    );
    expect(answer.status, roleText(answer.body, 'alert')).not.toBe(303);
    expect(answer.status).toBeLessThan(400);
    expect(textOf(answer.body)).toContain(t('content.confirm.restore', { number: '1' }));
    const confirm = formFor(answer.body, 'restore', having('yes'));
    expect(controlOf(confirm, 'confirm').value).toBe('yes');
    expect(await draftOf('get-involved')).toEqual(before);

    // The form the question draws replaces the draft with the revision.
    const confirmed = await post(ana, targetOf(confirm, editor('get-involved')), bodyOf(confirm));
    await expectDone(confirmed, 'get-involved', 'restore');
    const [first] = await revisionsOf('get-involved');
    expect(await draftBlocks('get-involved')).toEqual(first?.blocks);
  });

  test('33. discard: the form the question draws discards the draft', async () => {
    const { answer } = await submit('get-involved', 'discard', { confirm: null });
    const confirm = formFor(answer.body, 'discard', having('yes'));
    const confirmed = await post(ana, targetOf(confirm, editor('get-involved')), bodyOf(confirm));
    await expectDone(confirmed, 'get-involved', 'discard');
    expect(await draftOf('get-involved')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33. Open and restore carry left (ruling 31)
// ---------------------------------------------------------------------------------------------------------

/** A block that passes draft mode, and one whose markup no draft takes, in the revision this file writes. */
const KEPT_BLOCK = 'bresgood001';
const LEFT_BLOCK = 'bleftout001';

describe('33. open and restore carry the blocks a draft did not take as ?left, and the editor names them', () => {
  beforeAll(async () => {
    // The seed publishes no revision of resources: this one is written as the seed writes its rows, with a
    // block a draft does not take (markup), as a block the library has since outgrown would be.
    await withClient(database.urls.admin, async (client) => {
      const page = await client.query<{ id: string }>(
        `insert into page (key) values ('resources') returning id`,
      );
      await client.query(
        `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
         values ($1, 1, 'published', $2::jsonb, $3, now(), $3)`,
        [
          page.rows[0]?.id,
          JSON.stringify([
            { key: KEPT_BLOCK, type: 'rich_text', body: { en: 'Example resources.' } },
            { key: LEFT_BLOCK, type: 'rich_text', body: { en: 'Example <b>outgrown</b> words.' } },
          ]),
          ANA_PERSON,
        ],
      );
    });
  }, LONG_TIMEOUT);

  test('33. open: 303 with ?done=open&left naming the block by key and type; the draft holds the other', async () => {
    const { answer } = await submit('resources', 'open');
    const location = await expectDone(answer, 'resources', 'open');
    expect(leftOf(location.href)).toEqual([`${LEFT_BLOCK}:rich_text`]);
    expect(keysOf(await draftBlocks('resources'))).toEqual([KEPT_BLOCK]);
    const followed = await view(ana, `${location.pathname}${location.search}`);
    const words = textOf(followed.body);
    expect(words).toContain(t('content.left.notCarried'));
    expect(words).toContain(LEFT_BLOCK);
    expect(words).not.toContain('outgrown');
  });

  test('33. anything in left that is not a pair of a key and a type in form is ignored', async () => {
    const left = ['Not A Key:rich_text', 'bnoblock001:countdown', 'bnoblock002', ':rich_text'].join(
      ',',
    );
    const answer = await view(ana, `${editor('resources')}?left=${encodeURIComponent(left)}`);
    expect(answer.status).toBe(200);
    const words = textOf(answer.body);
    expect(words).not.toContain(t('content.left.notCarried'));
    for (const fragment of ['Not A Key', 'bnoblock001', 'bnoblock002', 'countdown']) {
      expect(words, fragment).not.toContain(fragment);
    }
  });

  test('33. left names at most 30 blocks', async () => {
    const pairs = Array.from(
      { length: 31 },
      (_, index) => `bmany${String(index).padStart(6, '0')}:rich_text`,
    );
    const answer = await view(
      ana,
      `${editor('resources')}?left=${encodeURIComponent(pairs.join(','))}`,
    );
    expect(answer.status).toBe(200);
    const page = ownPartOf(answer.body);
    const named = pairs.filter((pair) => page.includes(pair.split(':')[0] ?? ''));
    expect(named.length).toBeGreaterThan(0);
    expect(named.length).toBeLessThanOrEqual(30);
  });

  test('33. restore without a draft: 303 with ?done=restore&left naming the same block', async () => {
    const published = await submit('resources', 'publish');
    await expectDone(published.answer, 'resources', 'publish');
    const history = await view(ana, `${editor('resources')}/history`);
    const form = formFor(history.body, 'restore', restoring(1));
    const answer = await post(ana, targetOf(form, `${editor('resources')}/history`), bodyOf(form));
    const location = await expectDone(answer, 'resources', 'restore');
    expect(leftOf(location.href)).toEqual([`${LEFT_BLOCK}:rich_text`]);
    expect(keysOf(await draftBlocks('resources'))).toEqual([KEPT_BLOCK]);
  });

  test('33. a draft read with a stored block that no longer passes shows it by key and type', async () => {
    const draft = await draftOf('resources');
    if (draft === null) throw new Error('resources has no draft');
    await withClient(database.urls.admin, async (client) => {
      await client.query(
        'update page_revision set blocks = $1::jsonb, version = version + 1 where id = $2',
        [
          JSON.stringify([
            ...(draft.blocks as unknown[]),
            { key: LEFT_BLOCK, type: 'rich_text', body: { en: 'Example <i>stored</i> words.' } },
          ]),
          draft.id,
        ],
      );
    });
    const answer = await view(ana, editor('resources'));
    expect(answer.status).toBe(200);
    const words = textOf(answer.body);
    expect(words).toContain(t('content.left.leftOut'));
    expect(words).toContain(LEFT_BLOCK);
    expect(words).not.toContain('stored</i>');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 36. Publishing writes one audit entry; saving a draft writes none
// ---------------------------------------------------------------------------------------------------------

describe('36. publishing writes one audit entry page.publish naming the revision; saving a draft none', () => {
  const WORDS = 'Example audited words of the terms';

  test('36. opening and changing a draft by save, add, move and remove write no audit entry', async () => {
    // The entries are read before the page has a draft, so that an entry written by open would show.
    expect(await draftOf('terms'), 'terms has a draft before open').toBeNull();
    const before = await auditRows();
    const open = await submit('terms', 'open');
    await expectDone(open.answer, 'terms', 'open');
    expect(await draftOf('terms'), 'open left no draft').not.toBeNull();
    const saved = await submit('terms', 'save', { 'body.en': WORDS }, having('bseedttext1'));
    await expectDone(saved.answer, 'terms', 'save');
    const added = await submit('terms', 'add', { type: 'questions' }, having('bseedttext1'));
    await expectDone(added.answer, 'terms', 'add');
    const moved = await submit(
      'terms',
      'move',
      {},
      (form) => having('bseedttext1')(form) && having('down')(form),
    );
    await expectDone(moved.answer, 'terms', 'move');
    const blocks = await draftBlocks('terms');
    const extra = blocks.find((block) => block.type === 'questions');
    if (typeof extra?.key !== 'string') throw new Error('The added block is not in the draft');
    const removed = await submit('terms', 'remove', {}, having(extra.key));
    await expectDone(removed.answer, 'terms', 'remove');
    expect(await auditRows()).toEqual(before);
  });

  test('36. publishing writes exactly one entry: page.publish, page_revision, the revision id, status and published_at', async () => {
    const draft = await draftOf('terms');
    if (draft === null) throw new Error('terms has no draft');
    const before = await auditRows();
    const { answer } = await submit('terms', 'publish');
    await expectDone(answer, 'terms', 'publish');
    const after = await auditRows();
    const added = after.slice(before.length);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(added).toHaveLength(1);
    const [entry] = added;
    expect(entry?.action).toBe('page.publish');
    expect(entry?.entity).toBe('page_revision');
    expect(entry?.entity_id).toBe(draft.id);
    expect([...(entry?.fields ?? [])].sort()).toEqual(['published_at', 'status']);
    expect(entry?.actor_person).toBe(ANA_PERSON);
    // The page's key and number are the row's, read by that id; the entry holds no text of the page.
    const named = (await revisionsOf('terms')).find((row) => row.id === entry?.entity_id);
    expect(named?.status).toBe('published');
    expect(named?.number).toBe(2);
    const written = JSON.stringify(entry);
    expect(written).not.toContain(WORDS);
    expect(written).not.toContain('terms');
    for (const block of named?.blocks as StoredBlock[]) {
      const english = valueAt(block, 'body.en');
      if (typeof english === 'string') expect(written).not.toContain(english.slice(0, 20));
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 48. The preview's way back keeps the editor's language
// ---------------------------------------------------------------------------------------------------------

/** The addresses of the links of `markup`, against the service's origin. */
function linksOf(markup: string): URL[] {
  return [...markup.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)]
    .map((match) => attributesOf(match[1] ?? '').get('href'))
    .filter((href): href is string => href !== undefined && href !== '')
    .map((href) => new URL(href, app.origin));
}

/**
 * The page's own part of `markup`, under the panel's frame: the frame's links (the side bar, the trail,
 * a record's tabs) keep the page's own `?lang=`, as every link of the panel does (docs/panel.md), and are
 * not the page's links back.
 */
function pageOf(markup: string): string {
  const start = markup.indexOf('<div class="pn-page">');
  return start === -1 ? markup : markup.slice(start);
}

/** The one link of the page's own part of `markup` whose address `where` picks; fails unless there is one. */
function linkTo(markup: string, what: string, where: (url: URL) => boolean): URL {
  const found = linksOf(pageOf(markup)).filter(where);
  expect(found, `${what}: ${found.map((url) => url.href).join(', ')}`).toHaveLength(1);
  const [url] = found;
  if (url === undefined) throw new Error(`No link to ${what}`);
  return url;
}

/** The language a page is drawn in, as its `<html lang>` names it. */
function htmlLanguage(markup: string): string | undefined {
  return /<html\b[^>]*\blang="([^"]*)"/i.exec(markup)?.[1];
}

describe("48. the preview's links back carry the language the editor was drawn in", () => {
  beforeAll(async () => {
    await opened('home');
  }, LONG_TIMEOUT);

  test('48. from a Romanian editor, the English preview leads back to the Romanian editor and history', async () => {
    const editing = await view(ana, `${editor('home')}?lang=ro`);
    expect(editing.status).toBe(200);
    expect(htmlLanguage(editing.body)).toBe('ro');
    // The editor has one preview, in its own language; the English one is a tap away inside it.
    const own = linkTo(
      editing.body,
      'the preview of the draft',
      (url) =>
        url.pathname === `${editor('home')}/preview` && url.searchParams.get('lang') === 'ro',
    );
    const preview = linkTo(
      (await view(ana, `${own.pathname}${own.search}`)).body,
      'the English preview of the draft',
      (url) =>
        url.pathname === `${editor('home')}/preview` && url.searchParams.get('lang') === 'en',
    );
    const previewed = await view(ana, `${preview.pathname}${preview.search}`);
    expect(previewed.status).toBe(200);
    expect(htmlLanguage(previewed.body), 'the preview is drawn in its own language').toBe('en');

    const back = linkTo(previewed.body, 'the editor', (url) => url.pathname === editor('home'));
    expect(back.searchParams.get('lang')).toBe('ro');
    const history = linkTo(
      previewed.body,
      'the history',
      (url) => url.pathname === `${editor('home')}/history`,
    );
    expect(history.searchParams.get('lang')).toBe('ro');
    const returned = await view(ana, `${back.pathname}${back.search}`);
    expect(returned.status).toBe(200);
    expect(htmlLanguage(returned.body), 'the editor is drawn as it was left').toBe('ro');

    // The preview's own links to its other languages carry the editor's language on.
    const spanish = linkTo(
      previewed.body,
      'the Spanish preview',
      (url) =>
        url.pathname === `${editor('home')}/preview` && url.searchParams.get('lang') === 'es',
    );
    const other = await view(ana, `${spanish.pathname}${spanish.search}`);
    expect(htmlLanguage(other.body)).toBe('es');
    const fromSpanish = linkTo(other.body, 'the editor', (url) => url.pathname === editor('home'));
    expect(fromSpanish.searchParams.get('lang')).toBe('ro');
  });

  test("48. from the history, a revision's preview in another language leads back in the history's language", async () => {
    const listed = await view(ana, `${editor('home')}/history?lang=es`);
    expect(listed.status).toBe(200);
    const preview = linkTo(
      listed.body,
      'the preview of revision 1',
      (url) =>
        url.pathname === `${editor('home')}/preview` && url.searchParams.get('revision') === '1',
    );
    const first = await view(ana, `${preview.pathname}${preview.search}`);
    expect(first.status).toBe(200);
    const english = linkTo(
      first.body,
      'the English preview of revision 1',
      (url) =>
        url.pathname === `${editor('home')}/preview` && url.searchParams.get('lang') === 'en',
    );
    const previewed = await view(ana, `${english.pathname}${english.search}`);
    expect(htmlLanguage(previewed.body)).toBe('en');
    const history = linkTo(
      previewed.body,
      'the history',
      (url) => url.pathname === `${editor('home')}/history`,
    );
    expect(history.searchParams.get('lang')).toBe('es');
  });
});

// ---------------------------------------------------------------------------------------------------------
// A key that is no page key
// ---------------------------------------------------------------------------------------------------------

describe('30. a key that is no page key is 404 on every route of the editor', () => {
  test('30. the editor, its post, the history and the preview of a key outside PAGE_KEYS are 404', async () => {
    expect(PAGE_KEYS).not.toContain('apply');
    for (const key of ['nothing', 'apply', 'Home', 'files']) {
      for (const path of [
        editor(key),
        `${editor(key)}/history`,
        `${editor(key)}/preview?revision=1&lang=en`,
      ]) {
        const answer = await view(ana, path);
        expect(answer.status, `GET ${path}`).toBe(404);
      }
      const posted = await post(ana, editor(key), 'action=open');
      expect(posted.status, `POST ${editor(key)}`).toBe(404);
    }
    const rows = await withClient(database.urls.admin, async (client) =>
      (await client.query<{ key: string }>('select key from page order by key')).rows.map(
        (row) => row.key,
      ),
    );
    for (const key of rows) expect(PAGE_KEYS as readonly string[]).toContain(key);
  });

  test('30, 44. an upload to a key that names no page is 404 without a body, not stored', async () => {
    const answer = await send(app, {
      method: 'POST',
      path: `${editor('nothing')}/upload`,
      headers: {
        cookie: ana,
        origin: app.origin,
        'content-type': 'multipart/form-data; boundary=example',
      },
      body: '--example--\r\n',
    });
    expect(answer.status).toBe(404);
    expect(answer.body).toBe('');
    expect(headerOf(answer, 'cache-control')).toContain('no-store');
  });

  test('44. /admin/pages/files names no page: 404', async () => {
    expect((await view(ana, '/admin/pages/files')).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 30. The list's counts of missing texts, which the mutation check of part 2 found no test to hold
// ---------------------------------------------------------------------------------------------------------

/** The text of the last cell of the list's row that links to the editor of `key`: its missing texts. */
function missingOf(markup: string, key: string): string {
  const row = [...markup.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((match) => match[1] ?? '')
    .find((inner) => linksOf(inner).some((url) => url.pathname === editor(key)));
  if (row === undefined) throw new Error(`The list has no row of ${key}`);
  const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((match) =>
    textOf(match[1] ?? ''),
  );
  return cells.at(-1) ?? '';
}

describe('30. the list counts the Romanian and Spanish texts missing, of the draft or else of the current revision', () => {
  test('32. a System Admin with a second factor reads the list with the Romanian and Spanish texts missing from the draft, or from the current revision without one', async () => {
    // privacy: a draft of two blocks, one in English alone and one in English and Romanian.
    const privacy = await opened('privacy');
    await withClient(database.urls.admin, async (client) => {
      await client.query(
        'update page_revision set blocks = $1::jsonb, version = version + 1 where id = $2',
        [
          JSON.stringify([
            { key: 'bmissing001', type: 'rich_text', body: { en: 'Example words.' } },
            {
              key: 'bmissing002',
              type: 'rich_text',
              body: { en: 'More example words.', ro: 'Mai multe cuvinte exemplu.' },
            },
          ]),
          privacy.id,
        ],
      );
    });
    // mission: no draft, and a current revision in English and Spanish alone, written as the seed writes it.
    if ((await draftOf('mission')) !== null) {
      const { answer } = await submit('mission', 'discard', { confirm: 'yes' });
      expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    }
    await withClient(database.urls.admin, async (client) => {
      await client.query(
        `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
         select p.id, coalesce(max(r.number), 0) + 1, 'published', $2::jsonb, $3, now(), $3
           from page p left join page_revision r on r.page_id = p.id
          where p.key = $1
          group by p.id`,
        [
          'mission',
          JSON.stringify([
            {
              key: 'bmissing003',
              type: 'rich_text',
              body: { en: 'Example mission words.', es: 'Palabras de la misión.' },
            },
          ]),
          ANA_PERSON,
        ],
      );
    });
    expect(await draftOf('mission')).toBeNull();

    const answer = await view(ana, '/admin/pages');
    expect(answer.status).toBe(200);
    expect(missingOf(answer.body, 'privacy')).toBe(
      t('content.list.missingCounts', { ro: '1', es: '2' }),
    );
    expect(missingOf(answer.body, 'mission')).toBe(
      t('content.list.missingCounts', { ro: '1', es: '0' }),
    );
  });
});
