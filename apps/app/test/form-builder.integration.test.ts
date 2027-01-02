/**
 * docs/slices/P1-11.md, part 2: acceptance tests 43 to 45 and rulings 32 to 39, over HTTP against the built
 * service on a migrated and seeded database of the file's own: who reaches the builder of a season's
 * questions, each action with what the database holds after it, the refusals that leave it as it was, the
 * audit entry of a publication, the preview with its script under the policy, and a question of 30 options
 * at their limits. The rendering test (form-builder.render.test.ts) draws the same pages with a store in
 * memory and reads every type and every fault.
 *
 * The pages are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * The people are the seed's (packages/db/src/seed/data.ts): Ana, a System Admin, and Sam, the Coordinator of
 * the seeded season. Each signs in through the session helper's stand-in provider, as in
 * season-editor.integration.test.ts. The other seasons are rows the superuser writes, one for each group of
 * tests. A form is read from the page that draws it, its fields by the names of ruling 34. Every value is
 * invented.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer as createHttpServer, request as httpRequest, type Server } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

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
import {
  definitionSchema,
  type Question,
  QUESTION_TYPES,
  type QuestionType,
} from '../../../packages/forms/src/definition.ts';
import {
  HINT_MAX,
  LABEL_MAX,
  MAX_QUESTIONS,
  OPTION_LABEL_MAX,
  OPTIONS_MAX,
} from '../../../packages/forms/src/limits.ts';
import { clientPayload } from '../../../packages/forms/src/messages.ts';
import { createAuth } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';

const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

/** Invented credentials of this file. */
const APP_ID = 'form-builder-app';
const APP_SECRET = 'form-builder-app-secret-0001';
const READER_ID = 'form-builder-reader';
const READER_SECRET = 'form-builder-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-form-builder-test';
const WEB_ORIGIN = 'https://www.example.org';

const ANA_ACCOUNT = 'user-ana';
const SAM_ACCOUNT = 'user-sam';
if (!SEED_PEOPLE.some((person) => person.accountSub === ANA_ACCOUNT)) {
  throw new Error('The seed has no person for the account user-ana');
}
if (!SEED_PEOPLE.some((person) => person.accountSub === SAM_ACCOUNT)) {
  throw new Error('The seed has no person for the account user-sam');
}

const ANA = SEED_PEOPLE.find((person) => person.accountSub === ANA_ACCOUNT)?.id ?? '';
const SAM = SEED_PEOPLE.find((person) => person.accountSub === SAM_ACCOUNT)?.id ?? '';

/** The seed's season with its registration open, which Sam coordinates, and its archived one. */
const SEASON_A = SEED_SEASONS.find((season) => season.state === 'registration_open')?.id ?? '';
const ARCHIVED = SEED_SEASONS.find((season) => season.state === 'archived')?.id ?? '';

/** An id of the right form that names no season. */
const NO_SEASON = '0b6f1c52-8d7e-4a43-9a51-3f2c1e0d9b11';

/** The browser's language, so that every page is drawn in English. */
const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';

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
        reply(200, { access_token: 'form-builder-token', expires_in: 3600 });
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
    IDP_WEBHOOK_SIGNING_KEY: 'form-builder-signing-key-0001',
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
// Reading the markup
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

/** A tag's attributes, a quoted value holding any character but its quote. */
const ATTRIBUTES = `((?:[^>"']|"[^"]*"|'[^']*')*)`;

function textOf(markup: string): string {
  return decoded(
    markup
      .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(new RegExp(`<${ATTRIBUTES}>`, 'g'), ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const [, name, double, single, bare] = match;
    if (name !== undefined) {
      attributes.set(name.toLowerCase(), decoded(double ?? single ?? bare ?? ''));
    }
  }
  return attributes;
}

interface Element {
  tag: string;
  attributes: Map<string, string>;
  /** The element whole, its own tags included. */
  markup: string;
}

const VOID = new Set(['input', 'br', 'hr', 'img', 'meta', 'link']);

/** Every element of `markup` that `where` picks by its tag and attributes, each closed at its own end. */
function elementsOf(
  markup: string,
  where: (tag: string, attributes: Map<string, string>) => boolean,
): Element[] {
  const found: Element[] = [];
  for (const match of markup.matchAll(new RegExp(`<([a-z][a-z0-9]*)\\b${ATTRIBUTES}>`, 'gi'))) {
    const tag = (match[1] ?? '').toLowerCase();
    const attributes = attributesOf(match[2] ?? '');
    if (!where(tag, attributes)) continue;
    let end = match.index + match[0].length;
    if (!VOID.has(tag)) {
      const same = new RegExp(`<(/?)${tag}\\b${ATTRIBUTES}>`, 'gi');
      same.lastIndex = end;
      for (let depth = 1; depth > 0;) {
        const next = same.exec(markup);
        if (next === null) break;
        depth += next[1] === '/' ? -1 : 1;
        end = same.lastIndex;
      }
    }
    found.push({ tag, attributes, markup: markup.slice(match.index, end) });
  }
  return found;
}

/** What the page itself draws, without the frame round it. */
function mainOf(markup: string): string {
  const [main] = elementsOf(markup, (tag) => tag === 'main');
  if (main === undefined) throw new Error('The page has no <main>');
  return main.markup;
}

/** The text of the elements of `role`; empty when there is none. */
function roleText(markup: string, role: string): string {
  return elementsOf(markup, (_, attributes) => attributes.get('role') === role)
    .map((element) => textOf(element.markup))
    .join(' ')
    .trim();
}

interface Control {
  tag: string;
  type: string;
  attributes: Map<string, string>;
  value: string;
  /** The values a select offers. */
  offered: string[];
}

interface Form {
  attributes: Map<string, string>;
  markup: string;
  controls: Control[];
}

function controlsOf(markup: string): Control[] {
  return elementsOf(markup, (tag) => ['input', 'button', 'select', 'textarea'].includes(tag)).map(
    ({ tag, attributes, markup: whole }) => {
      const inner = whole.slice(whole.indexOf('>') + 1);
      const given = elementsOf(tag === 'select' ? inner : '', (name) => name === 'option').map(
        (option) => ({
          value: option.attributes.get('value') ?? textOf(option.markup),
          selected: option.attributes.has('selected'),
        }),
      );
      const value =
        tag === 'textarea'
          ? decoded(inner.replace(/<\/textarea>$/i, '').replace(/^\r?\n/, ''))
          : tag === 'select'
            ? ((given.find((option) => option.selected) ?? given[0])?.value ?? '')
            : (attributes.get('value') ?? '');
      const type = attributes.get('type') ?? (tag === 'button' ? 'submit' : 'text');
      return { tag, type, attributes, value, offered: given.map((option) => option.value) };
    },
  );
}

function formsOf(markup: string): Form[] {
  return elementsOf(markup, (tag) => tag === 'form').map((element) => ({
    attributes: element.attributes,
    markup: element.markup,
    controls: controlsOf(element.markup),
  }));
}

function nameOf(control: Control): string {
  return control.attributes.get('name') ?? '';
}

function controlOf(form: Form, name: string): Control {
  const control = form.controls.find((each) => nameOf(each) === name);
  if (control === undefined) {
    throw new Error(
      `The form has no control named ${name}; it has ${form.controls.map(nameOf).join(', ')}`,
    );
  }
  return control;
}

function valueOf(form: Form, name: string): string | undefined {
  return form.controls.find((control) => nameOf(control) === name)?.value;
}

type Where = (form: Form) => boolean;

/** Picks a form by the value one of its controls holds, such as the key of its question. */
function having(...values: string[]): Where {
  return (form) => values.every((value) => form.controls.some((each) => each.value === value));
}

function formsFor(markup: string, action: string, where?: Where): Form[] {
  return formsOf(markup).filter(
    (form) => valueOf(form, 'action') === action && (where?.(form) ?? true),
  );
}

/** The one form that posts `action` and that `where` picks; fails unless there is exactly one. */
function formFor(markup: string, action: string, where?: Where): Form {
  const found = formsFor(markup, action, where);
  const [form] = found;
  if (form === undefined || found.length > 1) {
    const all = formsOf(markup).map((each) => valueOf(each, 'action') ?? '(none)');
    throw new Error(
      `${String(found.length)} forms post ${action}, not one; the page's forms post ${all.join(', ')}`,
    );
  }
  return form;
}

type Changes = Record<string, string | string[] | null>;

/**
 * What a browser posts from `form`: its controls with their values, the button whose value is `press` (or the
 * form's first, named or not, which is the one Enter presses), then `changes` over them.
 */
function bodyOf(form: Form, changes: Changes = {}, press?: string): URLSearchParams {
  const body = new URLSearchParams();
  const buttons = form.controls.filter((each) => each.type === 'submit');
  const pressed = press === undefined ? buttons[0] : buttons.find((each) => each.value === press);
  if (press !== undefined && pressed === undefined) {
    throw new Error(`The form has no button that posts ${press}`);
  }
  for (const control of form.controls) {
    const name = nameOf(control);
    if (name === '' || control.attributes.has('disabled') || control.type === 'file') continue;
    if (control.tag === 'button' || control.type === 'submit') {
      if (control === pressed) body.append(name, control.value);
      continue;
    }
    if (['checkbox', 'radio'].includes(control.type) && !control.attributes.has('checked')) {
      continue;
    }
    body.append(name, control.value);
  }
  for (const [name, value] of Object.entries(changes)) {
    body.delete(name);
    for (const each of value === null ? [] : [value].flat()) body.append(name, each);
  }
  return body;
}

/** The change that ticks or clears the box `name` of `form`. */
function tick(form: Form, name: string, on = true): Changes {
  const box = controlOf(form, name);
  expect(box.type, `${name} is a checkbox`).toBe('checkbox');
  return { [name]: on ? (box.attributes.get('value') ?? 'on') : null };
}

/** The rows of options a form draws, in their order: each row's controls by the end of their names. */
function optionRows(form: Form): Map<string, Control>[] {
  const found = new Map<number, Map<string, Control>>();
  for (const control of form.controls) {
    const match = /^options\.(\d+)\.(.+)$/.exec(nameOf(control));
    if (match === null) continue;
    const index = Number(match[1]);
    const row = found.get(index) ?? new Map<string, Control>();
    row.set(match[2] ?? '', control);
    found.set(index, row);
  }
  return [...found].sort(([a], [b]) => a - b).map(([, row]) => row);
}

/** The question asked before `discard` or `publish`: the part of the page round its form `confirm=yes`. */
function questionAsked(markup: string, action: string): { text: string; form: Form } {
  const form = formsFor(markup, action).find((each) => valueOf(each, 'confirm') === 'yes');
  if (form === undefined) throw new Error(`No form posts ${action} with confirm=yes`);
  const round = elementsOf(
    mainOf(markup),
    (tag, attributes) =>
      ['section', 'dialog', 'aside', 'article', 'main'].includes(tag) ||
      ['alert', 'alertdialog', 'group', 'region'].includes(attributes.get('role') ?? ''),
  )
    .filter((element) => element.markup.includes(form.markup))
    .sort((a, b) => a.markup.length - b.markup.length);
  return { text: textOf(round[0]?.markup ?? ''), form };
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
  files = await mkdtemp(join(tmpdir(), 'form-builder-'));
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

/** The season's own address of its questions, which takes the posts and holds the versions. */
function editor(season: string): string {
  return `/admin/seasons/${season}/questions`;
}

/**
 * Where a page of a season's questions is read: a version at the season's own address (`/1`, `/1/preview`), and the
 * builder among the season's settings (docs/slices/P1-23.md, section 4), with what `path` asks of it (`?add=…`).
 */
function pageOf(season: string, path = ''): string {
  if (path.startsWith('/')) return `${editor(season)}${path}`;
  return `/season/form?season=${season}${path.replace('?', '&')}`;
}

/** The path a form posts to: its `action` attribute against the page it was drawn on. */
function targetOf(form: Form, page: string): string {
  const url = new URL(form.attributes.get('action') ?? '', `http://page.invalid${page}`);
  return `${url.pathname}${url.search}`;
}

interface Row {
  id: string;
  kind: string;
  version: number;
  status: string;
  schema: { questions: Question[] };
  created_by: string;
  updated_at: string;
  published_by: string | null;
}

/** Every version of a season's forms as the cluster's superuser reads them, lowest first. */
async function rowsOf(season: string): Promise<Row[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<Row>(
      // The application's questions, which the builder edits here; the seed's survey questions of the same
      // season (docs/slices/P3-07.md) are a line of their own.
      `select id, kind, version, status, schema, created_by, updated_at::text, published_by
         from form_definition where season_id = $1 and kind = 'application' order by kind, version`,
      [season],
    );
    return result.rows;
  });
}

/** The one draft of a season; fails without one. */
async function draftOf(season: string): Promise<Row> {
  const draft = (await rowsOf(season)).find((row) => row.status === 'draft');
  if (draft === undefined) throw new Error('The season has no draft');
  return draft;
}

let seasons = 0;

/** A season of its own for a group of tests, which Sam does not coordinate; its id. */
async function newSeason(state = 'draft'): Promise<string> {
  seasons += 1;
  const slug = `form-builder-${String(seasons)}`;
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      `insert into season (slug, name, time_zone, state) values ($1, $2::jsonb, 'Europe/Madrid', $3)
       returning id`,
      [slug, JSON.stringify({ en: `Example Season ${String(seasons)}` }), state],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('No season was written');
    return row.id;
  });
}

/** Writes a version of a season's application form as the superuser, its questions checked first. */
async function putVersion(
  season: string,
  number: number,
  status: 'draft' | 'published',
  questions: readonly unknown[],
): Promise<void> {
  const schema = JSON.stringify(definitionSchema.parse({ questions }));
  await withClient(database.urls.admin, (client) =>
    client.query(
      `insert into form_definition
         (season_id, kind, version, status, schema, created_by, published_at, published_by)
       values ($1, 'application', $2, $3, $4::jsonb, $5,
         case when $3 = 'published' then now() end, case when $3 = 'published' then $5::uuid end)`,
      [season, number, status, schema, ANA],
    ),
  );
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

/** Reads `page` as the person of `cookie` and posts the form of `action` (the one `where` picks). */
async function submit(
  cookie: string,
  page: string,
  action: string,
  changes: Changes | ((form: Form) => Changes) = {},
  where?: Where,
  press?: string,
): Promise<Answer> {
  const drawn = await view(cookie, page);
  expect(drawn.status, `the read of ${page} before ${action}`).toBe(200);
  const form = formFor(drawn.body, action, where);
  const body = bodyOf(form, typeof changes === 'function' ? changes(form) : changes, press);
  return post(cookie, targetOf(form, page), body);
}

/** An action that was done: 303 to the builder, whose page then says so in a status region. */
async function expectDone(answer: Answer, season: string, action: string): Promise<void> {
  expect(answer.status, roleText(answer.body, 'alert')).toBe(303);
  expect(headerOf(answer, 'cache-control')).toContain('no-store');
  const url = new URL(headerOf(answer, 'location'), app.origin);
  expect(url.origin).toBe(app.origin);
  expect(url.pathname).toBe('/season/form');
  // The season in hand, which is the seed's, is said in no address (src/panel/season.ts).
  expect(url.searchParams.get('season') ?? SEASON_A).toBe(season);
  expect(url.searchParams.get('done')).toBe(action);
  const drawn = await view(ana, `${url.pathname}${url.search}`);
  expect(drawn.status).toBe(200);
  expect(roleText(drawn.body, 'status'), `the line of ${action}`).not.toBe('');
  // The fragment is an element of the page, when the redirect names one.
  const fragment = decodeURIComponent(url.hash.slice(1));
  if (fragment !== '') {
    expect(
      elementsOf(drawn.body, (_, attributes) => attributes.get('id') === fragment),
      `the element ${fragment}`,
    ).toHaveLength(1);
  }
}

/** A post that was refused with `status`: no redirect, an alert, and the season's rows as they were. */
async function expectRefused(
  answer: Answer,
  status: number,
  season: string,
  before: Row[],
): Promise<void> {
  expect(answer.status, roleText(answer.body, 'alert')).toBe(status);
  expect(headerOf(answer, 'location')).toBe('');
  expect(roleText(answer.body, 'alert'), 'an alert says why').not.toBe('');
  expect(await rowsOf(season)).toEqual(before);
}

/** The fields by which a post names the draft it was drawn from, with the instant in milliseconds. */
async function naming(season: string): Promise<Record<string, string>> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ draft: string; expected: string }>(
      `select id as draft, floor(extract(epoch from updated_at) * 1000)::text as expected
         from form_definition where season_id = $1 and status = 'draft'`,
      [season],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('The season has no draft');
    return { ...row };
  });
}

const WORDS = 'qexamplew01';
const CHOICE = 'qexamplec01';
const COUNT = 'qexamplen01';

/** Three questions as a draft holds them. */
function questions(): Question[] {
  return definitionSchema.parse({
    questions: [
      {
        key: WORDS,
        type: 'short_text',
        label: { en: 'Example words asked', ro: 'Cuvinte cerute', es: 'Palabras pedidas' },
      },
      {
        key: CHOICE,
        type: 'single_choice',
        label: { en: 'Example choice asked' },
        options: [
          { key: 'oexample001', label: { en: 'Example option alpha' } },
          { key: 'oexample002', label: { en: 'Example option beta', ro: 'Opțiunea beta' } },
        ],
      },
      { key: COUNT, type: 'number', label: { en: 'Example count asked' }, min: 1, max: 9 },
    ],
  }).questions;
}

// ---------------------------------------------------------------------------------------------------------
// 43. Who reaches the builder
// ---------------------------------------------------------------------------------------------------------

describe('43. who reaches the builder of a season', () => {
  let other: string;

  beforeAll(async () => {
    other = await newSeason();
    await putVersion(other, 1, 'published', questions());
    await putVersion(other, 2, 'draft', questions());
  });

  const pages = (season: string): string[] => [
    pageOf(season),
    pageOf(season, '/1'),
    pageOf(season, '/1/preview'),
  ];

  test("43. the season's Coordinator and a System Admin read its three pages, stored by no one and indexed by none", async () => {
    for (const cookie of [sam, ana]) {
      for (const path of pages(SEASON_A)) {
        const answer = await view(cookie, path);
        expect(answer.status, path).toBe(200);
        expect(headerOf(answer, 'cache-control'), path).toContain('no-store');
        expect(headerOf(answer, 'x-robots-tag'), path).toContain('noindex');
      }
    }
  });

  test('43. the Coordinator of another season reads none of them and posts nothing; a System Admin does', async () => {
    const before = await rowsOf(other);
    for (const path of ['', '/1', '/1/preview'].map((each) => `${editor(other)}${each}`)) {
      const answer = await view(sam, path);
      expect([403, 404], path).toContain(answer.status);
      expect(answer.body, path).not.toContain('Example words asked');
    }
    for (const path of pages(other)) expect((await view(ana, path)).status, path).toBe(200);
    // The settings open on a season of the person: one that is not theirs is as one that is not there.
    const own = await view(sam, pageOf(other));
    expect(own.status).toBe(200);
    expect(mainOf(own.body)).not.toContain('Example words asked');
    expect(mainOf(own.body)).not.toContain(editor(other));
    const named = await naming(other);
    for (const fields of [
      { action: 'open-draft' },
      { action: 'remove', key: WORDS, ...named },
      { action: 'discard', confirm: 'yes', ...named },
      { action: 'publish', confirm: 'yes', ...named },
    ]) {
      const answer = await post(sam, editor(other), new URLSearchParams(fields));
      expect([403, 404], fields.action).toContain(answer.status);
    }
    expect(await rowsOf(other)).toEqual(before);
  });

  test('43. that Coordinator cannot reach the draft of the other season through their own', async () => {
    const before = [await rowsOf(other), await rowsOf(SEASON_A)];
    const named = await naming(other);
    for (const fields of [
      { action: 'remove', key: WORDS, ...named },
      { action: 'discard', confirm: 'yes', ...named },
      { action: 'publish', confirm: 'yes', ...named },
    ]) {
      const answer = await post(sam, editor(SEASON_A), new URLSearchParams(fields));
      expect([404, 409], `${fields.action}: ${String(answer.status)}`).toContain(answer.status);
      expect(answer.body).not.toContain('Example words asked');
    }
    expect([await rowsOf(other), await rowsOf(SEASON_A)]).toEqual(before);
  });

  test('43. without a session no page is drawn; without the origin of the service no post is read', async () => {
    const before = await rowsOf(other);
    for (const path of pages(other)) {
      const answer = await send(app, { path });
      expect(answer.status, path).not.toBe(200);
      expect(answer.body, path).not.toContain('Example words asked');
    }
    const fields = new URLSearchParams({ action: 'remove', key: WORDS, ...(await naming(other)) });
    for (const origin of [null, 'https://elsewhere.example.org']) {
      const answer = await post(ana, editor(other), fields, { origin });
      expect(answer.status).toBe(403);
      expect(JSON.parse(answer.body)).toEqual({ error: 'origin' });
    }
    expect(await rowsOf(other)).toEqual(before);
    // The same post from the service's own origin is taken.
    await expectDone(await post(ana, editor(other), fields), other, 'remove');
  });

  test('32. a version and its preview take no post', async () => {
    for (const path of pages(other).slice(1)) {
      const answer = await post(ana, path, new URLSearchParams({ action: 'open-draft' }));
      expect(answer.status, path).toBe(405);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 44. What is not there
// ---------------------------------------------------------------------------------------------------------

describe('44. a season or a version that is not there is 404', () => {
  test('44. a season that does not exist, read and posted to, makes no row', async () => {
    const count = (): Promise<string | undefined> =>
      withClient(database.urls.admin, async (client) => {
        const result = await client.query<{ count: string }>(
          'select count(*)::text as count from form_definition',
        );
        return result.rows[0]?.count;
      });
    const before = await count();
    for (const season of [NO_SEASON, 'not-a-season']) {
      for (const path of ['', '/1', '/1/preview']) {
        expect((await view(ana, `${editor(season)}${path}`)).status, season + path).toBe(404);
      }
      const answer = await post(ana, editor(season), new URLSearchParams({ action: 'open-draft' }));
      expect(answer.status, season).toBe(404);
    }
    expect(await count()).toBe(before);
  });

  test('32. a number no version has, one past what the column holds, and an address out of form', async () => {
    const season = await newSeason();
    await putVersion(season, 1, 'published', questions());
    expect((await view(ana, `${editor(season)}/1`)).status).toBe(200);
    for (const number of ['0', '2', '9999999999', '12345678901', 'one', '1.5', '-1']) {
      for (const page of ['', '/preview']) {
        const answer = await view(ana, `${editor(season)}/${number}${page}`);
        expect(answer.status, `${number}${page}`).toBe(404);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 34, 39, 45. The life of a draft, and the audit trail beside it
// ---------------------------------------------------------------------------------------------------------

describe('34, 45. a season without questions, from its first draft to its second version', () => {
  let season: string;
  let audit: AuditRow[];

  beforeAll(async () => {
    season = await newSeason();
    audit = await auditRows();
  });

  test('34. open-draft makes version 1 with no questions, by the person', async () => {
    await expectDone(await submit(ana, pageOf(season), 'open-draft'), season, 'open-draft');
    const rows = await rowsOf(season);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'application',
      version: 1,
      status: 'draft',
      schema: { questions: [] },
      created_by: ANA,
    });
  });

  test('34. add: one question of every type, in the order they were added', async () => {
    for (const type of QUESTION_TYPES) {
      const changes: Changes = { 'label.en': `Example question of ${type}` };
      if (type === 'single_choice' || type === 'multiple_choice') {
        changes['options.0.label.en'] = `Example alpha of ${type}`;
        changes['options.1.label.en'] = `Example beta of ${type}`;
        changes['options.1.label.ro'] = `Exemplu beta ${type}`;
        changes['options.2.label.en'] = `Example gamma of ${type}`;
      }
      const page = pageOf(season, `?add=${type}`);
      await expectDone(await submit(ana, page, 'add', changes, having(type)), season, 'add');
    }
    const { schema } = await draftOf(season);
    expect(schema.questions.map((each) => each.type)).toEqual([...QUESTION_TYPES]);
    expect(schema.questions.map((each) => each.label)).toEqual(
      QUESTION_TYPES.map((type) => ({ en: `Example question of ${type}` })),
    );
    for (const question of schema.questions) expect(question.key).toMatch(/^q[a-z0-9]{10}$/);
    expect(new Set(schema.questions.map((each) => each.key)).size).toBe(QUESTION_TYPES.length);
    expect(definitionSchema.parse(schema)).toEqual(schema);
  });

  /** The question of a type in the draft as it is stored. */
  async function ofType<T extends QuestionType>(type: T): Promise<Extract<Question, { type: T }>> {
    const question = (await draftOf(season)).schema.questions.find(
      (each): each is Extract<Question, { type: T }> => each.type === type,
    );
    if (question === undefined) throw new Error(`The draft has no ${type}`);
    return question;
  }

  test('34. update: the settings of a number set, and an absent one taken out of what is stored', async () => {
    const before = await ofType('number');
    const set = await submit(
      ana,
      pageOf(season),
      'update',
      (form) => ({
        'label.ro': 'Un număr de exemplu',
        'hint.en': 'An example hint.',
        ...tick(form, 'required'),
        ...tick(form, 'class'),
        min: '0',
        max: '12',
      }),
      having(before.key),
    );
    await expectDone(set, season, 'update');
    expect(await ofType('number')).toEqual({
      ...before,
      label: { en: before.label.en, ro: 'Un număr de exemplu' },
      hint: { en: 'An example hint.' },
      required: true,
      class: 'C3',
      min: 0,
      max: 12,
    });
    const cleared = await submit(
      ana,
      pageOf(season),
      'update',
      (form) => ({
        'label.ro': '',
        'hint.en': '',
        ...tick(form, 'required', false),
        ...tick(form, 'class', false),
        min: '',
        max: '',
      }),
      having(before.key),
    );
    await expectDone(cleared, season, 'update');
    expect(await ofType('number')).toEqual(before);
  });

  test('34. update: an option removed as one is added, and two put the other way round, the rest keeping their keys', async () => {
    const before = await ofType('multiple_choice');
    const [alpha, beta, gamma] = before.options;
    if (alpha === undefined || beta === undefined || gamma === undefined) {
      throw new Error('The question was added with other options');
    }
    const answer = await submit(
      ana,
      pageOf(season),
      'update',
      { 'options.3.label.en': 'Example delta', minSelected: '1', maxSelected: '3' },
      having(before.key),
      'options.1.remove',
    );
    await expectDone(answer, season, 'update');
    const moved = await submit(
      ana,
      pageOf(season),
      'update',
      {},
      having(before.key),
      'options.1.up',
    );
    await expectDone(moved, season, 'update');
    expect(await ofType('multiple_choice')).toEqual({
      ...before,
      minSelected: 1,
      maxSelected: 3,
      options: [
        gamma,
        alpha,
        {
          key: expect.stringMatching(/^o[a-z0-9]{10}$/) as unknown,
          label: { en: 'Example delta' },
        },
      ],
    });
  });

  test('34. move and remove act at the first post', async () => {
    const keys = async (): Promise<string[]> =>
      (await draftOf(season)).schema.questions.map((each) => each.key);
    const [first = '', second = '', ...others] = await keys();
    const moved = await submit(ana, pageOf(season), 'move', {}, having(first, 'down'));
    await expectDone(moved, season, 'move');
    expect(await keys()).toEqual([second, first, ...others]);
    const removed = await submit(ana, pageOf(season), 'remove', {}, having(second));
    await expectDone(removed, season, 'remove');
    expect(await keys()).toEqual([first, ...others]);
  });

  test('45. none of them wrote an audit entry', async () => {
    expect(await auditRows()).toEqual(audit);
  });

  test('34, 45. publish asks first; confirmed, the version is published by the person, with one entry that holds no text', async () => {
    const draft = await draftOf(season);
    const asked = await submit(ana, pageOf(season), 'publish');
    expect(asked.status).toBe(200);
    expect(await rowsOf(season)).toEqual([draft]);
    expect(await auditRows()).toEqual(audit);
    const { text, form } = questionAsked(asked.body, 'publish');
    // Every question was written in English alone, and each is named by its place or by its words.
    expect(text).toContain('Romanian');
    expect(text).toContain('Spanish');
    draft.schema.questions.forEach((question, index) => {
      expect(
        text.includes(question.label.en) ||
          new RegExp(`question ${String(index + 1)}\\b`, 'i').test(text),
        `${question.type} is named`,
      ).toBe(true);
    });

    const answer = await post(ana, targetOf(form, pageOf(season)), bodyOf(form));
    await expectDone(answer, season, 'publish');
    const [row, ...more] = await rowsOf(season);
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      id: draft.id,
      version: 1,
      status: 'published',
      schema: draft.schema,
      published_by: ANA,
    });

    const added = (await auditRows()).slice(audit.length);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      actor_person: ANA,
      action: 'form_definition.publish',
      entity: 'form_definition',
      entity_id: draft.id,
    });
    const written = JSON.stringify(added);
    expect(written).not.toContain('Example');
    for (const question of draft.schema.questions) expect(written).not.toContain(question.key);
  });

  test('34. a new draft is version 2 with the same questions and keys; discard asks first, and leaves version 1', async () => {
    const [published] = await rowsOf(season);
    const entries = await auditRows();
    await expectDone(await submit(ana, pageOf(season), 'open-draft'), season, 'open-draft');
    const draft = await draftOf(season);
    expect(draft.version).toBe(2);
    expect(draft.schema).toEqual(published?.schema);

    const asked = await submit(ana, pageOf(season), 'discard');
    expect(asked.status).toBe(200);
    expect(await rowsOf(season)).toEqual([published, draft]);
    const { form } = questionAsked(asked.body, 'discard');
    const answer = await post(ana, targetOf(form, pageOf(season)), bodyOf(form));
    await expectDone(answer, season, 'discard');
    expect(await rowsOf(season)).toEqual([published]);
    expect(await auditRows()).toEqual(entries);
  });

  test("34. the season's own Coordinator does it too, and is the person of the version and of its entry", async () => {
    const entries = await auditRows();
    const before = await rowsOf(SEASON_A);
    await expectDone(await submit(sam, pageOf(SEASON_A), 'open-draft'), SEASON_A, 'open-draft');
    const draft = await draftOf(SEASON_A);
    expect(draft.created_by).toBe(SAM);
    expect(draft.schema).toEqual(before.at(-1)?.schema);
    const asked = await submit(sam, pageOf(SEASON_A), 'publish');
    const { form } = questionAsked(asked.body, 'publish');
    const answer = await post(sam, targetOf(form, pageOf(SEASON_A)), bodyOf(form));
    await expectDone(answer, SEASON_A, 'publish');
    expect((await rowsOf(SEASON_A)).at(-1)).toMatchObject({
      id: draft.id,
      version: draft.version,
      status: 'published',
      published_by: SAM,
    });
    expect((await rowsOf(SEASON_A)).slice(0, -1)).toEqual(before);
    expect(
      (await auditRows())
        .slice(entries.length)
        .map((entry) => [entry.actor_person, entry.action, entry.entity_id]),
    ).toEqual([[SAM, 'form_definition.publish', draft.id]]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 33, 35, 44. The refusals
// ---------------------------------------------------------------------------------------------------------

describe('35, 44. a post that is refused changes nothing', () => {
  let season: string;

  beforeAll(async () => {
    season = await newSeason();
    await putVersion(season, 1, 'draft', questions());
  });

  test.each([
    ['a label blank in English', WORDS, 'label.en', { 'label.en': ' ' }],
    ['a label over 200', WORDS, 'label.en', { 'label.en': 'x'.repeat(LABEL_MAX + 1) }],
    ['a label with markup', WORDS, 'label.en', { 'label.en': 'Example <i>words</i>' }],
    ['the fewest over the most', COUNT, 'min', { min: '10', max: '2' }],
    [
      'an option over 100',
      CHOICE,
      'options.0.label.en',
      { 'options.0.label.en': 'x'.repeat(OPTION_LABEL_MAX + 1) },
    ],
  ])(
    '44. update: %s is 422, its field marked and the value kept',
    async (_, key, name, changes) => {
      const before = await rowsOf(season);
      const answer = await submit(ana, pageOf(season), 'update', changes, having(key));
      await expectRefused(answer, 422, season, before);
      const form = formFor(answer.body, 'update', having(key));
      for (const [field, value] of Object.entries(changes))
        expect(valueOf(form, field)).toBe(value);
      expect(controlOf(form, name).attributes.get('aria-invalid')).toBe('true');
    },
  );

  test('44. update: one option left is 422; add: one option is 422', async () => {
    // The question keeps two of its options, then loses one of the two.
    const drawnRows = optionRows(
      formFor((await view(ana, pageOf(season))).body, 'update', having(CHOICE)),
    ).filter((row) => (row.get('key')?.value ?? '') !== '');
    for (let count = drawnRows.length; count > 2; count -= 1) {
      const one = await submit(
        ana,
        pageOf(season),
        'update',
        {},
        having(CHOICE),
        'options.0.remove',
      );
      await expectDone(one, season, 'update');
    }
    const before = await rowsOf(season);
    const left = await submit(
      ana,
      pageOf(season),
      'update',
      {},
      having(CHOICE),
      'options.0.remove',
    );
    await expectRefused(left, 422, season, before);
    const page = pageOf(season, '?add=single_choice');
    const added = await submit(
      ana,
      page,
      'add',
      { 'label.en': 'A choice of one', 'options.0.label.en': 'The only choice' },
      having('single_choice'),
    );
    await expectRefused(added, 422, season, before);
    expect(valueOf(formFor(added.body, 'add', having('single_choice')), 'label.en')).toBe(
      'A choice of one',
    );
  });

  test('44. a question after the fortieth is 422', async () => {
    const full = await newSeason();
    await putVersion(
      full,
      1,
      'draft',
      Array.from({ length: MAX_QUESTIONS }, (_, index) => ({
        key: `qmany${String(index).padStart(6, '0')}`,
        type: 'yes_no',
        label: { en: `Example question ${String(index)}` },
      })),
    );
    const before = await rowsOf(full);
    const answer = await post(
      ana,
      editor(full),
      new URLSearchParams({
        action: 'add',
        type: 'yes_no',
        'label.en': 'Example question too many',
        ...(await naming(full)),
      }),
    );
    await expectRefused(answer, 422, full, before);
  });

  test('33. expected of an older save is 409 with the newer draft, for every action on a draft', async () => {
    const drawn = await view(ana, pageOf(season));
    const older = {
      update: bodyOf(formFor(drawn.body, 'update', having(WORDS)), {
        'label.en': 'Words of the older window',
      }),
      move: bodyOf(formFor(drawn.body, 'move', having(WORDS, 'down'))),
      remove: bodyOf(formFor(drawn.body, 'remove', having(WORDS))),
      discard: bodyOf(formFor(drawn.body, 'discard'), { confirm: 'yes' }),
      publish: bodyOf(formFor(drawn.body, 'publish'), { confirm: 'yes' }),
    };
    const later = await submit(
      ana,
      pageOf(season),
      'update',
      { 'label.en': 'Words of the later save' },
      having(WORDS),
    );
    await expectDone(later, season, 'update');
    const before = await rowsOf(season);
    const audit = await auditRows();
    for (const [action, body] of Object.entries(older)) {
      const answer = await post(ana, editor(season), body);
      await expectRefused(answer, 409, season, before);
      expect(answer.body, action).not.toContain('Words of the older window');
      const form = formFor(answer.body, 'update', having(WORDS));
      expect(valueOf(form, 'label.en'), action).toBe('Words of the later save');
      expect(valueOf(form, 'expected'), action).toBe((await naming(season))['expected']);
    }
    expect(await auditRows()).toEqual(audit);
  });

  /**
   * The answers of `posts`, each sent while the row of the season's draft is held and once the ones before it
   * wait for a lock, so that all of them have read the same save and the row goes to them in that order.
   */
  function whileHeld(held: string, posts: readonly (() => Promise<Answer>)[]): Promise<Answer[]> {
    const waiting = (): Promise<number> =>
      withClient(database.urls.admin, async (client) => {
        const result = await client.query<{ count: number }>(
          `select count(*)::int as count from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        );
        return result.rows[0]?.count ?? 0;
      });
    return withClient(database.urls.admin, async (holder) => {
      await holder.query('begin');
      await holder.query('select 1 from form_definition where season_id = $1 for update', [held]);
      const sent: Promise<Answer>[] = [];
      let seen = 0;
      for (const post of posts) {
        sent.push(post());
        const deadline = Date.now() + 10_000;
        do seen = await waiting();
        while (seen < sent.length && Date.now() < deadline);
      }
      await holder.query('commit');
      expect(seen, 'the posts that waited for the draft').toBe(posts.length);
      return Promise.all(sent);
    });
  }

  test('33. two posts of one form at once: one is saved, the other is 409', async () => {
    const drawn = await view(ana, pageOf(season));
    const form = formFor(drawn.body, 'update', having(COUNT));
    const texts = ['Example count of one window', 'Example count of another'];
    const answers = await whileHeld(
      season,
      texts.map((text) => () => post(ana, editor(season), bodyOf(form, { 'label.en': text }))),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([303, 409]);
    const saved = texts[answers.findIndex((answer) => answer.status === 303)];
    const stored = (await draftOf(season)).schema.questions.find((each) => each.key === COUNT);
    expect(stored?.label.en).toBe(saved);
  });

  test.each(['discard', 'publish'])(
    '33. a save that takes the draft first is not lost to a %s confirmed in the same moment, which is 409',
    async (action) => {
      const own = await newSeason();
      await putVersion(own, 1, 'draft', questions());
      const audit = await auditRows();
      const drawn = await view(ana, pageOf(own));
      const save = bodyOf(formFor(drawn.body, 'update', having(WORDS)), {
        'label.en': 'Words of the save',
      });
      const last = bodyOf(formFor(drawn.body, action), { confirm: 'yes' });
      const answers = await whileHeld(
        own,
        [save, last].map((body) => () => post(ana, editor(own), body)),
      );
      expect(answers.map((answer) => answer.status)).toEqual([303, 409]);
      const [row, ...others] = await rowsOf(own);
      expect(others).toEqual([]);
      expect(row?.status).toBe('draft');
      expect(row?.schema.questions[0]?.label.en).toBe('Words of the save');
      expect(await auditRows()).toEqual(audit);
    },
  );

  test('35. a body of another type is 415, and one without its length 413', async () => {
    const before = await rowsOf(season);
    const fields = new URLSearchParams({ action: 'remove', key: WORDS, ...(await naming(season)) });
    const json = await post(ana, editor(season), JSON.stringify(Object.fromEntries(fields)), {
      type: 'application/json',
    });
    expect(json.status).toBe(415);
    expect((await post(ana, editor(season), fields, { chunked: true })).status).toBe(413);
    expect(await rowsOf(season)).toEqual(before);
  });

  test('35. a post on a version that is published is 409, and it stays as it is', async () => {
    const published = await newSeason();
    await putVersion(published, 1, 'draft', questions());
    const named = await naming(published);
    const asked = await submit(ana, pageOf(published), 'publish');
    const { form } = questionAsked(asked.body, 'publish');
    await expectDone(await post(ana, editor(published), bodyOf(form)), published, 'publish');
    const before = await rowsOf(published);
    const audit = await auditRows();
    for (const fields of [
      { action: 'add', type: 'yes_no', 'label.en': 'An example' },
      { action: 'update', key: WORDS, 'label.en': 'An example' },
      { action: 'move', key: WORDS, direction: 'down' },
      { action: 'remove', key: WORDS },
      { action: 'discard', confirm: 'yes' },
      { action: 'publish', confirm: 'yes' },
    ]) {
      const answer = await post(
        ana,
        editor(published),
        new URLSearchParams({ ...fields, ...named }),
      );
      await expectRefused(answer, 409, published, before);
      expect(formsFor(answer.body, 'open-draft'), fields.action).toHaveLength(1);
    }
    expect(await auditRows()).toEqual(audit);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 36. An archived season
// ---------------------------------------------------------------------------------------------------------

describe('36. the questions of an archived season are read only', () => {
  test('36. its versions are drawn with no form, and every post is 409 and changes nothing', async () => {
    await putVersion(ARCHIVED, 1, 'published', questions());
    await putVersion(ARCHIVED, 2, 'draft', questions());
    const before = await rowsOf(ARCHIVED);
    for (const path of ['', '/1', '/2']) {
      const answer = await view(ana, pageOf(ARCHIVED, path));
      expect(answer.status, path).toBe(200);
      expect(formsOf(mainOf(answer.body)), path).toEqual([]);
    }
    expect((await view(ana, `${editor(ARCHIVED)}/1/preview`)).status).toBe(200);
    const named = await naming(ARCHIVED);
    for (const fields of [
      { action: 'open-draft' },
      { action: 'remove', key: WORDS, ...named },
      { action: 'discard', confirm: 'yes', ...named },
      { action: 'publish', confirm: 'yes', ...named },
    ]) {
      const answer = await post(ana, editor(ARCHIVED), new URLSearchParams(fields));
      await expectRefused(answer, 409, ARCHIVED, before);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 37. The preview, and the script of the pages
// ---------------------------------------------------------------------------------------------------------

describe('37. the preview is the one page with a script of its own', () => {
  let season: string;

  beforeAll(async () => {
    season = await newSeason();
    await putVersion(season, 1, 'published', questions());
    await putVersion(season, 2, 'draft', questions().slice(0, 1));
  });

  const scriptsOf = (markup: string): ReturnType<typeof elementsOf> =>
    elementsOf(markup, (tag) => tag === 'script');

  // The frame around every page of the panel carries the script of its search, outside of `main`
  // (docs/slices/P1-22.md, 3.2; search.render.test.ts).
  test('37. the editor and the versions carry no script of their own', async () => {
    for (const path of ['', '?add=single_choice', '/1', '/2']) {
      const answer = await view(ana, pageOf(season, path));
      expect(answer.status, path).toBe(200);
      expect(scriptsOf(mainOf(answer.body)), path).toEqual([]);
    }
  });

  /** A script as the page names it: `code` is what was served, `run` the same without its imports. */
  interface Code {
    source: string | undefined;
    code: string;
    run: string;
  }

  /** An import for its effect alone at the start of a file the build wrote: the part two pages share. */
  const IMPORT = /^import"(\.\/[^"]+)";/;

  /** A script file and, before it, each file it imports, once each. */
  async function fileCodes(path: string, seen: Set<string>): Promise<Code[]> {
    if (seen.has(path)) return [];
    seen.add(path);
    const file = await view(ana, path);
    expect(file.status, path).toBe(200);
    const codes: Code[] = [];
    let run = file.body;
    for (let found = IMPORT.exec(run); found !== null; found = IMPORT.exec(run)) {
      const imported = new URL(found[1] ?? '', new URL(path, app.origin));
      expect(imported.origin).toBe(app.origin);
      codes.push(...(await fileCodes(imported.pathname, seen)));
      run = run.slice(found[0].length);
    }
    codes.push({ source: path, code: file.body, run });
    return codes;
  }

  /**
   * The code of each script of a page, inline or of a file, in the order the page names them. The build
   * moves what two pages share into a file of its own that each imports, so a file comes with its imports.
   */
  async function codesOf(markup: string): Promise<Code[]> {
    const codes: Code[] = [];
    const seen = new Set<string>();
    for (const script of scriptsOf(markup)) {
      const source = script.attributes.get('src');
      if (source === undefined) {
        const code = script.markup.replace(/^<script\b[^>]*>/i, '').replace(/<\/script>$/i, '');
        codes.push({ source, code, run: code });
      } else {
        const url = new URL(source, app.origin);
        expect(url.origin).toBe(app.origin);
        codes.push(...(await fileCodes(url.pathname, seen)));
      }
    }
    return codes;
  }

  test('37. each script of the preview is one the policy names, and holds the check of the answers', async () => {
    const answer = await view(ana, `${editor(season)}/1/preview`);
    expect(answer.status).toBe(200);
    const scripts = await codesOf(answer.body);
    expect(scripts.length).toBeGreaterThan(0);
    const directive =
      headerOf(answer, 'content-security-policy')
        .split(';')
        .map((each) => each.trim().split(/\s+/))
        .find(([name]) => name === 'script-src') ?? [];
    expect(directive).not.toContain("'unsafe-inline'");
    let code = '';
    for (const { source, code: text } of scripts) {
      const hash = `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
      if (source === undefined) {
        expect(directive, 'the hash of an inline script').toContain(hash);
      } else {
        expect(
          directive.includes("'self'") || directive.includes(hash),
          `${source} is allowed by ${directive.join(' ')}`,
        ).toBe(true);
      }
      code += text;
    }
    // The script of packages/forms reads its payload from this attribute; a build that dropped it has none.
    expect(code).toContain('data-form-payload');
  });

  test('44, 48. its script writes that the answers fit after a check, and takes it away when one changes', async () => {
    const { body } = await view(ana, `${editor(season)}/1/preview`);
    const [form] = elementsOf(
      body,
      (tag, attributes) => tag === 'form' && attributes.has('data-preview'),
    );
    const [line] = elementsOf(form?.markup ?? '', (_, attributes) => attributes.has('data-result'));
    const words = line?.attributes.get('data-words') ?? '';
    expect(words).not.toBe('');
    expect(line?.attributes.get('role')).toBe('status');
    // A stand-in of the page: its form and its line, found by the attributes the page gives them. The check
    // of the fields finds none here; packages/forms tests it.
    const drawn = { textContent: '', dataset: { words } };
    const target = Object.assign(new EventTarget(), {
      querySelector: (selector: string) => (selector === '[data-result]' ? drawn : null),
    });
    const document = {
      querySelector: (selector: string) => (selector === 'form[data-preview]' ? target : null),
      querySelectorAll: () => [],
    };
    // The page's own script is the one that asks for its form; the frame has scripts of its own beside it.
    const own = (await codesOf(body)).filter(({ code }) => code.includes('form[data-preview]'));
    expect(own).toHaveLength(1);
    for (const { run } of own) runInNewContext(run, { document, URL });
    expect(target.dispatchEvent(new Event('submit', { cancelable: true }))).toBe(false);
    expect(drawn.textContent).toBe(words);
    target.dispatchEvent(new Event('input'));
    expect(drawn.textContent).toBe('');
  });

  test.each(['en', 'ro', 'es'] as const)(
    '37. in %s it holds the payload of the stored questions, and sends nothing',
    async (locale) => {
      const answer = await view(ana, `${editor(season)}/1/preview?lang=${locale}`);
      expect(answer.status).toBe(200);
      const [wrapper] = elementsOf(answer.body, (_, attributes) =>
        attributes.has('data-form-payload'),
      );
      expect(JSON.parse(wrapper?.attributes.get('data-form-payload') ?? 'null')).toEqual(
        JSON.parse(JSON.stringify(clientPayload({ questions: questions() }, locale, 'submit'))),
      );
      for (const form of formsOf(mainOf(answer.body))) {
        expect(form.attributes.get('method')?.toLowerCase()).not.toBe('post');
      }
    },
  );

  test('37, 45. the preview carries the sheet of the questions; the editor and the read-only version do not', async () => {
    // Utilities of Tailwind that packages/forms draws its fields with (ruling 38). The frame's own sheet sets
    // a colour on `.rw-field`, so that class alone would tell no page from another.
    const utilities = ['.gap-8', '.text-danger'];
    const styles = async (path: string): Promise<string> => {
      const answer = await view(ana, pageOf(season, path));
      expect(answer.status, path).toBe(200);
      const sheets = elementsOf(answer.body, (tag, attributes) =>
        tag === 'link' ? attributes.get('rel') === 'stylesheet' : tag === 'style',
      );
      let css = '';
      for (const sheet of sheets) {
        const href = sheet.attributes.get('href');
        css += href === undefined ? sheet.markup : (await view(ana, href)).body;
      }
      expect(css, path).toContain('.se-page');
      return css;
    };
    const preview = await styles('/1/preview');
    for (const name of ['.rw-field', ...utilities]) expect(preview).toContain(name);
    for (const path of ['', '/1', '/2']) {
      const css = await styles(path);
      for (const name of utilities) expect(css.includes(name), `${name} on "${path}"`).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 35. The largest question
// ---------------------------------------------------------------------------------------------------------

describe('35. a question of 30 options at their limits, in three languages', () => {
  // A letter of four bytes in UTF-8, twelve in a posted form: no script takes more.
  const full = (count: number, end: string): string => '\u{10330}'.repeat(count - end.length) + end;
  const inThree = (count: number, end: string): { en: string; ro: string; es: string } => ({
    en: full(count, `${end}e`),
    ro: full(count, `${end}r`),
    es: full(count, `${end}s`),
  });
  const texts = Array.from({ length: OPTIONS_MAX }, (_, index) =>
    inThree(OPTION_LABEL_MAX, String(index).padStart(2, '0')),
  );

  /** The fields of the label and of the thirty options. */
  function largest(): Record<string, string> {
    const fields: Record<string, string> = {};
    for (const [language, text] of Object.entries(inThree(LABEL_MAX, 'l'))) {
      fields[`label.${language}`] = text;
    }
    texts.forEach((label, index) => {
      for (const [language, text] of Object.entries(label)) {
        fields[`options.${String(index)}.label.${language}`] = text;
      }
    });
    return fields;
  }

  test('35. it is added in one post', async () => {
    const season = await newSeason();
    await putVersion(season, 1, 'draft', []);
    const page = pageOf(season, '?add=multiple_choice');
    const answer = await submit(ana, page, 'add', largest(), having('multiple_choice'));
    await expectDone(answer, season, 'add');
    const [question] = (await draftOf(season)).schema.questions;
    expect(question?.label).toEqual(inThree(LABEL_MAX, 'l'));
    expect(
      question?.type === 'multiple_choice' ? question.options.map((each) => each.label) : [],
    ).toEqual(texts);
  });

  test('35. it is saved with a hint at its limit, drawn back whole, and saved again as it was drawn', async () => {
    const season = await newSeason();
    await putVersion(season, 1, 'draft', questions());
    const saved = await submit(
      ana,
      pageOf(season),
      'update',
      () => {
        const fields = largest();
        for (const [language, text] of Object.entries(inThree(HINT_MAX, 'h'))) {
          fields[`hint.${language}`] = text;
        }
        return fields;
      },
      having(CHOICE),
    );
    await expectDone(saved, season, 'update');
    const stored = (await draftOf(season)).schema;
    const question = stored.questions.find((each) => each.key === CHOICE);
    expect(question?.hint).toEqual(inThree(HINT_MAX, 'h'));
    const options = question?.type === 'single_choice' ? question.options : [];
    expect(options.map((each) => each.label)).toEqual(texts);
    expect(options.slice(0, 2).map((each) => each.key)).toEqual(['oexample001', 'oexample002']);

    const again = await submit(ana, pageOf(season), 'update', {}, having(CHOICE));
    await expectDone(again, season, 'update');
    expect((await draftOf(season)).schema).toEqual(stored);
  });
});
