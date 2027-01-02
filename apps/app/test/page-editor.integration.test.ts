/**
 * Acceptance tests 32, 33 and 36 of docs/slices/P1-04.md (part 2; rulings 28 to 32 and 36, and 45 to 48 of
 * the review of part 2): the page editor
 * of `app` over HTTP against the built service, on a migrated and seeded database of the file's own.
 * docs/slices/P1-23.md, section 4, moved it to `/website/<key>`, where one part is open at a time and what is open
 * stands in the address; its forms post to `/admin/pages/<key>` as before. The page in its frame, what is saved as it is
 * typed and the opening of Home are of docs/slices/P1-22.md, 3.8.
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
  return /<div class="pn-page"[^>]*>([\s\S]*)<\/main>/i.exec(markup)?.[1] ?? '';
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

/** The pages, in the place Website. */
const LIST = '/website';

/** The address the forms of a page post to; a read of it leads on to the editor. */
function postsTo(key: string): string {
  return `/admin/pages/${key}`;
}

/** What is open in the editor, as its address says it: a part, a language, the versions, a question. */
type Open = Readonly<Record<string, string>>;

/** The editor of a page, with what is open in it. */
function editor(key: string, open: Open = {}): string {
  const query = new URLSearchParams(open).toString();
  return `${LIST}/${key}${query === '' ? '' : `?${query}`}`;
}

/** The fields of one part. */
const part = (block: string): Open => ({ part: block });

/** Where the editor draws the form of an act that is no part's own. */
const DRAWN_AT: Readonly<Record<string, Open>> = {
  publish: { show: 'publish' },
  discard: { show: 'discard' },
  restore: { show: 'versions', version: '1' },
};

interface Submitted {
  answer: Answer;
  /** The form as the page drew it before the post. */
  form: Form;
  /** What was posted. */
  body: URLSearchParams;
}

/**
 * Reads the editor of `key` as Ana with `open` open, takes the form that posts `action` (the one `where` picks), and
 * posts it with `changes` as a browser would.
 */
async function submit(
  key: string,
  action: string,
  changes: Record<string, string | null> = {},
  open: Open = DRAWN_AT[action] ?? {},
  where?: (form: Form) => boolean,
): Promise<Submitted> {
  const address = editor(key, open);
  const drawn = await view(ana, address);
  expect(drawn.status, `the read of ${address} before the post`).toBe(200);
  const form = formFor(drawn.body, action, where);
  const body = bodyOf(form, changes);
  const answer = await post(ana, targetOf(form, address), body);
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

/** Opens a draft of a page as Ana, when it has none; returns the draft. A page is opened by its first change. */
async function opened(key: string): Promise<Row> {
  const existing = await draftOf(key);
  if (existing !== null) return existing;
  const answer = await post(ana, postsTo(key), 'action=open');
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

/** Every route of the editor with a method it takes, as a request of this file makes it. */
const ROUTES: readonly { method: 'GET' | 'POST'; path: string }[] = [
  { method: 'GET', path: LIST },
  { method: 'GET', path: editor('terms') },
  { method: 'GET', path: `${postsTo('terms')}/canvas` },
  { method: 'GET', path: '/admin/pages' },
  { method: 'GET', path: postsTo('terms') },
  { method: 'POST', path: postsTo('terms') },
  { method: 'POST', path: `${postsTo('terms')}/save` },
  { method: 'POST', path: `${postsTo('terms')}/upload` },
  { method: 'GET', path: `${postsTo('home')}/opening` },
  { method: 'POST', path: `${postsTo('home')}/opening` },
  { method: 'GET', path: `${postsTo('terms')}/preview?revision=1&lang=en` },
  { method: 'GET', path: `${postsTo('terms')}/history` },
  {
    method: 'GET',
    path: '/admin/pages/files/5eed0099-0000-4000-8000-000000000001/640.webp',
  },
];

describe('32. every route of the editor is content.manage for the organisation', () => {
  test('32. a System Admin with a second factor reads the list, the editor, the versions and the page in its frame', async () => {
    for (const path of [
      LIST,
      editor('terms'),
      editor('terms', { show: 'versions' }),
      `${postsTo('terms')}/canvas`,
    ]) {
      const answer = await view(ana, path);
      expect(answer.status, `GET ${path}: ${answer.body.slice(0, 300)}`).toBe(200);
      expect(headerOf(answer, 'cache-control'), path).toContain('no-store');
      expect(headerOf(answer, 'x-robots-tag'), path).toContain('noindex');
    }
  });

  test('P1-23. the addresses of before lead on in one step, to what they showed', async () => {
    const led: [string, string][] = [
      ['/admin/pages', LIST],
      [postsTo('terms'), editor('terms')],
      [`${postsTo('terms')}/history`, editor('terms', { show: 'versions' })],
      [
        `${postsTo('terms')}/preview?revision=1&lang=ro`,
        editor('terms', { text: 'ro', show: 'versions', version: '1' }),
      ],
      [`${postsTo('home')}/opening`, editor('home', { part: 'opening' })],
    ];
    for (const [from, to] of led) {
      const answer = await view(ana, from);
      expect(answer.status, from).toBe(303);
      expect(headerOf(answer, 'location'), from).toBe(to);
      expect((await view(ana, to)).status, to).toBe(200);
    }
  });

  test('32. a Coordinator of one season is refused every route with 403 forbidden, and nothing is opened', async () => {
    for (const { method, path } of ROUTES) {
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
    const read = await send(app, { path: LIST });
    expect([302, 303]).toContain(read.status);
    const door = new URL(headerOf(read, 'location'), app.origin);
    expect(door.pathname).toBe('/');
    expect(door.searchParams.get('returnTo')).toBe(LIST);
    // The page in the frame is no page one signs in on the way to.
    expect((await send(app, { path: `${postsTo('terms')}/canvas` })).status).toBe(401);
    for (const path of [postsTo('terms'), `${postsTo('terms')}/save`]) {
      const write = await send(app, {
        method: 'POST',
        path,
        headers: { origin: app.origin, 'content-type': 'application/x-www-form-urlencoded' },
        body: 'action=open',
      });
      expect(write.status, path).toBe(401);
    }
    expect(await draftOf('terms')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------
// P1-23. The page in the editor's own frame
// ---------------------------------------------------------------------------------------------------------

/** The sources a directive of the answer's policy names; `undefined` when it has none. */
function allowed(answer: Answer, directive: string): string | undefined {
  const found = headerOf(answer, 'content-security-policy')
    .split(';')
    .map((each) => each.trim())
    .find((each) => each.startsWith(`${directive} `));
  return found?.slice(directive.length + 1);
}

describe('P1-23. one page may stand in a frame, of this service alone', () => {
  const CANVAS = `${postsTo('about')}/canvas`;

  test('the page in the frame is framed by this service, posts no form and frames nothing', async () => {
    const answer = await view(ana, CANVAS);
    expect(answer.status).toBe(200);
    expect(allowed(answer, 'frame-ancestors')).toBe("'self'");
    expect(allowed(answer, 'form-action')).toBe("'none'");
    expect(allowed(answer, 'frame-src')).toBe("'none'");
    expect(headerOf(answer, 'x-frame-options')).toBe('');
    expect(formsOf(answer.body)).toEqual([]);
  });

  test('what answers in its place is framed by nobody', async () => {
    const refused = [
      await view(sam, CANVAS),
      await send(app, { path: CANVAS }),
      await view(ana, `${CANVAS}?version=999`),
      await view(ana, `${CANVAS}?version=first`),
      await view(ana, `${postsTo('nothing')}/canvas`),
    ];
    expect(refused.map((answer) => answer.status)).toEqual([403, 401, 404, 404, 404]);
    for (const answer of refused) expect(allowed(answer, 'frame-ancestors')).toBe("'none'");
  });

  test('the editor shows this service in a frame, and no other page does; each of them is framed by nobody', async () => {
    for (const path of [LIST, editor('about')]) {
      const answer = await view(ana, path);
      expect(allowed(answer, 'frame-src')?.split(' '), path).toContain("'self'");
      expect(allowed(answer, 'frame-ancestors'), path).toBe("'none'");
    }
    for (const path of ['/calendar', '/website/visits', '/website/pictures']) {
      const answer = await view(ana, path);
      expect(answer.status, path).toBe(200);
      expect(allowed(answer, 'frame-src')?.split(' ') ?? [], path).not.toContain("'self'");
      expect(allowed(answer, 'frame-ancestors'), path).toBe("'none'");
    }
  });

  test('it has the words of the draft, in the language that is written in, and a version those it had', async () => {
    await opened('about');
    const { answer } = await submit(
      'about',
      'save',
      { 'body.en': 'Example words of the draft in its frame.' },
      part('bseedtext01'),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    const draft = textOf((await view(ana, CANVAS)).body);
    expect(draft).toContain('Example words of the draft in its frame.');
    const version = textOf((await view(ana, `${CANVAS}?version=1`)).body);
    expect(version).not.toContain('Example words of the draft in its frame.');
    expect(htmlLanguage((await view(ana, `${CANVAS}?text=ro`)).body)).toBe('ro');
    const discard = await submit('about', 'discard');
    expect(discard.answer.status, roleText(discard.answer.body, 'alert')).toBe(303);
  });

  test('a page that is looked at counts as no visit', async () => {
    await view(ana, CANVAS);
    const counted = await withClient(
      database.urls.admin,
      async (client) =>
        (await client.query<{ rows: string }>('select count(*) as rows from page_visit')).rows,
    );
    expect(counted).toEqual([{ rows: '0' }]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33. The guard's origin check
// ---------------------------------------------------------------------------------------------------------

describe('33. a post without a matching origin is refused by the guard', () => {
  test('33. a post to the editor without Origin or Referer is 403 origin and opens nothing', async () => {
    const answer = await post(ana, postsTo('privacy'), 'action=open', { origin: null });
    expect(answer.status).toBe(403);
    expect(JSON.parse(answer.body)).toEqual({ error: 'origin' });
    expect(await draftOf('privacy')).toBeNull();
  });

  test('33. a post from another origin is 403 origin on the editor, on the save of a part and on the upload', async () => {
    const foreign = 'https://elsewhere.example.org';
    for (const path of ['', '/save', '/upload'].map((end) => `${postsTo('privacy')}${end}`)) {
      const answer = await post(ana, path, 'action=open', { origin: foreign });
      expect(answer.status, `POST ${path}`).toBe(403);
      expect(JSON.parse(answer.body), `POST ${path}`).toEqual({ error: 'origin' });
    }
    expect(await draftOf('privacy')).toBeNull();
  });

  test('33. the same post with the matching origin passes the guard and opens the draft (positive control)', async () => {
    const answer = await post(ana, postsTo('privacy'), 'action=open');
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
  const { answer } = await submit(key, 'save', changes, part(block));
  const what = `save ${block} with ${Object.keys(changes).join(', ')}`;
  expect(answer.status, `${what}: ${roleText(answer.body, 'alert')}`).toBe(422);
  expect(headerOf(answer, 'location'), what).toBe('');
  expect(textOf(answer.body), what).toContain(t('content.refused.invalid'));
  const redrawn = formFor(answer.body, 'save');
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
      part('bseedteam01'),
    );
    expect(answer.status).toBe(303);
  });

  test('H7. what a person does and what stands behind their name take no village, in any language', async () => {
    await opened('about');
    for (const [control, words] of [
      ['people.1.role.en', 'Leads the camp in Example Hill'],
      ['people.1.role.ro', 'Conduce tabăra din Example Hill'],
      ['people.1.name', 'Ana, Example Hill'],
      ['people.1.name', 'Ana Example from Example Hill'],
      ['heading.en', 'The team in Example Hill'],
    ] as const) {
      await expectSaveRefused({
        key: 'about',
        block: 'bseedteam01',
        changes: { [control]: words },
        control,
        fault: 'content.fault.village',
      });
    }
  });

  test('H7. somebody who is called what a village is called is taken, by either name, and so is a role without one', async () => {
    await opened('about');
    await withClient(database.urls.admin, (client) =>
      client.query(`insert into location (name) values ('Florin')`),
    );
    try {
      for (const name of ['Florin Example', 'Sam Florin', 'Sam Example']) {
        const { answer } = await submit(
          'about',
          'save',
          { 'people.1.name': name, 'people.1.role.en': 'Leads the kitchen' },
          part('bseedteam01'),
        );
        expect(answer.status, `${name}: ${roleText(answer.body, 'alert')}`).toBe(303);
      }
      await expectSaveRefused({
        key: 'about',
        block: 'bseedteam01',
        changes: { 'people.1.name': 'Sam Example, Florin' },
        control: 'people.1.name',
        fault: 'content.fault.village',
      });
    } finally {
      await withClient(database.urls.admin, (client) =>
        client.query(`delete from location where name = 'Florin'`),
      );
    }
  });

  test('H7. the words of a portrait take no village, and a draft that holds one is not published', async () => {
    const before = await opened('about');
    const asset = '5eed0099-0000-4000-8000-0000000000c7';
    /** Writes the draft past the editor, with `over` on the second person of the team. */
    const write = async (over: StoredBlock): Promise<void> => {
      const blocks = structuredClone(before.blocks) as StoredBlock[];
      const team = blocks.find((block) => block.key === 'bseedteam01') as { people: StoredBlock[] };
      Object.assign(team.people[1] ?? {}, over);
      await withClient(database.urls.admin, (client) =>
        client.query(
          'update page_revision set blocks = $1::jsonb, version = version + 1 where id = $2',
          [JSON.stringify(blocks), before.id],
        ),
      );
    };
    await withClient(database.urls.admin, async (client) => {
      await client.query(
        `insert into media_asset (id, kind, content_type, hash, byte_size, state, uploaded_by)
         values ($1, 'image', 'image/jpeg', $2, 1, 'pending', $3)`,
        [asset, 'c'.repeat(64), ANA_PERSON],
      );
      await client.query(
        'insert into page_revision_media (revision_id, asset_id) values ($1, $2)',
        [before.id, asset],
      );
    });
    try {
      await write({ picture: { asset, alt: { en: 'Example portrait' } } });
      await expectSaveRefused({
        key: 'about',
        block: 'bseedteam01',
        changes: { 'people.1.picture.alt.en': 'Sam in front of the church of Example Hill' },
        control: 'people.1.picture.alt.en',
        fault: 'content.fault.village',
      });

      await write({ role: { en: 'Leads the camp in Example Hill' } });
      const held = await draftOf('about');
      const { answer } = await submit('about', 'publish');
      expect(answer.status).toBe(422);
      expect(textOf(answer.body)).toContain(t('content.fault.village'));
      expect(await draftOf('about')).toEqual(held);
    } finally {
      await write({});
      await withClient(database.urls.admin, (client) =>
        client.query('delete from page_revision_media where asset_id = $1', [asset]),
      );
    }
  });

  test('a page is not published, now or on a day, with the name of a village that joined the list since it was written', async () => {
    const before = await draftOf('about');
    const day = new Date(Date.now() + 7 * 24 * 3_600_000).toISOString().slice(0, 16);
    await withClient(database.urls.admin, (client) =>
      client.query(`insert into location (name) values ('The North')`),
    );
    try {
      for (const more of [{}, { when: 'day', at: day, zone: 'UTC' }]) {
        const { answer } = await submit('about', 'publish', more);
        expect(answer.status).toBe(422);
        expect(textOf(answer.body)).toContain(t('content.fault.village'));
      }
      expect(await draftOf('about')).toEqual(before);
      expect((await revisionsOf('about')).filter((row) => row.status === 'published')).toHaveLength(
        1,
      );
    } finally {
      await withClient(database.urls.admin, (client) =>
        client.query(`delete from location where name = 'The North'`),
      );
    }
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
      part('bseedhero01'),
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
        part('bseedhero01'),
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
    const { answer, body: sent } = await submit('contact', 'save', body, part('bseedctext1'));
    expect(sent.toString().length, 'the post is above 64 KiB').toBeGreaterThan(65_536);
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    const block = (await draftBlocks('contact')).find((each) => each.key === 'bseedctext1');
    expect(valueAt(block, 'body.en')).toBe(body['body.en']);
    expect(valueAt(block, 'body.ro')).toBe(body['body.ro']);
    expect(valueAt(block, 'body.es')).toBe(body['body.es']);
  });

  test('47. a field posted twice is read by its first value, and the form is drawn again with the value refused', async () => {
    const before = await draftOf('home');
    const drawn = await view(ana, editor('home', part('bseedhero01')));
    const form = formFor(drawn.body, 'save');
    const body = bodyOf(form, { 'headline.en': 'Example <b>bold</b>' });
    body.append('headline.en', 'Example fine headline');
    const answer = await post(ana, targetOf(form, editor('home')), body);
    expect(answer.status, roleText(answer.body, 'alert')).toBe(422);
    const redrawn = formFor(answer.body, 'save');
    expectFault(answer.body, redrawn, 'headline.en', 'content.fault.markup');
    expect(controlOf(redrawn, 'headline.en').value).toBe('Example <b>bold</b>');
    expect(await draftOf('home')).toEqual(before);
  });
});

describe('33. the other actions check their input (422 out of form, 404 for what names nothing, 400 for no action)', () => {
  beforeAll(async () => {
    // Two parts that move themselves, which the seed's home page does not have: each has the button to the other.
    const draft = await opened('home');
    await withClient(database.urls.admin, async (client) => {
      const text = (key: string): StoredBlock => ({
        key,
        type: 'rich_text',
        body: { en: 'Example words of a part that moves.' },
      });
      await client.query(
        'update page_revision set blocks = $1::jsonb, version = version + 1 where id = $2',
        [
          JSON.stringify([
            ...(await draftBlocks('home')),
            text('bseedmove01'),
            text('bseedmove02'),
          ]),
          draft.id,
        ],
      );
    });
  }, LONG_TIMEOUT);

  /** Posts the form of `action` on home with `changes` and expects `status`, with the draft unchanged. */
  async function expectStatus(
    action: string,
    changes: Record<string, string | null>,
    status: number,
    open?: Open,
  ): Promise<Answer> {
    const before = await draftOf('home');
    const { answer } = await submit('home', action, changes, open);
    const what = `${action} with ${JSON.stringify(changes)}`;
    expect(answer.status, `${what}: ${roleText(answer.body, 'alert')}`).toBe(status);
    expect(headerOf(answer, 'location'), what).toBe('');
    expect(await draftOf('home'), what).toEqual(before);
    return answer;
  }

  test('33. add: a type that is not a block type is 422, said where the types are chosen from', async () => {
    const answer = await expectStatus('add', { type: 'countdown' }, 422);
    expect(textOfId(answer.body, 'add-fault')).toBe(t('content.fault.format'));
    expect(answer.body).toMatch(/<details\b[^>]*id="add"[^>]*\bopen\b/);
  });

  test('33. add: an after out of form is 422; one that names no block is 404', async () => {
    await expectStatus('add', { type: 'rich_text', after: 'Not A Key' }, 422);
    await expectStatus('add', { type: 'rich_text', after: 'bnoblock001' }, 404);
  });

  test('33. place and move: a side and a direction out of their form are 422', async () => {
    await expectStatus('place', { side: 'above' }, 422, part('bseedmove01'));
    await expectStatus(
      'place',
      { action: 'move', beside: null, side: null, direction: 'sideways' },
      422,
      part('bseedmove01'),
    );
  });

  test('33. place and remove: a block out of form is 422; one that names no block is 404', async () => {
    for (const name of ['block', 'beside']) {
      await expectStatus('place', { [name]: 'Not A Key' }, 422, part('bseedmove01'));
      await expectStatus('place', { [name]: 'bnoblock001' }, 404, part('bseedmove01'));
    }
    const sure = { confirm: 'yes' };
    await expectStatus('remove', { ...sure, block: 'Not A Key' }, 422, part('bseedmove01'));
    await expectStatus('remove', { ...sure, block: 'bnoblock001' }, 404, part('bseedmove01'));
  });

  test('33. save: a block that names no block is 404', async () => {
    await expectStatus('save', { block: 'bnoblock001' }, 404, part('bseedhero01'));
  });

  test('33, 46. a version that is no whole number is 409 stale and changes nothing', async () => {
    // Ruling 46: a text that is no version names no draft the editor drew, so it is `stale`, as in the
    // season editor; ruling 32's "a value out of its form" does not cover `expected`. A save that carries the mark
    // of its part is held to that instead (docs/slices/P1-22.md, repair 31), so the mark is left out here.
    for (const expected of ['latest', '-1', '1.5', '']) {
      const saved = await expectStatus('save', { expected, base: null }, 409, part('bseedhero01'));
      expect(textOf(saved.body), `expected=${expected}`).toContain(t('content.refused.stale'));
      const published = await expectStatus('publish', { expected }, 409);
      expect(textOf(published.body), `expected=${expected}`).toContain(t('content.refused.stale'));
    }
  });

  test('33. a post that names no action of the page is 400', async () => {
    await expectStatus('save', { action: 'drop' }, 400, part('bseedhero01'));
    await expectStatus('save', { action: null }, 400, part('bseedhero01'));
  });

  test('33. every form of the editor carries expected, the version of the draft, and none without one', async () => {
    const draft = await draftOf('home');
    for (const [key, open, version] of [
      ['home', {}, String(draft?.version)],
      ['home', part('bseedmove01'), String(draft?.version)],
      ['home', { show: 'publish' }, String(draft?.version)],
      ['home', { show: 'discard' }, String(draft?.version)],
      ['home', { show: 'versions', version: '1' }, String(draft?.version)],
      ['rules', {}, ''],
      ['rules', part('bseedrtext1'), ''],
    ] as const) {
      const address = editor(key, open);
      const drawn = await view(ana, address);
      // The sheet that asks before typed text is left waits in a template (docs/slices/P1-22.md, repair 8): it is no
      // form of the page, and its script answers it without a post.
      const page = ownPartOf(drawn.body).replace(
        /<template data-leaving[^>]*>[\s\S]*?<\/template>/,
        '',
      );
      const forms = formsOf(page).filter((form) => form.attributes.get('method') === 'post');
      expect(forms.length, address).toBeGreaterThan(0);
      for (const form of forms) {
        const name = `${address} ${form.action ?? form.attributes.get('action') ?? ''}`;
        expect(holds(form, 'expected'), name).toBe(true);
        expect(controlOf(form, 'expected').value, name).toBe(version);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33. expected that is not the draft's version, and the other refusals of ruling 32
// ---------------------------------------------------------------------------------------------------------

describe("33. expected that is not the draft's version is 409, the editor drawn with the newer draft", () => {
  /** Each act with where its form is drawn on the page about, and what is changed in it. */
  const ACTIONS: [string, Record<string, string | null>, Open][] = [
    // Without the mark of its part a save is held to the version, as every other act.
    ['save', { 'body.en': 'Example stale words of a save', base: null }, part('bseedtext01')],
    ['add', { type: 'rich_text' }, {}],
    ['place', {}, part('bseedtext01')],
    ['remove', { confirm: 'yes' }, part('bseedteam01')],
    ['discard', {}, { show: 'discard' }],
    ['publish', {}, { show: 'publish' }],
    ['restore', { confirm: 'yes' }, { show: 'versions', version: '1' }],
  ];

  beforeAll(async () => {
    await opened('about');
  }, LONG_TIMEOUT);

  /** Somebody else saves the text of the page between a read and a post. */
  async function savedElsewhere(words: string): Promise<Row | null> {
    const other = await submit('about', 'save', { 'body.en': words }, part('bseedtext01'));
    expect(other.answer.status, roleText(other.answer.body, 'alert')).toBe(303);
    return draftOf('about');
  }

  for (const [action, changes, open] of ACTIONS) {
    test(`33. ${action} with the version before someone else's save is 409 stale, and nothing of the post is written`, async () => {
      const address = editor('about', open);
      const form = formFor((await view(ana, address)).body, action);
      const words = `Example words saved by someone else before ${action}`;
      const before = await savedElsewhere(words);
      const answer = await post(ana, targetOf(form, address), bodyOf(form, changes));
      expect(answer.status, `${action}: ${roleText(answer.body, 'alert')}`).toBe(409);
      expect(headerOf(answer, 'location')).toBe('');
      expect(textOf(answer.body)).toContain(t('content.refused.stale'));
      expect(await draftOf('about')).toEqual(before);
      // The editor drawn again carries the version as it is now.
      for (const redrawn of formsOf(ownPartOf(answer.body)).filter((each) =>
        holds(each, 'expected'),
      )) {
        expect(controlOf(redrawn, 'expected').value).toBe(String(before?.version));
      }
      expect(textOf((await view(ana, editor('about', part('bseedtext01')))).body)).toContain(words);
    });
  }

  test('P1-22, repair 31. what somebody else saved in another part is taken in by a save, and kept', async () => {
    const address = editor('about', part('bseedteam01'));
    const form = formFor((await view(ana, address)).body, 'save');
    await savedElsewhere('Example words of another part, saved meanwhile');
    const answer = await post(
      ana,
      targetOf(form, address),
      bodyOf(form, { 'heading.en': 'Example people' }),
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    const blocks = await draftBlocks('about');
    const of = (key: string) => blocks.find((block) => block.key === key);
    expect(valueAt(of('bseedteam01'), 'heading.en')).toBe('Example people');
    expect(valueAt(of('bseedtext01'), 'body.en')).toBe(
      'Example words of another part, saved meanwhile',
    );
  });

  test('P1-22, 3.8. the same part saved by two: 409, both are shown, and the one that is chosen stays', async () => {
    const address = editor('about', part('bseedtext01'));
    const form = formFor((await view(ana, address)).body, 'save');
    const before = await savedElsewhere('Example words of theirs');
    const mine = bodyOf(form, { 'body.en': 'Example words of mine' });
    const answer = await post(ana, targetOf(form, address), mine);
    expect(answer.status).toBe(409);
    expect(await draftOf('about')).toEqual(before);
    const words = textOf(ownPartOf(answer.body));
    for (const shown of [
      t('website.clash.title'),
      'Example words of mine',
      'Example words of theirs',
    ]) {
      expect(words).toContain(shown);
    }
    const keep = formFor(answer.body, 'save', (each) => holds(each, 'keep'));
    const kept = await post(ana, targetOf(keep, address), bodyOf(keep));
    expect(kept.status, roleText(kept.body, 'alert')).toBe(303);
    const text = (await draftBlocks('about')).find((block) => block.key === 'bseedtext01');
    expect(valueAt(text, 'body.en')).toBe('Example words of mine');
  });
});

// ---------------------------------------------------------------------------------------------------------
// P1-22, 3.8. What is saved as it is typed
// ---------------------------------------------------------------------------------------------------------

describe('P1-22, 3.8. a part is saved as it is typed, at an address of its own', () => {
  const TEXT = part('bseedtext01');
  const SAVE = `${postsTo('about')}/save`;

  /** What the script sends: the form of the part as it is drawn, with what was typed. */
  async function typed(
    changes: Record<string, string | null>,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const form = formFor((await view(ana, editor('about', TEXT))).body, 'save');
    const answer = await post(ana, SAVE, bodyOf(form, changes));
    expect(headerOf(answer, 'cache-control')).toContain('no-store');
    return { status: answer.status, body: JSON.parse(answer.body) as Record<string, unknown> };
  }

  beforeAll(async () => {
    await opened('about');
  }, LONG_TIMEOUT);

  test('it answers with the version and the mark of the next save, which then goes in as well', async () => {
    const first = await typed({ 'body.en': 'Example words, typed once' });
    expect(first.status).toBe(200);
    const saved = first.body['saved'] as { expected: number; base: string; at: string };
    const draft = await draftOf('about');
    expect(saved.expected).toBe(draft?.version);
    const second = await typed({
      'body.en': 'Example words, typed twice',
      expected: String(saved.expected),
      base: saved.base,
    });
    expect(second.status).toBe(200);
    const text = (await draftBlocks('about')).find((block) => block.key === 'bseedtext01');
    expect(valueAt(text, 'body.en')).toBe('Example words, typed twice');
  });

  test('a clash, a fault and another act write nothing', async () => {
    const before = await draftOf('about');
    const clash = await typed({ 'body.en': 'Example words', base: 'A'.repeat(22) });
    expect(clash).toEqual({ status: 409, body: { clash: true } });
    const fault = await typed({ 'body.en': 'Example <b>bold</b>' });
    expect(fault.status).toBe(422);
    expect(fault.body['invalid']).toEqual([
      expect.objectContaining({ text: t('content.fault.markup') }),
    ]);
    expect((await post(ana, SAVE, 'action=open')).status).toBe(400);
    expect(await draftOf('about')).toEqual(before);
  });

  test('two saves of two parts at one moment both go in, as often as they meet', async () => {
    const other = part('bseedteam01');
    const formAt = async (at: typeof TEXT) =>
      formFor((await view(ana, editor('about', at))).body, 'save');
    for (const round of ['one', 'two', 'three', 'four', 'five', 'six']) {
      const drawn = [
        bodyOf(await formAt(TEXT), { 'body.en': `Example words, ${round}` }),
        bodyOf(await formAt(other), { 'heading.en': `Example heading, ${round}` }),
      ];
      const answers = await Promise.all(drawn.map((form) => post(ana, SAVE, form)));
      const statuses = answers.map((answer) => answer.status);
      expect(statuses, round).toEqual([200, 200]);
      const blocks = await draftBlocks('about');
      const text = blocks.find((block) => block.key === 'bseedtext01');
      const people = blocks.find((block) => block.key === 'bseedteam01');
      expect(valueAt(text, 'body.en')).toBe(`Example words, ${round}`);
      expect(valueAt(people, 'heading.en')).toBe(`Example heading, ${round}`);
    }
  });

  test('a page that waits for its hour is not saved by a pause in typing, and keeps the hour', async () => {
    const day = new Date(Date.now() + 7 * 24 * 3_600_000).toISOString().slice(0, 16);
    const scheduled = await submit('about', 'publish', { when: 'day', at: day, zone: 'UTC' });
    expect(scheduled.answer.status, roleText(scheduled.answer.body, 'alert')).toBe(303);
    const before = await draftOf('about');
    expect(await typed({ 'body.en': 'Example words, typed while it waits' })).toEqual({
      status: 409,
      body: { waits: true },
    });
    expect(await draftOf('about')).toEqual(before);
    const drawn = await view(ana, editor('about', TEXT));
    expect(textOf(drawn.body)).toContain(t('website.waits'));
    // Its button saves, and the page then waits for no hour.
    const saved = await submit('about', 'save', { 'body.en': 'Example words, saved' }, TEXT);
    expect(saved.answer.status, roleText(saved.answer.body, 'alert')).toBe(303);
    expect(textOf((await view(ana, editor('about', TEXT))).body)).not.toContain(t('website.waits'));
  });
});

describe('P1-22, 3.8. the opening of Home is written for each state of the season', () => {
  test('two people who save two states at one moment both have their words stored', async () => {
    const save = async (state: string, headline: string): Promise<number> => {
      const at = editor('home', { part: 'opening', state });
      const form = formFor((await view(ana, at)).body, 'words.set');
      return (await post(ana, targetOf(form, at), bodyOf(form, { 'headline.en': headline })))
        .status;
    };
    for (const round of ['one', 'two', 'three', 'four']) {
      const statuses = await Promise.all([
        save('preparation', `Example team, ${round}`),
        save('thanks', `Example thanks, ${round}`),
      ]);
      expect(statuses, round).toEqual([303, 303]);
      const { rows } = await withClient(database.urls.admin, (client) =>
        client.query<{ state: string; words: string }>(
          `select t.state, t.headline->>'en' as words
             from season_state_text t join season s on s.id = t.season_id
            where s.featured and t.state in ('preparation', 'thanks')
            order by t.state`,
        ),
      );
      expect(rows.map((row) => row.words)).toEqual([
        `Example team, ${round}`,
        `Example thanks, ${round}`,
      ]);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 32. The other refusals
// ---------------------------------------------------------------------------------------------------------

describe('32. the other refusals: no_draft and not_ready are 409, each saying which', () => {
  test('32. a save posted after the draft was discarded is 409 no_draft, and no draft is made', async () => {
    await opened('mission');
    const drawn = await view(ana, editor('mission', part('bseedmstep1')));
    const form = formFor(drawn.body, 'save');
    const discard = await submit('mission', 'discard');
    expect(discard.answer.status, roleText(discard.answer.body, 'alert')).toBe(303);
    expect(await draftOf('mission')).toBeNull();
    // Saved as it is typed, the script is told to post the form to the editor.
    const typed = await post(ana, `${postsTo('mission')}/save`, bodyOf(form));
    expect([typed.status, JSON.parse(typed.body)]).toEqual([409, { no_draft: true }]);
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
    const people = (before?.blocks as StoredBlock[]).find((block) => block.key === 'bseedcteam1');
    const heading = valueAt(people, 'heading.en');
    const name = typeof heading === 'string' ? heading : t('content.type.people');
    expect(roleText(answer.body, 'alert'), 'the people block is named').toContain(name);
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
  // A save is said by its hour, in the line of the title; every other act in a line of its own.
  if (action === 'save') {
    const stamp = /<p\b[^>]*data-stamp[^>]*>([\s\S]*?)<\/p>/.exec(followed.body)?.[1] ?? '';
    expect(textOf(stamp)).toContain(t('website.saved'));
  } else {
    expect(roleText(followed.body, 'status'), action).toContain(
      t(`content.done.${action}` as MessageKey),
    );
  }
  return location;
}

describe('33. after a change the answer is 303 to the editor with ?done, and each action makes its one change', () => {
  test('33. open: 303 with ?done=open, a draft holding the current blocks', async () => {
    expect(await draftOf('rules')).toBeNull();
    const answer = await post(ana, postsTo('rules'), 'action=open');
    const location = await expectDone(answer, 'rules', 'open');
    expect([...location.searchParams.keys()].filter((name) => name !== 'left')).toEqual(['done']);
    expect(leftOf(location.href)).toEqual([]);
    const [published] = await revisionsOf('rules');
    expect(await draftBlocks('rules')).toEqual(published?.blocks);
    const discard = await submit('rules', 'discard');
    await expectDone(discard.answer, 'rules', 'discard');
  });

  test('P1-22, 3.8. save without a draft: whoever writes is asked nothing first, and the draft has the page with the one field changed', async () => {
    expect(await draftOf('rules')).toBeNull();
    const { answer } = await submit(
      'rules',
      'save',
      { 'body.en': 'Example rules, the first words.' },
      part('bseedrtext1'),
    );
    await expectDone(answer, 'rules', 'save');
    const [published] = await revisionsOf('rules');
    const before = published?.blocks as StoredBlock[];
    const after = await draftBlocks('rules');
    expect(keysOf(after)).toEqual(keysOf(before));
    expect(valueAt(after[0], 'body.en')).toBe('Example rules, the first words.');
    expect(after.slice(1)).toEqual(before.slice(1));
  });

  test('33. save: 303 with ?done=save, to the part that is open; the one field changes, every other block is as it was', async () => {
    const before = await draftBlocks('rules');
    const { answer } = await submit(
      'rules',
      'save',
      { 'body.en': 'Example rules, saved once.' },
      part('bseedrtext1'),
    );
    const location = await expectDone(answer, 'rules', 'save');
    expect(location.searchParams.get('part')).toBe('bseedrtext1');
    const after = await draftBlocks('rules');
    expect(keysOf(after)).toEqual(keysOf(before));
    expect(valueAt(after[0], 'body.en')).toBe('Example rules, saved once.');
    expect(valueAt(after[0], 'body.ro')).toEqual(valueAt(before[0], 'body.ro'));
    expect(after.slice(1)).toEqual(before.slice(1));
  });

  test('33. add: 303 with ?done=add, to the new part; a block of the type after the last one, under a new key, its fields empty', async () => {
    const before = await draftBlocks('rules');
    const { answer } = await submit('rules', 'add', { type: 'rich_text' });
    const location = await expectDone(answer, 'rules', 'add');
    const after = await draftBlocks('rules');
    expect(after).toHaveLength(before.length + 1);
    const added = after.at(-1);
    expect(added?.type).toBe('rich_text');
    expect(String(added?.key)).toMatch(/^b[a-z0-9]{10}$/);
    expect(location.searchParams.get('part')).toBe(added?.key);
    expect(keysOf(before)).not.toContain(added?.key);
    expect(valueAt(added, 'body.en') ?? '').toBe('');
    expect(valueAt(added, 'body.ro')).toBeUndefined();
    expect(valueAt(added, 'body.es')).toBeUndefined();
    expect(after.slice(0, -1)).toEqual(before);
  });

  test('33. place: 303 with ?done=move; the button of a part puts it after the next one', async () => {
    const before = await draftBlocks('rules');
    const { answer } = await submit('rules', 'place', {}, part('bseedrtext1'), having('after'));
    await expectDone(answer, 'rules', 'move');
    const after = await draftBlocks('rules');
    expect(keysOf(after)).toEqual([before[1]?.key, before[0]?.key, ...keysOf(before.slice(2))]);
  });

  test('P1-22, 3.8. place without a side: a part let go on another takes its place', async () => {
    const before = await draftBlocks('rules');
    const last = String(before.at(-1)?.key);
    const first = String(before[0]?.key);
    const version = async (): Promise<string> => String((await draftOf('rules'))?.version);
    const to = async (block: string, beside: string): Promise<Answer> =>
      post(
        ana,
        postsTo('rules'),
        new URLSearchParams({ action: 'place', expected: await version(), block, beside }),
      );
    await expectDone(await to(last, first), 'rules', 'move');
    expect(keysOf(await draftBlocks('rules'))).toEqual([last, ...keysOf(before.slice(0, -1))]);
    await expectDone(await to(last, String(before.at(-2)?.key)), 'rules', 'move');
    expect(await draftBlocks('rules')).toEqual(before);
  });

  test('33. remove: it is asked about by its name; confirmed, 303 with ?done=remove, the block gone and the others as they were', async () => {
    const before = await draftBlocks('rules');
    const added = before.at(-1);
    if (typeof added?.key !== 'string') throw new Error('The added block has no key');
    const { answer: asked } = await submit('rules', 'remove', {}, part(added.key));
    expect(asked.status).toBe(200);
    expect(textOf(asked.body)).toContain(
      t('website.remove.title', { part: t('content.type.rich_text') }),
    );
    expect(await draftBlocks('rules')).toEqual(before);
    const confirm = formFor(asked.body, 'remove', (form) => holds(form, 'confirm'));
    const answer = await post(ana, targetOf(confirm, postsTo('rules')), bodyOf(confirm));
    await expectDone(answer, 'rules', 'remove');
    expect(await draftBlocks('rules')).toEqual(before.slice(0, -1));
  });

  test('P1-22, 3.8. publish: it asks once, and the first post of it changes nothing', async () => {
    const before = await draftOf('rules');
    const answer = await post(
      ana,
      postsTo('rules'),
      new URLSearchParams({ action: 'publish', expected: String(before?.version) }),
    );
    expect(answer.status).toBe(200);
    expect(textOf(answer.body)).toContain(
      t('website.publish.title', { page: t('content.page.rules') }),
    );
    expect(await draftOf('rules')).toEqual(before);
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
    const { answer } = await submit('rules', 'restore');
    const location = await expectDone(answer, 'rules', 'restore');
    expect(leftOf(location.href)).toEqual([]);
    const [first] = await revisionsOf('rules');
    expect(await draftBlocks('rules')).toEqual(first?.blocks);
  });

  test('33. discard, confirmed: 303 with ?done=discard, and no draft is left', async () => {
    const { answer } = await submit('rules', 'discard');
    await expectDone(answer, 'rules', 'discard');
    expect(await draftOf('rules')).toBeNull();
  });

  test('33. a page opened with ?lang keeps it in the redirect after a change, with the language that is written in', async () => {
    const { answer } = await submit(
      'rules',
      'save',
      { 'body.es': 'Ejemplo de normas, guardado.' },
      { lang: 'es', text: 'es', ...part('bseedrtext1') },
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
    const location = new URL(headerOf(answer, 'location'), app.origin);
    expect(location.pathname).toBe(editor('rules'));
    expect(Object.fromEntries(location.searchParams)).toEqual({
      lang: 'es',
      text: 'es',
      part: 'bseedrtext1',
      done: 'save',
    });
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33. Discard and restore over a draft ask first
// ---------------------------------------------------------------------------------------------------------

describe('33. discard, and restore over a draft, change nothing without confirm=yes', () => {
  beforeAll(async () => {
    await opened('get-involved');
    const open = part('bseedgcall1');
    const drawn = await view(ana, editor('get-involved', open));
    const field = firstEnglish(formFor(drawn.body, 'save'));
    const { answer } = await submit(
      'get-involved',
      'save',
      { [field]: 'Example words kept by the question' },
      open,
    );
    expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
  }, LONG_TIMEOUT);

  test('33. discard: the first post draws the question and a form with confirm=yes; nothing changes', async () => {
    const before = await draftOf('get-involved');
    const { answer } = await submit('get-involved', 'discard', { confirm: null });
    expect(answer.status, roleText(answer.body, 'alert')).not.toBe(303);
    expect(answer.status).toBeLessThan(400);
    expect(headerOf(answer, 'location')).toBe('');
    expect(textOf(answer.body)).toContain(t('website.discard.title'));
    const confirm = formFor(answer.body, 'discard', (form) => holds(form, 'confirm'));
    expect(controlOf(confirm, 'confirm').value).toBe('yes');
    expect(controlOf(confirm, 'expected').value).toBe(String(before?.version));
    expect(await draftOf('get-involved')).toEqual(before);
  });

  test('33. discard: a confirm other than yes is 422 with the fault format beside confirm, and changes nothing', async () => {
    const before = await draftOf('get-involved');
    const drawn = await view(ana, editor('get-involved', { show: 'discard' }));
    const form = formFor(drawn.body, 'discard');
    const answer = await post(ana, postsTo('get-involved'), bodyOf(form, { confirm: 'no' }));
    expect(answer.status, roleText(answer.body, 'alert')).toBe(422);
    expect(headerOf(answer, 'location')).toBe('');
    // The page draws no control of confirm: the line of the refusal names the fault as the page's.
    const alert = roleText(answer.body, 'alert');
    expect(alert).toContain(t('content.refused.invalid'));
    expect(alert).toContain(`${t('content.refused.page')} ${t('content.fault.format')}`);
    // And it asks no question: a confirm out of form is not read as a first post.
    expect(textOf(answer.body)).not.toContain(t('website.discard.title'));
    expect(await draftOf('get-involved')).toEqual(before);
  });

  test('33. restore over a draft: the first post draws the question and a form with confirm=yes; nothing changes', async () => {
    const before = await draftOf('get-involved');
    const { answer } = await submit('get-involved', 'restore');
    expect(answer.status, roleText(answer.body, 'alert')).not.toBe(303);
    expect(answer.status).toBeLessThan(400);
    expect(textOf(answer.body)).toContain(t('website.restore.keep'));
    const confirm = formFor(answer.body, 'restore', (form) => holds(form, 'confirm'));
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
    const confirm = formFor(answer.body, 'discard', (form) => holds(form, 'confirm'));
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
    const answer = await post(ana, postsTo('resources'), 'action=open');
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
    const answer = await view(ana, editor('resources', { left }));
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
    const answer = await view(ana, editor('resources', { left: pairs.join(',') }));
    expect(answer.status).toBe(200);
    const page = ownPartOf(answer.body);
    const named = pairs.filter((pair) => page.includes(pair.split(':')[0] ?? ''));
    expect(named.length).toBeGreaterThan(0);
    expect(named.length).toBeLessThanOrEqual(30);
  });

  test('33. restore without a draft: 303 with ?done=restore&left naming the same block', async () => {
    const published = await submit('resources', 'publish');
    await expectDone(published.answer, 'resources', 'publish');
    const { answer } = await submit('resources', 'restore');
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
    const words = roleText(answer.body, 'status');
    expect(words).toContain(t('content.left.notCarried'));
    expect(words).toContain(LEFT_BLOCK);
    expect(answer.body).not.toContain('stored</i>');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 36. Publishing writes one audit entry; saving a draft writes none
// ---------------------------------------------------------------------------------------------------------

describe('36. publishing writes one audit entry page.publish naming the revision; saving a draft none', () => {
  const WORDS = 'Example audited words of the terms';

  test('36. opening a draft by its first save and changing it by add, place and remove write no audit entry', async () => {
    // The entries are read before the page has a draft, so that an entry written by open would show.
    expect(await draftOf('terms'), 'terms has a draft before open').toBeNull();
    const before = await auditRows();
    const saved = await submit('terms', 'save', { 'body.en': WORDS }, part('bseedttext1'));
    await expectDone(saved.answer, 'terms', 'save');
    expect(await draftOf('terms'), 'the save left no draft').not.toBeNull();
    const added = await submit('terms', 'add', { type: 'questions' });
    await expectDone(added.answer, 'terms', 'add');
    const moved = await submit('terms', 'place', {}, part('bseedttext1'), having('after'));
    await expectDone(moved.answer, 'terms', 'move');
    const blocks = await draftBlocks('terms');
    const extra = blocks.find((block) => block.type === 'questions');
    if (typeof extra?.key !== 'string') throw new Error('The added block is not in the draft');
    const removed = await submit('terms', 'remove', { confirm: 'yes' }, part(extra.key));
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
// 48. What is open is kept in the links of the editor, and the language of the reader with it
// ---------------------------------------------------------------------------------------------------------

/** The addresses of the links of `markup`, against the service's origin. */
function linksOf(markup: string): URL[] {
  return [...markup.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)]
    .map((match) => attributesOf(match[1] ?? '').get('href'))
    .filter((href): href is string => href !== undefined && href !== '')
    .map((href) => new URL(href, app.origin));
}

/** The language a page is drawn in, as its `<html lang>` names it. */
function htmlLanguage(markup: string): string | undefined {
  return /<html\b[^>]*\blang="([^"]*)"/i.exec(markup)?.[1];
}

describe('48. the language that is written in is not that of the reader', () => {
  test('48. the editor in Romanian, the page in English and the way to the other languages keep both apart', async () => {
    const editing = await view(ana, editor('home', { lang: 'ro', ...part('bseedfacts1') }));
    expect(editing.status).toBe(200);
    expect(htmlLanguage(editing.body)).toBe('ro');
    const frame = /<iframe\b([^>]*)>/i.exec(editing.body)?.[1] ?? '';
    const shown = new URL(attributesOf(frame).get('src') ?? '', app.origin);
    expect(shown.pathname).toBe(`${postsTo('home')}/canvas`);
    const canvas = await view(ana, `${shown.pathname}${shown.search}`);
    expect(htmlLanguage(canvas.body), 'the page has the language that is written').toBe('en');
    // A press on a part of the page leads back to the editor as it was.
    const presses = linksOf(
      [...canvas.body.matchAll(/<a\b[^>]*\bclass="cv-press"[^>]*>/gi)]
        .map(([link]) => link)
        .join(''),
    );
    expect(presses.length).toBeGreaterThan(1);
    for (const url of presses) {
      expect(url.pathname).toBe(editor('home'));
      expect(url.searchParams.get('lang'), url.href).toBe('ro');
    }
    // So does the way to another language of the same part.
    const spanish = linksOf(ownPartOf(editing.body)).filter(
      (url) => url.pathname === editor('home') && url.searchParams.get('text') === 'es',
    );
    expect(
      spanish.map((url) => [url.searchParams.get('lang'), url.searchParams.get('part')]),
    ).toEqual([['ro', 'bseedfacts1']]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A key that is no page key
// ---------------------------------------------------------------------------------------------------------

describe('30. a key that is no page key is 404 on every route of the editor', () => {
  test('30. the editor, its posts, the page in its frame and the old addresses of a key outside PAGE_KEYS are 404', async () => {
    expect(PAGE_KEYS).not.toContain('apply');
    for (const key of ['nothing', 'apply', 'Home', 'files']) {
      for (const path of [
        editor(key),
        postsTo(key),
        `${postsTo(key)}/canvas`,
        `${postsTo(key)}/opening`,
        `${postsTo(key)}/history`,
        `${postsTo(key)}/preview?revision=1&lang=en`,
      ]) {
        const answer = await view(ana, path);
        expect(answer.status, `GET ${path}`).toBe(404);
      }
      for (const path of [postsTo(key), `${postsTo(key)}/save`, `${postsTo(key)}/opening`]) {
        expect((await post(ana, path, 'action=open')).status, `POST ${path}`).toBe(404);
      }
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
      path: `${postsTo('nothing')}/upload`,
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

/** What the list says of the page `key`: its name and what is said under it. */
function listed(markup: string, key: string): string {
  const row = [...markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].find(
    (match) => attributesOf(match[1] ?? '').get('href') === editor(key),
  );
  if (row === undefined) throw new Error(`The list has no row of ${key}`);
  return textOf((row[2] ?? '').replace(/<span\b[^>]*\bhidden\b[^>]*>[\s\S]*?<\/span>/g, ''));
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
      const { answer } = await submit('mission', 'discard');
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

    const answer = await view(ana, LIST);
    expect(answer.status).toBe(200);
    expect(listed(answer.body, 'privacy')).toBe(
      `${t('content.page.privacy')} ${t('website.draft')} ${t('website.texts.other', { count: '3' })}`,
    );
    expect(listed(answer.body, 'mission')).toBe(
      `${t('content.page.mission')} ${t('website.texts.one', { count: '1' })}`,
    );
  });
});
