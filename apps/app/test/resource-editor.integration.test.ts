/**
 * Acceptance tests 28 to 31 of docs/slices/P1-08.md (part 2), with rulings 17 to 23, 27 and 29: the materials as the
 * office edits them, over HTTP against the built service, on a migrated and seeded database of the file's own and two
 * directories of files of its own. They are read at `/materials` and posted to the addresses they had before
 * (docs/slices/P1-23.md, section 4).
 *
 * The routes are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * The people are the seed's (packages/db/src/seed/data.ts): Ana, a System Admin, holds the account
 * `user-ana`; Sam holds `user-sam` and is given, for this file, the Editor's role in the organisation, so
 * that a second person with `content.manage` has a bucket of uploads of their own. Each signs in through
 * the session helper's stand-in provider, which runs in this process, with `app`'s own `createAuth` on the
 * same database and session secret. Both accounts have a second factor enrolled long before the sign-in,
 * which a stand-in of the provider's Management API answers.
 *
 * The resources a test starts from are written by the cluster's superuser through the functions of
 * `packages/resources`, on the stores the service uses, so that they take nothing from a person's uploads
 * in ten minutes. What is under test is posted as a browser posts it, from the forms the pages draw; a post
 * no form offers is written by hand. How the pages draw a refusal is read in
 * resource-editor.render.test.ts; here the rows, the files and the audit trail are. Every value is invented.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer as createHttpServer, request as httpRequest, type Server } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type CookieOptions, type RouteContext } from '@robyrew/astro-logto';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { type ActorContext, withContext } from '../../../packages/db/src/context.ts';
import {
  SEED_PEOPLE,
  SEED_RESOURCES,
  SEED_SEASONS,
  SEED_SETLISTS,
} from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { deleteAsset, getAsset, type MediaAsset } from '../../../packages/media/src/assets.ts';
import { MAX_PDF_BYTES } from '../../../packages/media/src/kinds.ts';
import { privateFileHeaders } from '../../../packages/media/src/serve.ts';
import { directoryStore, type MediaStores } from '../../../packages/media/src/store.ts';
import { acceptUpload } from '../../../packages/media/src/upload.ts';
import { plainPng } from '../../../packages/media/test/support/images.ts';
import type { ResourceKind, ResourceLocale } from '../../../packages/resources/src/input.ts';
import { downloadName } from '../../../packages/resources/src/listing.ts';
import { publishResource, setItem } from '../../../packages/resources/src/publish.ts';
import {
  createResource,
  getResource,
  type Resource,
  setSeasons,
} from '../../../packages/resources/src/store.ts';
import { createAuth } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';
import { PDF_UPLOAD_MAX_BYTES } from '../src/upload.ts';

const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

/** Invented credentials of this file. */
const APP_ID = 'resource-editor-app';
const APP_SECRET = 'resource-editor-app-secret-0001';
const READER_ID = 'resource-editor-reader';
const READER_SECRET = 'resource-editor-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-resource-editor-test';
const WEB_ORIGIN = 'https://www.example.org';

const ANA_ACCOUNT = 'user-ana';
const SAM_ACCOUNT = 'user-sam';

function personOf(account: string): string {
  const found = SEED_PEOPLE.find((person) => person.accountSub === account);
  if (found === undefined) throw new Error(`The seed has no person for the account ${account}`);
  return found.id;
}

const ANA_PERSON = personOf(ANA_ACCOUNT);
const SAM_PERSON = personOf(SAM_ACCOUNT);

/** Ana's context for content.manage, with which the cluster's superuser writes a resource as she could. */
const ANA_CONTEXT: ActorContext = {
  person: ANA_PERSON,
  purpose: 'content.manage',
  permissions: ['content.manage'],
  regions: [],
  seasons: [],
  teams: [],
};

const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';

/** The multipart boundary of every upload this file sends. */
const BOUNDARY = '----example-boundary-resources';

/** The place of the materials, where everything is read (docs/slices/P1-23.md, section 4). */
const PLACE = '/materials';
/** The addresses of before, which take the posts and lead a read on to the place. */
const LIST = '/admin/resources';
const NEW = `${LIST}/new`;

/** An id in form that no row has. */
const NOTHING = '3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e61';

/** The season of this file that is not announced. */
const DRAFT_SEASON = '5eed0096-0000-4000-8000-0000000000a1';

/** The first bytes of every title this file writes, so that an audit entry holding one is seen. */
const TITLE_WORDS = 'Example title';

function featuredSeason(): string {
  const found = SEED_SEASONS.find((season) => season.featured);
  if (found === undefined) throw new Error('The seed features no season');
  return found.id;
}

const OPEN_SEASON = featuredSeason();

// ---------------------------------------------------------------------------------------------------------
// The stand-in of the provider's list of second factors
// ---------------------------------------------------------------------------------------------------------

/** A token for the reader's grant, and for every account a TOTP entry created in 2020. */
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
        reply(200, { access_token: 'resource-editor-token', expires_in: 3600 });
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

function settingsOf(origin: string): Record<string, string> {
  return {
    APP_ORIGIN: origin,
    WEB_ORIGIN,
    ORG_NAME: 'Example Mission',
    APP_SESSION_SECRET: SESSION_SECRET,
    IDP_ENDPOINT: provider.endpoint,
    IDP_APP_ID: APP_ID,
    IDP_APP_SECRET: APP_SECRET,
    IDP_WEBHOOK_SIGNING_KEY: 'resource-editor-signing-key-0001',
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
    FILES_PRIVATE_DIR: privateDir,
    FILES_PUBLIC_DIR: publicDir,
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
  body: Buffer;
  text: string;
}

interface Sent {
  method?: 'GET' | 'POST';
  path: string;
  headers?: Record<string, string>;
  body?: Buffer;
}

/** One request through node:http, with the headers as given; redirects are not followed. */
function send(sent: Sent, instance: Instance = app): Promise<Answer> {
  const url = new URL(sent.path, instance.origin);
  return new Promise<Answer>((resolve, reject) => {
    const outgoing = httpRequest(
      url,
      {
        method: sent.method ?? 'GET',
        headers: {
          'accept-language': BROWSER_LANGUAGE,
          ...(sent.body === undefined ? {} : { 'content-length': String(sent.body.length) }),
          ...sent.headers,
        },
      },
      (incoming) => {
        const parts: Buffer[] = [];
        incoming.on('data', (chunk: Buffer) => parts.push(chunk));
        incoming.on('end', () => {
          const body = Buffer.concat(parts);
          resolve({
            status: incoming.statusCode ?? 0,
            headers: incoming.headers,
            body,
            text: body.toString('utf8'),
          });
        });
        incoming.on('error', reject);
      },
    );
    outgoing.on('error', reject);
    if (sent.body !== undefined) outgoing.write(sent.body);
    outgoing.end();
  });
}

function headerOf(answer: Answer, name: string): string {
  const value = answer.headers[name.toLowerCase()];
  return Array.isArray(value) ? value.join(', ') : (value ?? '');
}

/**
 * Sends the head of a request and the first bytes of its body over a socket, then waits without sending
 * the rest. The answer's status line and headers come back only if the service answers without reading the
 * body to its end; after `waitMs` the socket is closed and `undefined` returned.
 */
function sendHeadOnly(
  head: string,
  start: Buffer,
  waitMs = 10_000,
): Promise<{ status: number; head: string } | undefined> {
  const { hostname, port } = new URL(app.origin);
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), hostname);
    let received = '';
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(undefined);
    }, waitMs);
    socket.on('connect', () => {
      socket.write(head);
      socket.write(start);
    });
    socket.on('data', (chunk: Buffer) => {
      received += chunk.toString('latin1');
      const end = received.indexOf('\r\n\r\n');
      if (end === -1) return;
      clearTimeout(timer);
      socket.destroy();
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(received)?.[1] ?? '0');
      resolve({ status, head: received.slice(0, end) });
    });
    socket.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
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
// Reading a page and its forms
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

interface Control {
  tag: string;
  attributes: Map<string, string>;
  type: string;
  value: string;
}

interface Form {
  attributes: Map<string, string>;
  controls: Control[];
}

function controlsOf(markup: string): Control[] {
  const pattern = new RegExp(
    `<(input|button)\\b${ATTRIBUTES}>|<(select|textarea)\\b${ATTRIBUTES}>([\\s\\S]*?)</\\3>`,
    'gi',
  );
  return [...markup.matchAll(pattern)].map((match) => {
    const tag = (match[1] ?? match[3] ?? '').toLowerCase();
    const attributes = attributesOf(match[2] ?? match[4] ?? '');
    const inner = match[5] ?? '';
    if (tag === 'textarea') {
      return { tag, attributes, type: tag, value: decoded(inner.replace(/^\r?\n/, '')) };
    }
    if (tag === 'select') {
      const options = [...inner.matchAll(new RegExp(`<option\\b${ATTRIBUTES}>`, 'gi'))].map(
        (option) => attributesOf(option[1] ?? ''),
      );
      const chosen = options.find((option) => option.has('selected')) ?? options[0];
      return { tag, attributes, type: tag, value: chosen?.get('value') ?? '' };
    }
    const type = attributes.get('type')?.toLowerCase() ?? (tag === 'button' ? 'submit' : 'text');
    return { tag, attributes, type, value: attributes.get('value') ?? '' };
  });
}

/** The forms of the markup, each with its controls: inside it, or naming it by its id. */
function formsOf(markup: string): Form[] {
  const everywhere = controlsOf(markup);
  const pattern = new RegExp(`<form\\b${ATTRIBUTES}>([\\s\\S]*?)</form>`, 'gi');
  return [...markup.matchAll(pattern)].map((match) => {
    const attributes = attributesOf(match[1] ?? '');
    const id = attributes.get('id');
    const inside = controlsOf(match[2] ?? '').filter((control) => !control.attributes.has('form'));
    const named = everywhere.filter(
      (control) => id !== undefined && control.attributes.get('form') === id,
    );
    return { attributes, controls: [...inside, ...named] };
  });
}

/** Whether a form holds each value of `where` under its name. */
function holds(form: Form, where: Readonly<Record<string, string>>): boolean {
  return Object.entries(where).every(([name, value]) =>
    form.controls.some(
      (control) => control.attributes.get('name') === name && control.value === value,
    ),
  );
}

/** The one form that holds each value of `where`; fails unless there is exactly one. */
function formWith(markup: string, where: Readonly<Record<string, string>>): Form {
  const found = formsOf(markup).filter((form) => holds(form, where));
  const [form] = found;
  if (form === undefined || found.length > 1) {
    throw new Error(`${String(found.length)} forms hold ${JSON.stringify(where)}, not one`);
  }
  return form;
}

type Changes = Readonly<Record<string, string | readonly string[] | null>>;

/**
 * The fields a browser sends from `form`, by its first button or the one that holds `press`, then `changes`
 * over them: a value in place of the field's, several, or the field left out.
 */
function fieldsOf(form: Form, changes: Changes = {}, press?: string): [string, string][] {
  const pressed = form.controls.find(
    (control) => control.type === 'submit' && (press === undefined || control.value === press),
  );
  const fields: [string, string][] = [];
  for (const control of form.controls) {
    const name = control.attributes.get('name');
    if (name === undefined || control.attributes.has('disabled')) continue;
    if (control.type === 'submit' && control !== pressed) continue;
    if (['button', 'reset', 'file', 'image'].includes(control.type)) continue;
    const choice = control.type === 'checkbox' || control.type === 'radio';
    if (choice && !control.attributes.has('checked')) continue;
    fields.push([name, control.value]);
  }
  const kept = fields.filter(([name]) => !Object.hasOwn(changes, name));
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) continue;
    for (const each of typeof value === 'string' ? [value] : value) kept.push([name, each]);
  }
  return kept;
}

/** The path a form posts to: its `action` attribute against the page's own path. */
function targetOf(form: Form, page: string): string {
  const url = new URL(form.attributes.get('action') ?? page, new URL(page, app.origin));
  return `${url.pathname}${url.search}`;
}

/** What the live regions of the page say. */
function said(markup: string): string {
  return [...markup.matchAll(/<(\w+)\b[^>]*role="(?:alert|status)"[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((match) => textOf(match[2] ?? ''))
    .join(' ')
    .trim();
}

/** The path and the parameters of a redirect. */
function redirectOf(answer: Answer): URL {
  const location = headerOf(answer, 'location');
  if (answer.status !== 303 || location === '') {
    throw new Error(`No redirect (${String(answer.status)}): ${said(answer.text)}`);
  }
  return new URL(location, app.origin);
}

/** Expects an action done: 303 to `path` with `?done=<action>` and no error. */
function expectDone(answer: Answer, path: string, action: string): URL {
  const url = redirectOf(answer);
  expect(url.pathname).toBe(path);
  expect(url.searchParams.get('done')).toBe(action);
  expect(url.searchParams.get('error')).toBeNull();
  expect(headerOf(answer, 'cache-control')).toContain('no-store');
  return url;
}

// ---------------------------------------------------------------------------------------------------------
// The file's state
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;
let provider: FakeLogto;
let factors: Server;
let factorsOrigin: string;
let pool: pg.Pool;
/** A pool of the cluster's superuser, for the resources the tests start from. */
let adminPool: pg.Pool;
let app: Instance;
let files: string;
let privateDir: string;
let publicDir: string;
let stores: MediaStores;
let ana: string;
let sam: string;

/** The page of a material. */
function pathOf(id: string): string {
  return `${PLACE}/${id}`;
}

/** The address the forms of that page post to. */
function postOf(id: string): string {
  return `${LIST}/${id}`;
}

function uploadPath(id: string): string {
  return `${postOf(id)}/upload`;
}

function filePath(resource: string, asset: string): string {
  return `${postOf(resource)}/files/${asset}`;
}

function view(cookie: string, path: string): Promise<Answer> {
  return send({ path, headers: { cookie } });
}

/** Posts fields as a form to `path`; `origin` is the service's own unless another, or none, is given. */
function post(
  cookie: string,
  path: string,
  fields: readonly [string, string][] | Readonly<Record<string, string>>,
  origin: string | null = app.origin,
): Promise<Answer> {
  const body = new URLSearchParams(
    Array.isArray(fields) ? (fields as [string, string][]) : (fields as Record<string, string>),
  );
  return send({
    method: 'POST',
    path,
    headers: {
      cookie,
      'content-type': 'application/x-www-form-urlencoded',
      ...(origin === null ? {} : { origin }),
    },
    body: Buffer.from(body.toString(), 'utf8'),
  });
}

/**
 * Reads the page at `path` as Ana and posts the form that holds `where`, with `changes` over its fields, by its first
 * button or the one that holds `press`: `yes` answers the question a form that deletes for good stands in.
 */
async function submit(
  path: string,
  where: Readonly<Record<string, string>>,
  changes: Changes = {},
  press?: string,
): Promise<Answer> {
  const page = await view(ana, path);
  expect(page.status, `the read of ${path} before ${JSON.stringify(where)}`).toBe(200);
  const form = formWith(page.text, where);
  return post(ana, targetOf(form, path), fieldsOf(form, changes, press));
}

// ---------------------------------------------------------------------------------------------------------
// The database and the files, as the cluster's superuser and the file system give them
// ---------------------------------------------------------------------------------------------------------

async function resourceOf(id: string): Promise<Resource> {
  const found = await withClient(database.urls.admin, (client) => getResource(client, id));
  if (found === null) throw new Error(`no resource ${id}`);
  return found;
}

/** Every resource, its tags and its items, as stored. */
async function tables(): Promise<unknown[]> {
  return withClient(database.urls.admin, async (client) => {
    const found: unknown[] = [];
    for (const statement of [
      'select * from resource order by id',
      'select * from resource_season order by resource_id, season_id',
      'select * from resource_item order by resource_id, locale',
    ]) {
      found.push((await client.query(statement)).rows);
    }
    return found;
  });
}

/** The ids of every row of `media_asset`. */
async function assetIds(): Promise<string[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ id: string }>(
      'select id::text as id from media_asset order by id',
    );
    return result.rows.map((row) => row.id);
  });
}

async function assetOf(id: string): Promise<MediaAsset> {
  const asset = await withClient(database.urls.admin, (client) => getAsset(client, id));
  if (asset === null) throw new Error(`no asset ${id}`);
  return asset;
}

interface AuditRow {
  id: string;
  actor_person: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  fields: string[];
}

/** Every row of the audit trail, in the order of their numbers (the column: `id` alone would be the text). */
async function auditRows(): Promise<AuditRow[]> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<AuditRow>(
      `select id::text, actor_person, action, entity, entity_id, fields from audit_event order by audit_event.id`,
    );
    return result.rows;
  });
}

/** Every file under a directory, as paths below it; none when it does not exist. */
async function filesUnder(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

interface State {
  tables: unknown[];
  assets: string[];
  audit: AuditRow[];
  private: string[];
  public: string[];
}

/** What a refused post must leave as it was: the resources, the assets, the audit trail, the two stores. */
async function stateOf(): Promise<State> {
  return {
    tables: await tables(),
    assets: await assetIds(),
    audit: await auditRows(),
    private: await filesUnder(privateDir),
    public: await filesUnder(publicDir),
  };
}

/** Whether the public store holds a file of this name, which is what its address answers from. */
async function isServed(name: string): Promise<boolean> {
  const stored = await stores.public.get(name);
  await stored?.body.cancel();
  return stored !== null;
}

let pdfCount = 0;

/** A few bytes that start like a PDF, made different from every other by a numbered comment. */
function generatedPdf(): Buffer {
  pdfCount += 1;
  return Buffer.from(
    `%PDF-1.4\n% example ${String(pdfCount)}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    'latin1',
  );
}

/** A connection of the superuser outside any transaction, for what begins its own. */
async function onAdmin<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await adminPool.connect();
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

/** A file of Ana's in the private store, written without the service. */
async function storedFile(bytes: Buffer, kind: 'pdf' | 'image' = 'pdf'): Promise<string> {
  const accepted = await onAdmin((client) =>
    acceptUpload({
      client,
      store: stores.private,
      body: bytes,
      kinds: [kind],
      name: kind === 'pdf' ? 'example.pdf' : 'example.png',
      uploadedBy: ANA_PERSON,
    }),
  );
  return accepted.id;
}

interface Made {
  kind?: ResourceKind;
  title?: string;
  seasons?: string[];
  items?: Partial<Record<ResourceLocale, { url: string } | { pdf: Buffer }>>;
  published?: boolean;
}

let resourceCount = 0;

/** A resource with these tags and items, published when asked, written without the service. */
async function newResource(made: Made = {}): Promise<Resource> {
  resourceCount += 1;
  const title = made.title ?? `${TITLE_WORDS} ${String(resourceCount)}`;
  let resource = await withContext(adminPool, { actor: ANA_CONTEXT }, async (client) => {
    const created = await createResource(client, {
      kind: made.kind ?? 'lesson',
      title: { en: title, ro: `${title} în română` },
      description: null,
    });
    if (made.seasons === undefined) return created;
    return setSeasons(client, {
      id: created.id,
      seasons: made.seasons,
      expected: created.version,
    });
  });
  const base = { stores, context: { actor: ANA_CONTEXT }, id: resource.id };
  for (const [locale, item] of Object.entries(made.items ?? {})) {
    const value = 'pdf' in item ? { asset: await storedFile(item.pdf) } : { url: item.url };
    const expected = resource.version;
    const changed = await onAdmin((client) =>
      setItem({ ...base, client, expected, locale: locale as ResourceLocale, value }),
    );
    resource = changed.resource;
  }
  if (made.published !== true) return resource;
  const expected = resource.version;
  const published = await onAdmin((client) => publishResource({ ...base, client, expected }));
  return published.resource;
}

/** The PDF of the item a resource has in `locale`. */
function pdfOf(resource: Resource, locale: ResourceLocale): string {
  const asset = resource.items.find((item) => item.locale === locale)?.file?.asset;
  if (asset === undefined) throw new Error(`No PDF in ${locale}`);
  return asset;
}

// ---------------------------------------------------------------------------------------------------------
// The upload
// ---------------------------------------------------------------------------------------------------------

interface UploadFile {
  bytes: Buffer;
  name: string;
  type: string;
}

function pdfFile(bytes: Buffer = generatedPdf()): UploadFile {
  return { bytes, name: 'example-lesson.pdf', type: 'application/pdf' };
}

/** A multipart body of fields and, when there is one, a file under `file`. */
function multipart(fields: readonly [string, string][], file?: UploadFile): Buffer {
  const parts = fields.map(([name, value]) =>
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      'utf8',
    ),
  );
  return Buffer.concat([
    ...parts,
    ...(file === undefined
      ? []
      : [
          Buffer.from(
            `--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\n` +
              `Content-Type: ${file.type}\r\n\r\n`,
            'utf8',
          ),
          file.bytes,
          Buffer.from('\r\n', 'utf8'),
        ]),
    Buffer.from(`--${BOUNDARY}--\r\n`, 'utf8'),
  ]);
}

function postUpload(
  cookie: string,
  path: string,
  body: Buffer,
  origin: string | null = app.origin,
): Promise<Answer> {
  return send({
    method: 'POST',
    path,
    headers: {
      cookie,
      'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
      ...(origin === null ? {} : { origin }),
    },
    body,
  });
}

/**
 * Adds a material through the strip of the list of every year, opened for a file or for a link, with what is typed into
 * it over what it proposes.
 */
async function add(
  typed: Readonly<{ to: string; locale: string; title?: string; url?: string; file?: UploadFile }>,
): Promise<Answer> {
  const { file, ...words } = typed;
  const path = `${PLACE}?all=1&add=${file === undefined ? 'link' : '1'}`;
  const page = await view(ana, path);
  expect(page.status, `the read of ${path}`).toBe(200);
  const strip = formsOf(page.text).find((form) =>
    form.controls.some((control) => control.attributes.get('name') === 'to'),
  );
  if (strip === undefined) throw new Error('The list has no strip');
  return postUpload(ana, targetOf(strip, path), multipart(fieldsOf(strip, words), file));
}

/** Uploads `file` through the form the page of the resource draws for `locale`, `changes` over its fields. */
async function upload(
  cookie: string,
  id: string,
  locale: ResourceLocale,
  file: UploadFile,
  options: { changes?: Changes; query?: string } = {},
): Promise<Answer> {
  const path = `${pathOf(id)}${options.query ?? ''}`;
  const page = await view(cookie, path);
  expect(page.status, `the read of ${path} before the upload`).toBe(200);
  const form = formsOf(page.text).find(
    (each) => each.controls.some((control) => control.type === 'file') && holds(each, { locale }),
  );
  if (form === undefined) throw new Error(`The page draws no upload form in ${locale}`);
  return postUpload(cookie, targetOf(form, path), multipart(fieldsOf(form, options.changes), file));
}

/**
 * Expects an upload refused by a redirect to the page of the resource with `?error=upload.<code>`, which
 * the page then says, and everything as it was `before`.
 */
async function expectRefusedUpload(
  answer: Answer,
  id: string,
  code: string,
  before: State,
): Promise<void> {
  const url = redirectOf(answer);
  expect(url.pathname).toBe(pathOf(id));
  expect(url.searchParams.get('done'), 'a refused upload said done').toBeNull();
  expect(url.searchParams.get('error')).toBe(`upload.${code}`);
  const followed = await view(ana, `${url.pathname}${url.search}`);
  expect(followed.status).toBe(200);
  expect(said(followed.text)).not.toBe('');
  expect(await stateOf(), 'the refused upload left or changed something').toEqual(before);
}

/** The head of a post to the upload route of a resource as Ana, or `cookie`, with the headers given. */
function headOf(id: string, headers: Record<string, string>, cookie: string = ana): string {
  const lines = [
    `POST ${uploadPath(id)} HTTP/1.1`,
    `Host: ${new URL(app.origin).host}`,
    `Cookie: ${cookie}`,
    `Origin: ${app.origin}`,
    `Accept-Language: ${BROWSER_LANGUAGE}`,
    ...Object.entries({
      'Content-Type': `multipart/form-data; boundary=${BOUNDARY}`,
      ...headers,
    }).map(([name, value]) => `${name}: ${value}`),
  ];
  return `${lines.join('\r\n')}\r\n\r\n`;
}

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
  files = await mkdtemp(join(tmpdir(), 'resource-editor-'));
  privateDir = join(files, 'private');
  publicDir = join(files, 'public');
  await mkdir(privateDir, { recursive: true });
  await mkdir(publicDir, { recursive: true });
  stores = { private: directoryStore(privateDir), public: directoryStore(publicDir) };
  pool = createPool(database.urls.app, 2);
  adminPool = createPool(database.urls.admin, 2);
  await withClient(database.urls.admin, async (client) => {
    await client.query(
      `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
       values ($1, $2, 'editor', 'org', $3, $4, true)`,
      [randomUUID(), SAM_PERSON, ANA_PERSON, 'Example: a second editor of resources'],
    );
    await client.query(
      `insert into season (id, slug, name, kind, time_zone, state, featured)
       values ($1, 'example-not-announced', '{"en":"Example season to come"}'::jsonb, 'mission',
               'Europe/Bucharest', 'draft', false)`,
      [DRAFT_SEASON],
    );
  });
  app = await startApp(await freePort());
  ana = await signIn(ANA_ACCOUNT);
  sam = await signIn(SAM_ACCOUNT);
}, LONG_TIMEOUT);

afterAll(async () => {
  await stopApp(app);
  await pool.end();
  await adminPool.end();
  await provider.close();
  await new Promise<void>((resolve) => {
    factors.close(() => {
      resolve();
    });
  });
  await database.drop();
  await rm(files, { recursive: true, force: true });
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// 31. The list over the store
// ---------------------------------------------------------------------------------------------------------

/** The ids of the materials the list links to, each once, in the order of the page. */
function listed(markup: string): string[] {
  const found = [...markup.matchAll(/href="\/materials\/([0-9a-f-]{36})(?:\?[^"]*)?"/g)].map(
    (match) => match[1] ?? '',
  );
  return [...new Set(found)];
}

describe('31. the list is in its address', () => {
  const seeded = (...kinds: ResourceKind[]): string[] =>
    SEED_RESOURCES.filter((resource) => kinds.some((kind) => kind === resource.kind)).map(
      (resource) => resource.id,
    );

  test('31. the seeded materials of every year under a kind and not published; opened again, the same view', async () => {
    const games = seeded('game');
    expect(games.length, 'the games of the seed').toBeGreaterThan(1);
    for (const [query, expected] of [
      ['all=1&kind=game', games],
      ['all=1&kind=support_letter', seeded('support_letter')],
      ['all=1&published=no', seeded('planning')],
      ['all=1&kind=game&published=perhaps', games],
    ] as const) {
      const first = await view(ana, `${PLACE}?${query}`);
      expect(first.status, query).toBe(200);
      expect(headerOf(first, 'cache-control'), query).toContain('no-store');
      expect(listed(first.text), query).toEqual(expected);
      expect(listed((await view(ana, `${PLACE}?${query}`)).text), query).toEqual(expected);
    }
  });

  test('31. a season: its songs in the order of its list first, then what is tagged with it or with no season', async () => {
    const { text } = await view(ana, `${PLACE}?season=${OPEN_SEASON}`);
    const found = listed(text);
    const sung = SEED_SETLISTS.filter((entry) => entry.seasonId === OPEN_SEASON)
      .toSorted((one, other) => one.position - other.position)
      .map((entry) => entry.resourceId);
    expect(sung.length, 'the songs in the list of the seed').toBeGreaterThan(1);
    expect(found.slice(0, sung.length)).toEqual(sung);
    // The first game of the seed belongs to a season that is over, the last to none.
    const others = seeded('lesson', 'song', 'planning', 'support_letter', 'game').filter(
      (id) => id !== seeded('game')[0],
    );
    expect(found.toSorted()).toEqual(others.toSorted());
  });

  test('the addresses of before lead on to the place in one step', async () => {
    const [lesson = ''] = seeded('lesson');
    for (const [from, to] of [
      [LIST, PLACE],
      [`${LIST}?kind=game&lang=ro`, `${PLACE}?all=1&kind=game&lang=ro`],
      [`${LIST}/setlists?season=${OPEN_SEASON}`, `${PLACE}?season=${OPEN_SEASON}`],
      [NEW, `${PLACE}?add=1`],
      [postOf(lesson), pathOf(lesson)],
      [`${postOf(lesson)}/song`, pathOf(lesson)],
    ] as const) {
      const answer = await view(ana, from);
      expect([302, 303], from).toContain(answer.status);
      const url = new URL(headerOf(answer, 'location'), app.origin);
      const wanted = new URL(to, app.origin);
      expect(url.pathname, from).toBe(wanted.pathname);
      expect(Object.fromEntries(url.searchParams), from).toEqual(
        Object.fromEntries(wanted.searchParams),
      );
      expect((await view(ana, `${url.pathname}${url.search}`)).status, from).toBe(200);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 28. The origin, the addresses and the input
// ---------------------------------------------------------------------------------------------------------

describe('28. a post without a matching origin is refused by the guard', () => {
  test('28. without Origin, or from another one, every post is 403 origin and changes nothing', async () => {
    const resource = await newResource({ items: { en: { url: '/example' } } });
    const expected = String(resource.version);
    const before = await stateOf();
    for (const origin of [null, 'https://elsewhere.example.org']) {
      const what = String(origin);
      const answers = [
        await post(
          ana,
          LIST,
          { action: 'move', id: resource.id, direction: 'up', expected },
          origin,
        ),
        await post(ana, NEW, { kind: 'game', 'title.en': `${TITLE_WORDS} of no one` }, origin),
        await post(ana, postOf(resource.id), { action: 'publish', expected }, origin),
        await postUpload(
          ana,
          uploadPath(resource.id),
          multipart(
            [
              ['locale', 'ro'],
              ['expected', expected],
            ],
            pdfFile(),
          ),
          origin,
        ),
      ];
      for (const [index, answer] of answers.entries()) {
        expect(answer.status, `post ${String(index)} from ${what}`).toBe(403);
        expect(JSON.parse(answer.text), `post ${String(index)} from ${what}`).toEqual({
          error: 'origin',
        });
      }
    }
    expect(await stateOf()).toEqual(before);
    // The control: the same post from the service's own origin acts.
    const own = await post(ana, postOf(resource.id), { action: 'publish', expected });
    expectDone(own, pathOf(resource.id), 'publish');
  });
});

describe('28. an address that names no resource is 404', () => {
  test('28. the page, its post, the upload and the file of an id out of form or of no resource', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const before = await stateOf();
    for (const id of [NOTHING, 'not-an-id', `${resource.id}0`, 'constructor']) {
      expect((await view(ana, pathOf(id))).status, `GET ${id}`).toBe(404);
      const posted = await post(ana, postOf(id), {
        action: 'delete',
        expected: '1',
        confirm: 'yes',
      });
      expect(posted.status, `POST ${id}`).toBe(404);
      const file = await view(ana, filePath(id, pdfOf(resource, 'en')));
      expect(file.status, `the file of ${id}`).toBe(404);
    }
    const uploaded = await postUpload(
      ana,
      uploadPath('not-an-id'),
      multipart(
        [
          ['locale', 'en'],
          ['expected', '1'],
        ],
        pdfFile(),
      ),
    );
    expect(uploaded.status, 'an upload to an id out of form').toBe(404);
    expect(await stateOf()).toEqual(before);
  });
});

describe('28. an input past its limits is refused over the store as it is', () => {
  test('28. a title of 121 characters in the strip is 422 and creates nothing; one of 120 is taken', async () => {
    const before = await stateOf();
    const link = { url: 'https://example.org/example-game' };
    const game = { to: 'new.game', locale: 'en' };
    const refused = await add({ ...game, ...link, title: 'x'.repeat(121) });
    expect(refused.status, said(refused.text)).toBe(422);
    expect(refused.text).toContain('x'.repeat(121));
    expect(await stateOf()).toEqual(before);

    const taken = await add({ ...game, ...link, title: 'x'.repeat(120) });
    const id = expectDone(taken, PLACE, 'add').searchParams.get('row') ?? '';
    const created = await resourceOf(id);
    expect(created).toMatchObject({ kind: 'game', publishedAt: null, description: null });
    expect(created.title).toEqual({ en: 'x'.repeat(120) });
    expect(created.items).toMatchObject([{ locale: 'en', url: link.url }]);
  });

  test('28. a description past 600 characters, a season of no row and an address of http are 422; the resource as it was', async () => {
    const resource = await newResource();
    const path = pathOf(resource.id);
    const before = await stateOf();
    const posts: [Record<string, string>, Changes][] = [
      [{ action: 'save' }, { 'description.en': 'x'.repeat(601) }],
      [{ action: 'seasons', seasons: OPEN_SEASON }, { seasons: [OPEN_SEASON, NOTHING] }],
      [{ action: 'link.set', locale: 'es' }, { url: 'http://example.org/example' }],
    ];
    for (const [where, changes] of posts) {
      const answer = await submit(path, where, changes);
      expect(answer.status, `${where['action'] ?? ''}: ${said(answer.text)}`).toBe(422);
    }
    expect(await stateOf()).toEqual(before);
  });
});

describe('27. a link posted for a language that holds a PDF', () => {
  test('27. is 422, published or not: the item, the row and the files of the PDF as they were, no audit entry', async () => {
    for (const published of [false, true]) {
      const resource = await newResource({ items: { en: { pdf: generatedPdf() } }, published });
      const what = `published: ${String(published)}`;
      const before = await stateOf();
      const answer = await post(ana, postOf(resource.id), {
        action: 'link.set',
        expected: String(resource.version),
        locale: 'en',
        url: 'https://example.org/over-the-pdf',
      });
      expect(answer.status, `${what}: ${said(answer.text)}`).toBe(422);
      expect(await stateOf(), what).toEqual(before);
    }
  });
});

describe('21. stale is 409 with the newer row', () => {
  test("21. a save from a page read before another's save is 409: the other's title stays and is drawn", async () => {
    const resource = await newResource();
    const path = pathOf(resource.id);
    const where = { action: 'save' };
    const page = await view(ana, path);
    const others = await submit(path, where, { 'title.en': `${TITLE_WORDS} by the other` });
    expectDone(others, path, 'save');
    const before = await stateOf();
    const mine = await post(
      ana,
      postOf(resource.id),
      fieldsOf(formWith(page.text, where), { 'title.en': `${TITLE_WORDS} of mine` }),
    );
    expect(mine.status, said(mine.text)).toBe(409);
    expect(await stateOf()).toEqual(before);
    expect(mine.text).not.toContain(`${TITLE_WORDS} of mine`);
    const redrawn = formWith(mine.text, where);
    expect(holds(redrawn, { 'title.en': `${TITLE_WORDS} by the other` })).toBe(true);
    expect(holds(redrawn, { expected: String(resource.version + 1) })).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 19. One audit entry per action
// ---------------------------------------------------------------------------------------------------------

describe('19. each action writes its one audit entry, and a refused or asking post none', () => {
  /** Runs `work` and gives the entries it added, each as `action entity_id`, checked to be Ana's. */
  async function entriesOf(work: () => Promise<unknown>): Promise<string[]> {
    const before = await auditRows();
    await work();
    const after = await auditRows();
    expect(after.slice(0, before.length)).toEqual(before);
    const added = after.slice(before.length);
    for (const entry of added) {
      expect(entry.entity).toBe('resource');
      expect(entry.actor_person).toBe(ANA_PERSON);
      expect(JSON.stringify(entry)).not.toContain(TITLE_WORDS);
      expect(JSON.stringify(entry)).not.toContain('example.org');
    }
    return added.map((entry) => `${entry.action} ${entry.entity_id ?? ''}`);
  }

  test('19. from its creation to its deletion, each action of a resource once', async () => {
    let id = '';
    const created = await entriesOf(async () => {
      const answer = await add({
        to: 'new.planning',
        locale: 'en',
        title: `${TITLE_WORDS} audited`,
        file: pdfFile(),
      });
      id = expectDone(answer, PLACE, 'add').searchParams.get('row') ?? '';
    });
    // Made from the list of every year, so with no season; its file is an action of its own.
    expect(created).toEqual([`resource.create ${id}`, `resource.set_item ${id}`]);
    const path = pathOf(id);

    const steps: [string, Record<string, string>, Changes, string][] = [
      ['save', {}, { 'title.en': `${TITLE_WORDS} audited twice` }, 'update'],
      ['seasons', { seasons: OPEN_SEASON }, {}, 'set_seasons'],
      ['link.set', { locale: 'ro' }, { url: 'https://example.org/example' }, 'set_item'],
      ['link.set', { locale: 'es' }, { url: 'https://example.org/example' }, 'set_item'],
      ['item.remove', { locale: 'es' }, {}, 'remove_item'],
      ['publish', {}, {}, 'publish'],
      ['unpublish', {}, {}, 'unpublish'],
    ];
    for (const [action, where, changes, entry] of steps) {
      const added = await entriesOf(async () => {
        expectDone(await submit(path, { action, ...where }, changes), path, action);
      });
      expect(added, action).toEqual([`resource.${entry} ${id}`]);
    }

    const uploaded = await entriesOf(async () => {
      expectDone(await upload(ana, id, 'en', pdfFile()), path, 'upload');
    });
    expect(uploaded).toEqual([`resource.set_item ${id}`]);

    const refused = await entriesOf(async () => {
      const answer = await submit(path, { action: 'save' }, { 'title.en': '' });
      expect(answer.status).toBe(422);
    });
    expect(refused, 'a refused save').toEqual([]);

    const asked = await entriesOf(async () => {
      const { version } = await resourceOf(id);
      const answer = await post(ana, postOf(id), { action: 'delete', expected: String(version) });
      expect(answer.status, said(answer.text)).toBe(200);
      expect(answer.text).toMatch(/<dialog\b[^>]*\sopen[\s>=]/);
    });
    expect(asked, 'a deletion posted without the answer to its question').toEqual([]);
    expect((await resourceOf(id)).id).toBe(id);

    const deleted = await entriesOf(async () => {
      expectDone(await submit(path, { action: 'delete' }, {}, 'yes'), PLACE, 'delete');
    });
    expect(deleted).toEqual([`resource.delete ${id}`]);
    expect((await view(ana, path)).status).toBe(404);
  });

  test('18, 19. a move swaps two places, one entry for each, and comes back to the list as filtered', async () => {
    const one = await newResource({ kind: 'song' });
    const two = await newResource({ kind: 'song' });
    expect(two.position).toBe(one.position + 1);
    const path = `${PLACE}?all=1&kind=song`;
    const page = await view(ana, path);
    const form = formsOf(page.text).find((each) =>
      holds(each, { action: 'move', id: two.id, direction: 'up' }),
    );
    if (form === undefined) throw new Error('The list offers no move up of the last song');
    const added = await entriesOf(async () => {
      const fields = fieldsOf(
        form,
        {},
        form.controls.some((each) => each.value === 'up' && each.type === 'submit')
          ? 'up'
          : undefined,
      );
      const url = expectDone(await post(ana, targetOf(form, path), fields), PLACE, 'move');
      expect(url.searchParams.get('all')).toBe('1');
      expect(url.searchParams.get('kind')).toBe('song');
    });
    expect(added.sort()).toEqual([`resource.move ${one.id}`, `resource.move ${two.id}`].sort());
    expect((await resourceOf(one.id)).position).toBe(two.position);
    expect((await resourceOf(two.id)).position).toBe(one.position);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 29. The upload: the cap, the type, the form
// ---------------------------------------------------------------------------------------------------------

describe('29. the upload refuses a body without Content-Length or above the cap with 413, before reading it', () => {
  let id = '';

  beforeAll(async () => {
    id = (await newResource({ items: { en: { pdf: generatedPdf() } } })).id;
  }, LONG_TIMEOUT);

  test('29. a body without Content-Length (sent in chunks, never finished) is answered 413 at once', async () => {
    const before = await stateOf();
    const answer = await sendHeadOnly(
      headOf(id, { 'Transfer-Encoding': 'chunked' }),
      Buffer.from(`10\r\n--${BOUNDARY.slice(0, 14)}\r\n`, 'latin1'),
    );
    expect(answer, 'the service waited for a body that never ended').toBeDefined();
    expect(answer?.status).toBe(413);
    expect(await stateOf()).toEqual(before);
  });

  test('29. a Content-Length above MAX_PDF_BYTES and 64 KiB is answered 413 with a few bytes of the body sent', async () => {
    expect(PDF_UPLOAD_MAX_BYTES).toBe(MAX_PDF_BYTES + 65_536);
    const before = await stateOf();
    const answer = await sendHeadOnly(
      headOf(id, { 'Content-Length': String(PDF_UPLOAD_MAX_BYTES + 1) }),
      Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
    );
    expect(answer, 'the service waited for a body that never came').toBeDefined();
    expect(answer?.status).toBe(413);
    expect(await stateOf()).toEqual(before);
  });

  test('29. a Content-Length of the cap itself is not refused by it: the service waits for the body (control)', async () => {
    const answer = await sendHeadOnly(
      headOf(id, { 'Content-Length': String(PDF_UPLOAD_MAX_BYTES) }),
      Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
      2_000,
    );
    expect(answer?.status, 'the service answered before the body it was promised').toBeUndefined();
  });

  test('22. a body of another type is 415; without a length too, the cap answers first: 413', async () => {
    const before = await stateOf();
    const typed = await post(ana, uploadPath(id), { locale: 'en', expected: '1' });
    expect(typed.status).toBe(415);
    const both = await sendHeadOnly(
      headOf(id, {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Transfer-Encoding': 'chunked',
      }),
      Buffer.from('3\r\na=b\r\n', 'latin1'),
    );
    expect(both?.status).toBe(413);
    expect(await stateOf()).toEqual(before);
  });

  test('22. the cap and the type come before the bucket: 31 of each take no upload from the person', async () => {
    const before = await stateOf();
    for (let count = 1; count <= 31; count += 1) {
      const large = await sendHeadOnly(
        headOf(id, { 'Content-Length': String(PDF_UPLOAD_MAX_BYTES + 1) }),
        Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
      );
      expect(large?.status, `upload ${String(count)} above the cap`).toBe(413);
      const typed = await post(ana, uploadPath(id), { locale: 'en', expected: '1' });
      expect(typed.status, `upload ${String(count)} of another type`).toBe(415);
    }
    expect(await stateOf()).toEqual(before);
    expectDone(await upload(ana, id, 'ro', pdfFile()), pathOf(id), 'upload');
  });

  test('22. a multipart body whose boundary is not the one named is 400, as plain text', async () => {
    const before = await stateOf();
    const body = Buffer.from(
      '--another-boundary\r\nContent-Disposition: form-data; name="locale"\r\n\r\nen\r\n--another-boundary--\r\n',
      'utf8',
    );
    const answer = await postUpload(ana, uploadPath(id), body);
    expect(answer.status).toBe(400);
    expect(headerOf(answer, 'content-type')).toContain('text/plain');
    expect(await stateOf()).toEqual(before);
  });

  test('29. a PDF of MAX_PDF_BYTES and one byte, in a body within the cap, is refused and nothing of it is stored', async () => {
    const bytes = Buffer.alloc(MAX_PDF_BYTES + 1, 0x20);
    generatedPdf().copy(bytes);
    const before = await stateOf();
    const answer = await upload(ana, id, 'en', pdfFile(bytes));
    expect(answer.status, answer.text.slice(0, 200)).toBe(413);
    expect(await stateOf()).toEqual(before);
  });
});

describe('29. a file that is no PDF is refused with ?error=upload.type, and nothing of it is stored', () => {
  test('29. a PNG, under its own name and type and under those of a PDF; the item as it was', async () => {
    const { id } = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const png = await plainPng();
    for (const file of [
      { bytes: png, name: 'example.png', type: 'image/png' },
      { bytes: png, name: 'example.pdf', type: 'application/pdf' },
    ]) {
      const before = await stateOf();
      await expectRefusedUpload(await upload(ana, id, 'en', file), id, 'type', before);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// 22. An upload sets the item of its language
// ---------------------------------------------------------------------------------------------------------

describe('22. an upload sets, or replaces, the item of its language', () => {
  test("22. 303 to the page with done=upload: one new PDF of Ana's, private, named by the item", async () => {
    const resource = await newResource();
    const before = await stateOf();
    const file = pdfFile();
    expectDone(await upload(ana, resource.id, 'ro', file), pathOf(resource.id), 'upload');
    const added = (await assetIds()).filter((asset) => !before.assets.includes(asset));
    expect(added, 'the rows the upload added').toHaveLength(1);
    const after = await resourceOf(resource.id);
    expect(after.version).toBe(resource.version + 1);
    expect(after.items.map((item) => [item.locale, item.file?.asset])).toEqual([['ro', added[0]]]);
    const asset = await assetOf(pdfOf(after, 'ro'));
    expect(asset).toMatchObject({
      kind: 'pdf',
      state: 'ready',
      visibility: 'private',
      uploadedBy: ANA_PERSON,
      byteSize: file.bytes.length,
      name: file.name,
    });
    expect(await filesUnder(publicDir), 'the public store').toEqual(before.public);
  });

  test('22. over the PDF of a published resource: the new one is served, the old one neither served nor kept', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } }, published: true });
    const old = await assetOf(pdfOf(resource, 'en'));
    if (old.publicName === null) throw new Error('The published PDF has no public name');
    expect(await isServed(old.publicName)).toBe(true);

    expectDone(await upload(ana, resource.id, 'en', pdfFile()), pathOf(resource.id), 'upload');
    const next = await assetOf(pdfOf(await resourceOf(resource.id), 'en'));
    expect(next.id).not.toBe(old.id);
    expect(next.visibility).toBe('public');
    expect(next.publicName === null ? false : await isServed(next.publicName)).toBe(true);
    expect(await isServed(old.publicName)).toBe(false);
    expect(await assetIds()).not.toContain(old.id);
    expect((await filesUnder(privateDir)).filter((name) => name.includes(old.id))).toEqual([]);
  });

  test('17. the redirects of an upload keep the language the page was opened in', async () => {
    const { id } = await newResource();
    const done = await upload(ana, id, 'en', pdfFile(), { query: '?lang=ro' });
    expect(expectDone(done, pathOf(id), 'upload').searchParams.get('lang')).toBe('ro');
    const png = { bytes: await plainPng(), name: 'example.png', type: 'image/png' };
    const refused = redirectOf(await upload(ana, id, 'en', png, { query: '?lang=es' }));
    expect(refused.searchParams.get('error')).toBe('upload.type');
    expect(refused.searchParams.get('lang')).toBe('es');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 22. An upload that cannot be written keeps nothing
// ---------------------------------------------------------------------------------------------------------

/** Waits until a connection to the file's database waits for a lock, for at most 20 seconds. */
async function untilWaiting(): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const result = await adminPool.query<{ count: number }>(
      `select count(*)::int as count from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`,
    );
    if ((result.rows[0]?.count ?? 0) > 0) return;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
  }
  throw new Error('No connection waited for the resource held');
}

describe('22. a PDF stored for an item it could not be written to is deleted again', () => {
  test('22. a stale expected, or one that is no version: ?error=upload.stale; no row, no file, the item as it was', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } } });
    for (const expected of [String(resource.version - 1), 'version-one']) {
      const before = await stateOf();
      const answer = await upload(ana, resource.id, 'en', pdfFile(), { changes: { expected } });
      await expectRefusedUpload(answer, resource.id, 'stale', before);
    }
  });

  test('22. the resource and its version are read before the file: a PNG is stale or not_found, not type', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const png = { bytes: await plainPng(), name: 'example.png', type: 'image/png' };
    const before = await stateOf();
    const expected = String(resource.version - 1);
    const stale = await upload(ana, resource.id, 'en', png, { changes: { expected } });
    await expectRefusedUpload(stale, resource.id, 'stale', before);
    const body = multipart(
      [
        ['locale', 'en'],
        ['expected', '1'],
      ],
      png,
    );
    const missing = redirectOf(await postUpload(ana, uploadPath(NOTHING), body));
    expect(missing.searchParams.get('error')).toBe('upload.not_found');
    expect(await stateOf()).toEqual(before);
  });

  test("22. a resource changed between the route's read and its write: the PDF stored in between is deleted again", async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const before = await stateOf();
    const body = multipart(
      [
        ['locale', 'en'],
        ['expected', String(resource.version)],
      ],
      pdfFile(),
    );
    // The raise is not committed, so the route reads the version before it; its write then waits for the row.
    const raced = await withContext(adminPool, { actor: ANA_CONTEXT }, async (client) => {
      const raised = await client.query(
        `update resource set version = version + 1, updated_at = now() where id = $1`,
        [resource.id],
      );
      expect(raised.rowCount).toBe(1);
      const pending = postUpload(ana, uploadPath(resource.id), body);
      // Kept from an unhandled rejection while the transaction waits: it is awaited after the commit.
      pending.catch(() => undefined);
      await untilWaiting();
      return { pending, stored: await assetIds(), kept: await filesUnder(privateDir) };
    });
    const answer = await raced.pending;
    expect(
      raced.stored.filter((asset) => !before.assets.includes(asset)),
      'the rows stored before the write waited',
    ).toHaveLength(1);
    expect(raced.kept.length).toBeGreaterThan(before.private.length);
    expect(redirectOf(answer).searchParams.get('error')).toBe('upload.stale');
    const after = await stateOf();
    expect(after.assets).toEqual(before.assets);
    expect(after.private).toEqual(before.private);
    expect((await resourceOf(resource.id)).items).toEqual(resource.items);
  });

  test('22. a language out of the three is not_found; nothing is kept', async () => {
    const resource = await newResource();
    for (const locale of ['fr', 'EN', null]) {
      const before = await stateOf();
      const answer = await upload(ana, resource.id, 'en', pdfFile(), { changes: { locale } });
      await expectRefusedUpload(answer, resource.id, 'not_found', before);
    }
  });

  test('22. an upload to an id of no resource ends at a 404; nothing is kept', async () => {
    const before = await stateOf();
    const body = multipart(
      [
        ['locale', 'en'],
        ['expected', '1'],
      ],
      pdfFile(),
    );
    const answer = await postUpload(ana, uploadPath(NOTHING), body);
    let { status } = answer;
    if (status === 303) {
      const url = redirectOf(answer);
      expect(url.searchParams.get('error')).toBe('upload.not_found');
      status = (await view(ana, `${url.pathname}${url.search}`)).status;
    }
    expect(status).toBe(404);
    expect(await stateOf()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 21 and 22. An upload that fails for a reason that is no refusal
// ---------------------------------------------------------------------------------------------------------

/** Runs `work` while nothing can be added to or removed from `directory`, then gives it back its mode. */
async function whileUnwritable<T>(directory: string, work: () => Promise<T>): Promise<T> {
  await chmod(directory, 0o500);
  try {
    return await work();
  } finally {
    await chmod(directory, 0o700);
  }
}

/**
 * The line the service wrote with the message `msg` after the first `from` characters of its output,
 * waited for at most five seconds, as the output comes through a pipe beside the answer.
 */
async function loggedLine(msg: string, from: number): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    const lines = app
      .output()
      .slice(from)
      .split('\n')
      .filter((line) => line.includes(JSON.stringify(msg)) && line.endsWith('}'));
    const [line] = lines;
    if (line !== undefined) {
      expect(lines, `the lines "${msg}"`).toHaveLength(1);
      return JSON.parse(line) as Record<string, unknown>;
    }
    if (Date.now() > deadline) {
      throw new Error(`The service logged no "${msg}":\n${app.output().slice(from)}`);
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
  }
}

/** What every line of a failure of the store holds beside its message: the route's pattern, a name, a code. */
const STORE_FAILURE = {
  time: expect.any(String) as string,
  service: 'app',
  route: '/admin/resources/[resource]/upload',
  requestId: expect.stringMatching(/./) as string,
  error: 'StoreError',
  code: 'io',
};

// A directory without the right to write holds back no process of root, which would see no failure.
describe.skipIf(process.getuid?.() === 0)('22. an upload the stores fail', () => {
  test('22. the private store unwritable: ?error=upload.failed, one line by name and code, nothing kept', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const before = await stateOf();
    const from = app.output().length;
    const answer = await whileUnwritable(privateDir, () =>
      upload(ana, resource.id, 'en', pdfFile()),
    );
    await expectRefusedUpload(answer, resource.id, 'failed', before);
    // The whole line: neither the error's message nor a path is in a field of it.
    expect(await loggedLine('resource upload failed', from)).toEqual({
      ...STORE_FAILURE,
      level: 'error',
      msg: 'resource upload failed',
    });
  });

  test('22. the public store unwritable, the resource published: the same, and the PDF stored is deleted again', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } }, published: true });
    const before = await stateOf();
    const from = app.output().length;
    const answer = await whileUnwritable(publicDir, () =>
      upload(ana, resource.id, 'en', pdfFile()),
    );
    await expectRefusedUpload(answer, resource.id, 'failed', before);
    expect(await loggedLine('resource upload failed', from)).toEqual({
      ...STORE_FAILURE,
      level: 'error',
      msg: 'resource upload failed',
    });
  });

  test('22. a PDF stored that could not be deleted again is logged by its id', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const before = await stateOf();
    const from = app.output().length;
    const body = multipart(
      [
        ['locale', 'en'],
        ['expected', String(resource.version)],
      ],
      pdfFile(),
    );
    // As above, the write waits for the row of the resource and is then stale. While it waits, the
    // directory of the PDF stored for it is made unwritable, so that its deletion fails too.
    let stored = '';
    let answer: Answer;
    try {
      const raced = await withContext(adminPool, { actor: ANA_CONTEXT }, async (client) => {
        await client.query(
          `update resource set version = version + 1, updated_at = now() where id = $1`,
          [resource.id],
        );
        const pending = postUpload(ana, uploadPath(resource.id), body);
        pending.catch(() => undefined);
        await untilWaiting();
        const added = (await assetIds()).filter((asset) => !before.assets.includes(asset));
        expect(added, 'the rows stored before the write waited').toHaveLength(1);
        stored = added[0] ?? '';
        await chmod(join(privateDir, stored), 0o500);
        return { pending };
      });
      answer = await raced.pending;
    } finally {
      if (stored !== '') await chmod(join(privateDir, stored), 0o700);
    }
    expect(redirectOf(answer).searchParams.get('error')).toBe('upload.stale');
    expect(await loggedLine('upload not deleted', from)).toEqual({
      ...STORE_FAILURE,
      level: 'warn',
      msg: 'upload not deleted',
      asset: stored,
    });
    // What the line is the only record of: a row and a file that no item names.
    expect(await assetIds()).toContain(stored);
    expect((await filesUnder(privateDir)).filter((file) => file.includes(stored))).not.toEqual([]);
    expect((await resourceOf(resource.id)).items).toEqual(resource.items);
    await onAdmin((client) => deleteAsset({ client, stores, id: stored }));
    expect(await assetIds()).toEqual(before.assets);
  });
});

describe('29. the 31st upload of a person in ten minutes is 429', () => {
  let id = '';
  let version = 0;
  let started = 0;

  /** An upload of a new PDF as Sam, with what the resource's form posts in English. */
  const uploadAsSam = (expected: number): Promise<Answer> =>
    postUpload(
      sam,
      uploadPath(id),
      multipart(
        [
          ['locale', 'en'],
          ['expected', String(expected)],
        ],
        pdfFile(),
      ),
    );

  /** Expects the bucket of Sam to have had no time to give one more upload since the first of the thirty. */
  function expectStillEmpty(): void {
    expect(
      Date.now() - started,
      "so long after Sam's first upload that the bucket could have refilled one",
    ).toBeLessThan(18_000);
  }

  beforeAll(async () => {
    ({ id, version } = await newResource({ kind: 'game' }));
    started = Date.now();
    for (let count = 0; count < 30; count += 1) {
      const answer = await uploadAsSam(version + count);
      expect(answer.status, `Sam's upload ${String(count + 1)}`).toBe(303);
      expect(redirectOf(answer).searchParams.get('done')).toBe('upload');
    }
  }, 60_000);

  test("29. Sam's 31st upload is 429 with Retry-After and stores nothing; Ana's next one is taken", async () => {
    const before = await stateOf();
    const refused = await uploadAsSam(version + 30);
    expectStillEmpty();
    expect(refused.status).toBe(429);
    expect(headerOf(refused, 'retry-after')).toMatch(/^[1-9][0-9]*$/);
    expect(await stateOf()).toEqual(before);
    expectDone(await upload(ana, id, 'en', pdfFile()), pathOf(id), 'upload');
  });

  // The control, an upload the bucket lets through with as much of its body sent, is the one of the cap
  // itself above: the service waits for the rest.
  test('22. the bucket comes before the form: 429 with a few bytes of a body within the cap sent', async () => {
    const before = await stateOf();
    const answer = await sendHeadOnly(
      headOf(id, { 'Content-Length': String(PDF_UPLOAD_MAX_BYTES) }, sam),
      Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
      5_000,
    );
    expect(answer, 'the service waited for the body of an upload it refuses').toBeDefined();
    expectStillEmpty();
    expect(answer?.status).toBe(429);
    expect(answer?.head).toMatch(/^retry-after: [1-9][0-9]*$/im);
    expect(await stateOf()).toEqual(before);
  });

  test("22. the bucket is the one of every upload: Sam's picture for a page is 429 too", async () => {
    const path = '/admin/pages/privacy/upload';
    const fields: [string, string][] = [
      ['block', 'example'],
      ['field', 'picture'],
      ['expected', '1'],
    ];
    const png = { bytes: await plainPng(), name: 'example.png', type: 'image/png' };
    const before = await stateOf();
    const refused = await postUpload(sam, path, multipart(fields, png));
    expectStillEmpty();
    expect(refused.status).toBe(429);
    expect(headerOf(refused, 'retry-after')).toMatch(/^[1-9][0-9]*$/);
    // The control: the same post of Ana, who has uploads left, is read and answered by the page's editor.
    const read = redirectOf(await postUpload(ana, path, multipart(fields, png)));
    expect(read.pathname).toBe('/admin/pages/privacy');
    expect(read.searchParams.get('error')).toMatch(/^upload\./);
    expect(await stateOf()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 30. The private file
// ---------------------------------------------------------------------------------------------------------

describe('30. the private file answers only for the PDF of an item of that resource', () => {
  const bytes = { en: generatedPdf(), ro: generatedPdf() };

  test('30, 23. its bytes as an attachment named by the title and the language, published or not', async () => {
    const title = 'Example title: „oaia” / one';
    const made = { title, items: { en: { pdf: bytes.en }, ro: { pdf: bytes.ro } } };
    for (const published of [false, true]) {
      const resource = await newResource({ ...made, published });
      for (const locale of ['en', 'ro'] as const) {
        const asset = await assetOf(pdfOf(resource, locale));
        const what = `${locale}, published: ${String(published)}`;
        const answer = await view(ana, filePath(resource.id, asset.id));
        expect(answer.status, what).toBe(200);
        expect(answer.body.equals(bytes[locale]), `the bytes, ${what}`).toBe(true);
        const headers = privateFileHeaders({
          id: asset.id,
          contentType: asset.contentType,
          name: downloadName(resource.title, locale),
        });
        for (const [name, value] of Object.entries(headers)) {
          if (name === 'Content-Security-Policy') continue;
          expect(headerOf(answer, name), `${name}, ${what}`).toBe(value);
        }
        // A browser enforces every policy an answer carries: the file's own must be one of them.
        const policies = headerOf(answer, 'content-security-policy').split(/,\s*/);
        expect(policies, what).toContain(headers['Content-Security-Policy']);
      }
    }
  });

  test('30. any other asset is 404 without a body: of no item, of another resource, a picture, out of form', async () => {
    const one = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const other = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const asset = pdfOf(one, 'en');
    // The control: the asset is there, under its own resource.
    expect((await view(ana, filePath(one.id, asset))).status).toBe(200);
    const refused: [string, string][] = [
      ['the same asset under another resource', filePath(other.id, asset)],
      ['a PDF no item names', filePath(one.id, await storedFile(generatedPdf()))],
      ['a picture', filePath(one.id, await storedFile(await plainPng(), 'image'))],
      ['an asset of no row', filePath(one.id, NOTHING)],
      ['an asset out of form', filePath(one.id, 'not-an-id')],
      ['a resource of no row', filePath(NOTHING, asset)],
      ['a resource out of form', filePath('not-an-id', asset)],
    ];
    for (const [what, path] of refused) {
      const answer = await view(ana, path);
      expect(answer.status, what).toBe(404);
      expect(answer.body.length, `the body of ${what}`).toBe(0);
      expect(headerOf(answer, 'cache-control'), what).toContain('no-store');
    }
  });

  test('30. the PDF of an item removed from the resource is 404', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const path = pathOf(resource.id);
    const asset = pdfOf(resource, 'en');
    expect((await view(ana, filePath(resource.id, asset))).status).toBe(200);
    const where = { action: 'item.remove', locale: 'en' };
    const asked = await post(ana, postOf(resource.id), {
      ...where,
      expected: String(resource.version),
    });
    expect(asked.status).toBe(200);
    expect((await resourceOf(resource.id)).items, 'a post without its answer').toHaveLength(1);
    expectDone(await submit(path, where, {}, 'yes'), path, 'item.remove');
    expect((await view(ana, filePath(resource.id, asset))).status).toBe(404);
    expect(await assetIds()).not.toContain(asset);
  });

  test('23. a failure is logged and answered 500 without a body, stored by no one', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } } });
    const logged = app.output().length;
    await withClient(database.urls.admin, (client) =>
      client.query('alter table resource_item rename to resource_item_hidden'),
    );
    let answer: Answer;
    try {
      answer = await view(ana, filePath(resource.id, pdfOf(resource, 'en')));
    } finally {
      await withClient(database.urls.admin, (client) =>
        client.query('alter table resource_item_hidden rename to resource_item'),
      );
    }
    expect(answer.status).toBe(500);
    expect(answer.body.length).toBe(0);
    expect(headerOf(answer, 'cache-control')).toBe('no-store');
    // The SQLSTATE of a table that is not there, and not the statement or the message that names it.
    const lines = app.output().slice(logged);
    expect(lines).toContain('42P01');
    expect(lines).not.toContain('does not exist');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 21. Publishing, withdrawing and deleting, with the files
// ---------------------------------------------------------------------------------------------------------

describe('21. publish, unpublish and delete', () => {
  test("21. publishing puts the PDF in the public store; withdrawing takes it away, so the file's address answers 404", async () => {
    const resource = await newResource({
      seasons: [OPEN_SEASON, DRAFT_SEASON],
      items: { ro: { pdf: generatedPdf() } },
    });
    const path = pathOf(resource.id);
    const id = pdfOf(resource, 'ro');
    const before = await filesUnder(publicDir);
    expect((await assetOf(id)).visibility).toBe('private');

    expectDone(await submit(path, { action: 'publish' }), path, 'publish');
    expect((await resourceOf(resource.id)).publishedAt).not.toBeNull();
    const name = (await assetOf(id)).publicName;
    if (name === null) throw new Error('The published PDF has no public name');
    expect(await isServed(name), 'the copy while published').toBe(true);

    expectDone(await submit(path, { action: 'unpublish' }), path, 'unpublish');
    expect((await resourceOf(resource.id)).publishedAt).toBeNull();
    expect((await assetOf(id)).visibility).toBe('private');
    expect(await isServed(name), 'the copy once withdrawn').toBe(false);
    expect(await filesUnder(publicDir)).toEqual(before);
  });

  test('21. publish is refused for tags of draft seasons only (409) and without an item (422); nothing is made public', async () => {
    const hidden = await newResource({
      seasons: [DRAFT_SEASON],
      items: { en: { pdf: generatedPdf() } },
    });
    const empty = await newResource();
    const before = await stateOf();
    for (const [resource, status] of [
      [hidden, 409],
      [empty, 422],
    ] as const) {
      const answer = await post(ana, postOf(resource.id), {
        action: 'publish',
        expected: String(resource.version),
      });
      expect(answer.status, said(answer.text)).toBe(status);
      expect(said(answer.text)).not.toBe('');
    }
    expect(await stateOf()).toEqual(before);
  });

  test('21. delete is refused while published (409); withdrawn, it removes the resource and its PDF', async () => {
    const resource = await newResource({ items: { en: { pdf: generatedPdf() } }, published: true });
    const path = pathOf(resource.id);
    const id = pdfOf(resource, 'en');
    const before = await stateOf();
    const refused = await post(ana, postOf(resource.id), {
      action: 'delete',
      confirm: 'yes',
      expected: String(resource.version),
    });
    expect(refused.status, said(refused.text)).toBe(409);
    expect(said(refused.text)).not.toBe('');
    expect(await stateOf()).toEqual(before);

    expectDone(await submit(path, { action: 'unpublish' }), path, 'unpublish');
    const { version } = await resourceOf(resource.id);
    const asked = await post(ana, postOf(resource.id), {
      action: 'delete',
      expected: String(version),
    });
    expect(asked.status).toBe(200);
    expect(await assetIds(), 'a post without its answer deleted the PDF').toContain(id);
    expectDone(await submit(path, { action: 'delete' }, {}, 'yes'), PLACE, 'delete');
    expect((await view(ana, path)).status).toBe(404);
    expect(await assetIds()).not.toContain(id);
    expect((await filesUnder(privateDir)).filter((file) => file.includes(id))).toEqual([]);
  });
});
