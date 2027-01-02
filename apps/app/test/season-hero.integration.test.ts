/**
 * Acceptance test 29 of docs/slices/P1-01.md (part 2) with the lead's rulings on the hero (27, 28, 33, 35,
 * 37, 38, 39, 43, 44 and 45): the upload of a season's hero, its private preview, the limit of uploads per
 * person, `hero.use` and `hero.remove`, over HTTP against the built service, on a migrated and seeded
 * database of the file's own.
 *
 * The routes are Astro routes and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`) and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * The people are the seed's (packages/db/src/seed/data.ts): Ana, a System Admin, holds the account
 * `user-ana`; Sam, the Coordinator of the seeded season (season A, public: `registration_open`), holds
 * `user-sam`. Each signs in through the session helper's stand-in provider, which runs in this process,
 * with `app`'s own `createAuth` on the same database and session secret. Both accounts have a second factor
 * enrolled long before the sign-in, which a stand-in of the provider's Management API answers.
 *
 * The service runs no worker: the file makes a picture's variants itself with `processAsset` of
 * `packages/media`, on the private store the service writes to, as the worker would. The upload form and
 * the form of `hero.use` are read from the season's page as drawn, and posted as a browser would post them.
 *
 * The service runs in another process, so a change between two of its steps is made in the database: a
 * transaction of the cluster's superuser raises a season's version and holds its row until the service's
 * write waits for it (`changedWhileWaiting`). A failed read of the preview is made by renaming a column of
 * `media_asset` for the length of one request. Every value is invented.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer as createHttpServer, request as httpRequest, type Server } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type CookieOptions, type RouteContext } from '@robyrew/astro-logto';
import { type FakeLogto, startFakeLogto } from '@robyrew/astro-logto/testing';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { assetInPublicUse } from '../../../packages/content/src/publish.ts';
import { IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { type ActorContext, withContext } from '../../../packages/db/src/context.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { type MessageKey, translator } from '../../../packages/i18n/src/index.ts';
import { getAsset, type MediaAsset } from '../../../packages/media/src/assets.ts';
import { MAX_IMAGE_BYTES } from '../../../packages/media/src/kinds.ts';
import { processAsset } from '../../../packages/media/src/process.ts';
import { publishAsset, withdrawAsset } from '../../../packages/media/src/publish.ts';
import { privateFileHeaders } from '../../../packages/media/src/serve.ts';
import { directoryStore, type MediaStores } from '../../../packages/media/src/store.ts';
import { acceptUpload } from '../../../packages/media/src/upload.ts';
import { brokenPng, plainPdf, plainPng } from '../../../packages/media/test/support/images.ts';
import { createAuth } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';
import { UPLOAD_MAX_BYTES } from '../src/upload.ts';

const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

/** Invented credentials of this file. */
const APP_ID = 'season-hero-app';
const APP_SECRET = 'season-hero-app-secret-0001';
const READER_ID = 'season-hero-reader';
const READER_SECRET = 'season-hero-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-season-hero-test';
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

/** Season A: the seed's first season, public, which Sam coordinates. */
const [SEASON_A_ROW] = SEED_SEASONS;
if (SEASON_A_ROW === undefined) throw new Error('The seed has no season');
const SEASON_A = SEASON_A_ROW.id;

/** The seed's archived season. */
const SEASON_ARCHIVED = SEED_SEASONS.find((season) => season.state === 'archived')?.id ?? '';
if (SEASON_ARCHIVED === '') throw new Error('The seed has no archived season');
if (SEASON_A_ROW.state !== 'registration_open') {
  throw new Error(`The seed's first season is ${String(SEASON_A_ROW.state)}, not public`);
}

/** An asset id no row has. */
const NO_ASSET = '0b6f1c52-8d7e-4a43-9a51-3f2c1e0d9b11';

const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';
const t = translator('en');

/** The multipart boundary of every upload this file sends. */
const BOUNDARY = '----example-boundary-season-hero';

/** The codes a refused action carries, and the status ruling 26 (and 37) gives each when a page is drawn. */
type RefusalCode = 'not_found' | 'not_allowed' | 'not_ready' | 'failed' | 'type' | 'invalid';
const REFUSAL_STATUS: Readonly<Record<RefusalCode, number>> = {
  not_found: 404,
  not_allowed: 403,
  not_ready: 409,
  failed: 422,
  type: 422,
  invalid: 422,
};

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
        reply(200, { access_token: 'season-hero-token', expires_in: 3600 });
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
    IDP_WEBHOOK_SIGNING_KEY: 'season-hero-signing-key-0001',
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
  value: string;
}

interface Form {
  attributes: Map<string, string>;
  controls: Control[];
  /** The value of the field `action`, posted hidden or by the submit button. */
  action: string | undefined;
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
      const options = [...(match[5] ?? '').matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map(
        (option) => {
          const optionAttributes = attributesOf(option[1] ?? '');
          return {
            value: optionAttributes.get('value') ?? textOf(option[2] ?? ''),
            selected: optionAttributes.has('selected'),
          };
        },
      );
      const chosen = options.find((option) => option.selected) ?? options[0];
      controls.push({ tag: 'select', attributes, value: chosen?.value ?? '' });
    } else if (match[6] !== undefined) {
      const attributes = attributesOf(match[7] ?? '');
      controls.push({
        tag: 'textarea',
        attributes,
        value: decoded((match[8] ?? '').replace(/^\r?\n/, '')),
      });
    }
  }
  return controls;
}

function formsOf(markup: string): Form[] {
  return [...markup.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map((match) => {
    const controls = controlsOf(match[2] ?? '');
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
      controls,
      action: (named ?? submit)?.value,
    };
  });
}

/** What a browser sends from `form`: every named control with its value but a file, the first submit. */
function fieldsOf(form: Form): [string, string][] {
  const fields: [string, string][] = [];
  let pressed = false;
  for (const control of form.controls) {
    const name = control.attributes.get('name');
    if (name === undefined || control.attributes.has('disabled')) continue;
    const type = control.attributes.get('type') ?? (control.tag === 'button' ? 'submit' : 'text');
    if (control.tag === 'button' || type === 'submit') {
      if (pressed || type !== 'submit') continue;
      pressed = true;
      fields.push([name, control.value]);
      continue;
    }
    if ((type === 'checkbox' || type === 'radio') && !control.attributes.has('checked')) continue;
    if (type === 'file') continue;
    fields.push([name, control.value]);
  }
  return fields;
}

/** The path a form posts to: its `action` attribute against the page's own path. */
function targetOf(form: Form, page: string): string {
  const action = form.attributes.get('action');
  if (action === undefined || action === '') return page;
  const url = new URL(action, `http://page.invalid${page}`);
  return `${url.pathname}${url.search}`;
}

function roleText(markup: string, role: string): string {
  return [
    ...markup.matchAll(new RegExp(`<(\\w+)\\b[^>]*role="${role}"[^>]*>([\\s\\S]*?)</\\1>`, 'gi')),
  ]
    .map((match) => textOf(match[2] ?? ''))
    .join(' ')
    .trim();
}

// ---------------------------------------------------------------------------------------------------------
// The file's state
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;
let provider: FakeLogto;
let factors: Server;
let factorsOrigin: string;
let pool: pg.Pool;
/** A pool of the cluster's superuser, for a transaction that holds a season's row while the service waits. */
let adminPool: pg.Pool;
let app: Instance;
let files: string;
let privateDir: string;
let publicDir: string;
let stores: MediaStores;
let ana: string;
let sam: string;

/** Season B: a season Ana creates and announces, public like A. */
let seasonB: string;
/** Season D: a draft Ana creates. */
let seasonD: string;

/** The season's own address, which takes the posts and gives the files. */
function seasonPage(season: string): string {
  return `/admin/seasons/${season}`;
}

/**
 * The opening of Home in the editor of the site, where the picture of a season is chosen (docs/slices/P1-22.md, 3.8). It is
 * the same picture in every state, and the time between two seasons has one of its own.
 */
function websitePage(season: string): string {
  return `/website/home?part=opening&state=announced&season=${season}`;
}

/** Where its forms are posted, for `season`. */
function openingPost(season: string): string {
  return `/admin/pages/home/opening?part=opening&state=announced&season=${season}`;
}

/** The part and the season an address leads to, without the rest of it. */
function placeOf(location: URL): string {
  const said = ['part', 'state', 'season'].map(
    (name) => `${name}=${location.searchParams.get(name) ?? ''}`,
  );
  return `${location.pathname}?${said.join('&')}`;
}

function view(cookie: string, path: string): Promise<Answer> {
  return send({ path, headers: { cookie } });
}

function postForm(cookie: string, path: string, fields: [string, string][]): Promise<Answer> {
  return send({
    method: 'POST',
    path,
    headers: {
      cookie,
      origin: app.origin,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: Buffer.from(new URLSearchParams(fields).toString(), 'utf8'),
  });
}

interface SeasonRow {
  version: number;
  state: string;
  hero_asset_id: string | null;
  hero_alt: unknown;
}

async function seasonRow(season: string): Promise<SeasonRow> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<SeasonRow>(
      'select version, state, hero_asset_id::text as hero_asset_id, hero_alt from season where id = $1',
      [season],
    );
    const [row] = result.rows;
    if (row === undefined) throw new Error('no such season');
    return row;
  });
}

/** The number of rows of `media_asset`, as the cluster's superuser counts them. */
async function assetCount(uploadedBy?: string): Promise<number> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ count: string }>(
      'select count(*)::text as count from media_asset where $1::uuid is null or uploaded_by = $1::uuid',
      [uploadedBy ?? null],
    );
    return Number(result.rows[0]?.count ?? '0');
  });
}

async function assetOf(id: string): Promise<MediaAsset> {
  const asset = await withClient(database.urls.admin, (client) => getAsset(client, id));
  if (asset === null) throw new Error(`no asset ${id}`);
  return asset;
}

async function inPublicUse(id: string): Promise<boolean> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<{ used: boolean }>(
      'select asset_in_public_use($1::uuid) as used',
      [id],
    );
    return result.rows[0]?.used === true;
  });
}

/** Makes an image's variants as the worker would; returns the state it ends in. */
async function processed(id: string): Promise<string> {
  await withClient(database.urls.admin, (client) =>
    processAsset({ client, store: stores.private, id }),
  );
  return (await assetOf(id)).state;
}

/** Every file under a directory, as paths below it; none when it does not exist. */
async function filesUnder(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** The file names of an asset's published copies, which the public store holds while it is public. */
function publicNames(asset: MediaAsset): string[] {
  return asset.variants.flatMap((variant) =>
    variant.publicName === undefined ? [] : [variant.publicName],
  );
}

// ---------------------------------------------------------------------------------------------------------
// The upload form, read from the season's page
// ---------------------------------------------------------------------------------------------------------

/**
 * The upload form of the season's website as `cookie`'s person sees it, the page opened with `query` (`&…`
 * or empty): the form posted as multipart.
 */
async function uploadForm(
  cookie: string,
  season: string,
  query = '',
): Promise<{ form: Form; path: string }> {
  const page = `${websitePage(season)}${query}`;
  const drawn = await view(cookie, page);
  expect(drawn.status, `the read of ${page} before the upload`).toBe(200);
  const form = formsOf(drawn.text).find(
    (each) => each.attributes.get('enctype')?.toLowerCase() === 'multipart/form-data',
  );
  if (form === undefined) throw new Error(`The page of ${season} has no form posted as multipart`);
  return { form, path: targetOf(form, page) };
}

/** The name of the form's file control. */
function fileFieldOf(form: Form): string {
  const control = form.controls.find((each) => each.attributes.get('type') === 'file');
  const name = control?.attributes.get('name');
  if (name === undefined) throw new Error('The upload form has no named file control');
  return name;
}

/** A multipart body of the form's fields and one file. */
function multipart(
  fields: readonly [string, string][],
  file: { field: string; name: string; type: string; bytes: Buffer },
): Buffer {
  const parts: Buffer[] = [];
  for (const [name, value] of fields) {
    parts.push(
      Buffer.from(
        `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        'utf8',
      ),
    );
  }
  parts.push(
    Buffer.from(
      `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\n` +
        `Content-Type: ${file.type}\r\n\r\n`,
      'utf8',
    ),
    file.bytes,
    Buffer.from(`\r\n--${BOUNDARY}--\r\n`, 'utf8'),
  );
  return Buffer.concat(parts);
}

function postUpload(cookie: string, path: string, body: Buffer): Promise<Answer> {
  return send({
    method: 'POST',
    path,
    headers: {
      cookie,
      origin: app.origin,
      'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
    },
    body,
  });
}

/**
 * Uploads `bytes` through the upload form of the season's page opened with `query`, as `cookie`'s person.
 */
async function upload(
  cookie: string,
  season: string,
  bytes: Buffer,
  name = 'example-hero.png',
  type = 'image/png',
  query = '',
): Promise<Answer> {
  const { form, path } = await uploadForm(cookie, season, query);
  return postUpload(
    cookie,
    path,
    multipart(fieldsOf(form), { field: fileFieldOf(form), name, type, bytes }),
  );
}

/** The asset an upload to a public season named in its redirect (`?asset=<id>`, ruling 27). */
function storedAsset(answer: Answer): string {
  const location = new URL(headerOf(answer, 'location'), app.origin);
  const id = location.searchParams.get('asset');
  if (id === null) throw new Error(`The upload led to ${location.pathname}${location.search}`);
  return id;
}

/** Uploads a picture to a public season and returns its asset, made ready unless told. */
async function storedPicture(
  cookie: string,
  season: string,
  bytes: Buffer,
  ready = true,
): Promise<string> {
  const answer = await upload(cookie, season, bytes);
  expect(answer.status, roleText(answer.text, 'alert') || answer.text.slice(0, 300)).toBe(303);
  const id = storedAsset(answer);
  if (ready) expect(await processed(id)).toBe('ready');
  return id;
}

// ---------------------------------------------------------------------------------------------------------
// hero.use, read from the season's page
// ---------------------------------------------------------------------------------------------------------

/**
 * The forms of the season's website (`&asset=<id>`, and `extra` after it) that post `hero.use`: the action
 * named `hero.use`, or `use` posted to the opening's own route, which is how the page draws it, with a button to press.
 */
async function heroUseForms(
  cookie: string,
  season: string,
  asset: string,
  extra = '',
): Promise<Form[]> {
  const page = `${websitePage(season)}&asset=${asset}${extra}`;
  const drawn = await view(cookie, page);
  expect(drawn.status).toBe(200);
  const [heroRoute] = openingPost(season).split('?');
  return formsOf(drawn.text).filter(
    (form) =>
      form.controls.some((control) => control.tag === 'button') &&
      (form.action === 'hero.use' ||
        (form.action === 'use' && targetOf(form, page).split('?')[0] === heroRoute)),
  );
}

/** The field of a `hero.use` form that names the asset: the control whose value is the asset's id. */
function assetFieldOf(form: Form, asset: string): string {
  const control = form.controls.find((each) => each.value === asset);
  const name = control?.attributes.get('name');
  if (name === undefined) {
    const names = form.controls.map((each) => each.attributes.get('name') ?? '(none)');
    throw new Error(`The form of hero.use names no control with ${asset}: ${names.join(', ')}`);
  }
  return name;
}

/** Posts the page's `hero.use` form for `asset`, as drawn on the page opened with `extra` in its query. */
async function useHero(cookie: string, season: string, asset: string, extra = ''): Promise<Answer> {
  const [form] = await heroUseForms(cookie, season, asset, extra);
  if (form === undefined) throw new Error(`The page of ${season} offers no hero.use for ${asset}`);
  return postForm(
    cookie,
    targetOf(form, `${websitePage(season)}&asset=${asset}${extra}`),
    fieldsOf(form),
  );
}

/**
 * Posts the page's `hero.use` form drawn for `offered`, with the asset field set to `asset`: the post a
 * person could make by hand for an asset the page would not offer.
 */
async function useHeroByHand(
  cookie: string,
  season: string,
  offered: string,
  asset: string,
): Promise<Answer> {
  const [form] = await heroUseForms(cookie, season, offered);
  if (form === undefined)
    throw new Error(`The page of ${season} offers no hero.use for ${offered}`);
  const field = assetFieldOf(form, offered);
  const fields = fieldsOf(form).map(([name, value]): [string, string] =>
    name === field ? [name, asset] : [name, value],
  );
  return postForm(cookie, targetOf(form, `${websitePage(season)}&asset=${offered}`), fields);
}

// ---------------------------------------------------------------------------------------------------------
// Seasons B and D, made through the pages
// ---------------------------------------------------------------------------------------------------------

async function newSeason(name: string, slug: string): Promise<string> {
  const drawn = await view(ana, '/admin/seasons/new');
  expect(drawn.status).toBe(200);
  const form = formsOf(drawn.text).find((each) =>
    each.controls.some((control) => control.attributes.get('name') === 'slug'),
  );
  if (form === undefined) throw new Error('The page of a new season has no form with a slug');
  const changes: Record<string, string> = { 'name.en': name, slug, time_zone: 'Europe/Madrid' };
  const fields = fieldsOf(form).filter(([field]) => !(field in changes));
  fields.push(...Object.entries(changes));
  const answer = await postForm(ana, targetOf(form, '/admin/seasons/new'), fields);
  expect(answer.status, roleText(answer.text, 'alert')).toBe(303);
  const location = new URL(headerOf(answer, 'location'), app.origin);
  const id = location.searchParams.get('season');
  if (location.pathname !== '/season' || id === null) {
    throw new Error(`The creation led to ${location.pathname}`);
  }
  return id;
}

/** Gives a season its dates through the form of `settings.save`, and announces it where it stands. */
async function announce(season: string): Promise<void> {
  const page = `/season?season=${season}`;
  const drawn = await view(ana, page);
  const save = formsOf(drawn.text).find((form) => form.action === 'settings.save');
  if (save === undefined) throw new Error('The season page has no form of settings.save');
  const dates: Record<string, string> = {
    registration_opens_on: '2031-01-10',
    registration_closes_on: '2031-05-01',
    starts_on: '2031-07-01',
    ends_on: '2031-07-14',
  };
  const fields = fieldsOf(save).filter(([field]) => !(field in dates));
  fields.push(...Object.entries(dates));
  const saved = await postForm(ana, targetOf(save, page), fields);
  expect(saved.status, roleText(saved.text, 'alert')).toBe(303);

  const statePage = `/season/state?season=${season}`;
  const state = await view(ana, statePage);
  const offer = formsOf(state.text).find((form) =>
    form.controls.some(
      (control) => control.attributes.get('name') === 'target' && control.value === 'announced',
    ),
  );
  if (offer === undefined) throw new Error('The state page offers no change to announced');
  // The first press draws the question; its answer is what announces.
  const answer = await postForm(ana, targetOf(offer, statePage), [
    ...fieldsOf(offer),
    ['confirm', 'yes'],
  ]);
  expect(answer.status, roleText(answer.text, 'alert')).toBe(303);
  expect((await seasonRow(season)).state).toBe('announced');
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
  files = await mkdtemp(join(tmpdir(), 'season-hero-'));
  privateDir = join(files, 'private');
  publicDir = join(files, 'public');
  await mkdir(privateDir, { recursive: true });
  await mkdir(publicDir, { recursive: true });
  stores = { private: directoryStore(privateDir), public: directoryStore(publicDir) };
  pool = createPool(database.urls.app, 2);
  adminPool = createPool(database.urls.admin, 2);
  app = await startApp(await freePort());
  ana = await signIn(ANA_ACCOUNT);
  sam = await signIn(SAM_ACCOUNT);
  seasonB = await newSeason('Example Spring Season', 'example-spring');
  seasonD = await newSeason('Example Draft Season', 'example-draft');
  await announce(seasonB);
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
// 29. The cap, before the body is read
// ---------------------------------------------------------------------------------------------------------

/** The head of a post to the hero route of `season` as Ana, with the headers given. */
function headOf(season: string, headers: Record<string, string>): string {
  const { host } = new URL(app.origin);
  const lines = [
    `POST ${openingPost(season)} HTTP/1.1`,
    `Host: ${host}`,
    `Cookie: ${ana}`,
    `Origin: ${app.origin}`,
    `Accept-Language: ${BROWSER_LANGUAGE}`,
    `Content-Type: multipart/form-data; boundary=${BOUNDARY}`,
    ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
  ];
  return `${lines.join('\r\n')}\r\n\r\n`;
}

describe('29. the upload refuses a body without Content-Length or above the cap with 413, before reading it', () => {
  test('a body without Content-Length (sent in chunks, never finished) is answered 413 at once', async () => {
    const before = await seasonRow(seasonD);
    const stored = await filesUnder(privateDir);
    const answer = await sendHeadOnly(
      headOf(seasonD, { 'Transfer-Encoding': 'chunked' }),
      Buffer.from(`10\r\n--${BOUNDARY.slice(0, 14)}\r\n`, 'latin1'),
    );
    expect(answer, 'the service waited for a body that never ended').toBeDefined();
    expect(answer?.status).toBe(413);
    expect(await seasonRow(seasonD)).toEqual(before);
    expect(await filesUnder(privateDir)).toEqual(stored);
  });

  test('a Content-Length above the cap is answered 413 with only a few bytes of the body sent', async () => {
    const before = await seasonRow(seasonD);
    const stored = await filesUnder(privateDir);
    const answer = await sendHeadOnly(
      headOf(seasonD, { 'Content-Length': String(UPLOAD_MAX_BYTES + 1) }),
      Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
    );
    expect(answer, 'the service waited for a body that never came').toBeDefined();
    expect(answer?.status).toBe(413);
    expect(await seasonRow(seasonD)).toEqual(before);
    expect(await filesUnder(privateDir)).toEqual(stored);
  });

  test('a Content-Length of the cap itself is not refused by the cap: the service waits for the body (control)', async () => {
    const answer = await sendHeadOnly(
      headOf(seasonD, { 'Content-Length': String(UPLOAD_MAX_BYTES) }),
      Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
      2_000,
    );
    expect(answer?.status, 'the service answered before the body it was promised').toBeUndefined();
  });
});

describe('28. the cap comes before the limit: an upload the cap refuses takes nothing from the bucket', () => {
  /**
   * Ana's bucket of uploads: the uploads above the cap here are Ana's (`headOf`), and the upload within the
   * cap after them is hers too. This test runs before any other upload of hers in the file, so her bucket
   * holds 30 when it starts, and the file's later tests upload fewer than 30 pictures as Ana. Were each
   * refusal to take a token, the 31st refusal would find the bucket empty and be answered 429.
   */
  test('31 uploads above the cap are each 413 without Retry-After; then an upload within the cap is taken (303)', async () => {
    const before = await seasonRow(SEASON_A);
    for (let count = 1; count <= 31; count += 1) {
      const answer = await sendHeadOnly(
        headOf(SEASON_A, { 'Content-Length': String(UPLOAD_MAX_BYTES + 1) }),
        Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
      );
      expect(answer, `upload ${String(count)} above the cap waited for its body`).toBeDefined();
      expect(answer?.status, `upload ${String(count)} above the cap`).toBe(413);
      expect(answer?.head, `upload ${String(count)} above the cap`).not.toMatch(/^retry-after:/im);
    }
    expect(await seasonRow(SEASON_A)).toEqual(before);

    const within = await upload(ana, SEASON_A, await plainPng(36, 28));
    expect(within.status, `the upload within the cap: ${within.text.slice(0, 200)}`).toBe(303);
    expect(outcomeOf(within).done).toBe('hero.stored');
  });
});

describe('37. an upload within the cap whose body cannot be read as a multipart form is 400', () => {
  test('a body without the boundary its Content-Type names: 400 as plain text; no row, no file, the season as it was', async () => {
    const before = await seasonRow(seasonD);
    const assetsBefore = await assetCount();
    const storedBefore = await filesUnder(privateDir);
    const { path } = await uploadForm(ana, seasonD);
    // The parts are written with a boundary other than the one the Content-Type names (`BOUNDARY`).
    const other = '----example-boundary-not-named';
    const body = Buffer.from(
      `--${other}\r\nContent-Disposition: form-data; name="expected"\r\n\r\n1\r\n--${other}--\r\n`,
      'utf8',
    );
    expect(body.length, 'the body is within the cap').toBeLessThanOrEqual(UPLOAD_MAX_BYTES);
    const answer = await postUpload(ana, path, body);
    expect(answer.status, answer.text.slice(0, 200)).toBe(400);
    expect(headerOf(answer, 'content-type')).toContain('text/plain');
    expect(await seasonRow(seasonD)).toEqual(before);
    expect(await assetCount(), 'a row of the unread body').toBe(assetsBefore);
    expect(await filesUnder(privateDir), 'a file of the unread body').toEqual(storedBefore);
  });
});

/** The number of connections to the file's database that wait for a lock now. */
async function lockWaiters(): Promise<number> {
  const result = await adminPool.query<{ count: number }>(
    `select count(*)::int as count from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`,
  );
  return result.rows[0]?.count ?? 0;
}

describe('28. an upload is taken as an image only: a PDF uploaded to a draft is refused with hero.type, and nothing of it is stored', () => {
  /**
   * The season's row is held (`for update`, nothing changed) while the upload is answered. A PDF taken as
   * an upload would be stored and its row written before `setHeroAsset` refused its kind, and that call
   * takes the season's row first: the service would wait for the row with the PDF's row already written.
   * A PDF refused by its type is answered without waiting for the row.
   */
  test('303 with ?error=hero.type; no row and no file of the PDF, not even while the season is held', async () => {
    const before = await seasonRow(seasonD);
    expect(before.state).toBe('draft');
    const assetsBefore = await assetCount();
    const storedBefore = await filesUnder(privateDir);
    const { form, path } = await uploadForm(ana, seasonD);
    const body = multipart(fieldsOf(form), {
      field: fileFieldOf(form),
      name: 'example.pdf',
      type: 'application/pdf',
      bytes: plainPdf(),
    });

    const held = await adminPool.connect();
    const state = { settled: false };
    let pending: Promise<Answer> | undefined;
    let storedWhileHeld: number | undefined;
    try {
      await held.query('begin');
      await held.query('select id from season where id = $1 for update', [seasonD]);
      pending = postUpload(ana, path, body);
      pending.then(
        () => {
          state.settled = true;
        },
        () => {
          state.settled = true;
        },
      );
      const deadline = Date.now() + 20_000;
      while (!state.settled && Date.now() < deadline) {
        if ((await lockWaiters()) > 0) {
          storedWhileHeld = await assetCount();
          break;
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 50);
        });
      }
    } finally {
      await held.query('rollback').catch(() => undefined);
      held.release();
    }
    const answer = await pending;
    expect(
      storedWhileHeld,
      'the upload waited for the season with a row of the PDF written',
    ).toBeUndefined();
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.path).toBe(websitePage(seasonD));
    expect(outcome.done, 'a refused upload said done').toBeNull();
    expect(outcome.error).toBe('hero.type');
    expect(await seasonRow(seasonD)).toEqual(before);
    expect(await assetCount(), 'a row of the PDF').toBe(assetsBefore);
    expect(await filesUnder(privateDir), 'a file of the PDF').toEqual(storedBefore);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 27: an upload to a draft sets the hero and publishes nothing
// ---------------------------------------------------------------------------------------------------------

/** The draft's hero, set by its upload. */
let draftHero: string;

describe('27. on a draft, an upload sets the hero and publishes nothing', () => {
  test('the upload answers 303 to the season page with done=hero.upload, and the hero is the stored picture', async () => {
    const before = await seasonRow(seasonD);
    expect(before.hero_asset_id).toBeNull();
    const answer = await upload(ana, seasonD, await plainPng(640, 400));
    expect(answer.status, roleText(answer.text, 'alert') || answer.text.slice(0, 300)).toBe(303);
    const location = new URL(headerOf(answer, 'location'), app.origin);
    expect(placeOf(location)).toBe(websitePage(seasonD));
    expect(location.searchParams.get('done')).toBe('hero.upload');

    const after = await seasonRow(seasonD);
    expect(after.state).toBe('draft');
    expect(after.hero_asset_id).not.toBeNull();
    draftHero = after.hero_asset_id ?? '';
    const asset = await assetOf(draftHero);
    expect(asset.kind).toBe('image');
    expect(asset.uploadedBy).toBe(ANA_PERSON);
    expect(asset.visibility).toBe('private');
    expect(asset.publishedAt).toBeNull();
    expect(await filesUnder(publicDir), 'the public store').toEqual([]);

    const followed = await view(ana, `${location.pathname}${location.search}`);
    expect(followed.status).toBe(200);
    expect(roleText(followed.text, 'status')).toContain(t('season.done.hero.upload'));
  });

  test('once its variants are made, the hero of the draft is still private and nothing is in the public store', async () => {
    expect(await processed(draftHero)).toBe('ready');
    const asset = await assetOf(draftHero);
    expect(asset.visibility).toBe('private');
    expect(await inPublicUse(draftHero)).toBe(false);
    expect(await filesUnder(publicDir), 'the public store').toEqual([]);
  });

  test('38. an upload whose hero could not be set (an old version) is refused, and the stored picture deleted again', async () => {
    const before = await seasonRow(seasonD);
    expect(before.version).toBeGreaterThan(1);
    const assetsBefore = await assetCount();
    const storedBefore = await filesUnder(privateDir);
    const { form, path } = await uploadForm(ana, seasonD);
    const fields = fieldsOf(form).map(([name, value]): [string, string] =>
      name === 'expected' ? [name, String(before.version - 1)] : [name, value],
    );
    const answer = await postUpload(
      ana,
      path,
      multipart(fields, {
        field: fileFieldOf(form),
        name: 'example-stale.png',
        type: 'image/png',
        bytes: await plainPng(500, 300),
      }),
    );
    if (answer.status === 303) {
      const location = new URL(headerOf(answer, 'location'), app.origin);
      expect(location.searchParams.get('done'), 'a refused upload said done').toBeNull();
      expect(location.searchParams.get('error')).toBe('hero.stale');
    } else {
      expect(answer.status).toBe(409);
    }
    expect(await seasonRow(seasonD)).toEqual(before);
    expect(await assetCount(), 'a row of the refused picture was kept').toBe(assetsBefore);
    expect(await filesUnder(privateDir), 'a file of the refused picture was kept').toEqual(
      storedBefore,
    );
  });

  test('38. an archived season counts as not public: an upload sets its hero and publishes nothing', async () => {
    const before = await seasonRow(SEASON_ARCHIVED);
    expect(before.state).toBe('archived');
    const answer = await upload(ana, SEASON_ARCHIVED, await plainPng(480, 300));
    expect(answer.status, roleText(answer.text, 'alert') || answer.text.slice(0, 300)).toBe(303);
    const location = new URL(headerOf(answer, 'location'), app.origin);
    expect(location.searchParams.get('done')).toBe('hero.upload');
    const after = await seasonRow(SEASON_ARCHIVED);
    expect(after.hero_asset_id).not.toBeNull();
    const hero = after.hero_asset_id ?? '';
    expect(await processed(hero)).toBe('ready');
    expect((await assetOf(hero)).visibility).toBe('private');
    expect(await filesUnder(publicDir), 'the public store').toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 28: 30 uploads per person in ten minutes
// ---------------------------------------------------------------------------------------------------------

/** A picture Sam uploaded, ready: an asset that is not Ana's. */
let samsPicture: string;

describe('28. the 31st upload in ten minutes by one person is 429 with Retry-After', () => {
  // Whoever edits the site chooses this picture; Sam coordinates a season, and is an Editor for this one test.
  let editor: string;
  beforeAll(async () => {
    editor = await grantEditor();
  });
  afterAll(() => revokeAssignment(editor));

  test("Sam's 31st upload is 429 with Retry-After; Ana's next one is not", async () => {
    const { form, path } = await uploadForm(sam, SEASON_A);
    const started = Date.now();
    const body = multipart(fieldsOf(form), {
      field: fileFieldOf(form),
      name: 'example-sam.png',
      type: 'image/png',
      bytes: await plainPng(40, 30),
    });
    const accepted: string[] = [];
    for (let count = 1; count <= 30; count += 1) {
      const answer = await postUpload(sam, path, body);
      expect(answer.status, `Sam's upload ${String(count)}: ${answer.text.slice(0, 200)}`).toBe(
        303,
      );
      accepted.push(storedAsset(answer));
    }
    const refused = await postUpload(sam, path, body);
    expect(
      Date.now() - started,
      'the 31 uploads took so long that the bucket could have refilled one',
    ).toBeLessThan(15_000);
    expect(refused.status).toBe(429);
    expect(headerOf(refused, 'retry-after')).toMatch(/^[1-9][0-9]*$/);
    expect(await assetCount(SAM_PERSON), 'the 31st upload stored a picture').toBe(30);

    const anas = await upload(ana, SEASON_A, await plainPng(40, 30));
    expect(anas.status, "Ana's upload after Sam's 31st").toBe(303);

    const [first] = accepted;
    if (first === undefined) throw new Error('Sam uploaded nothing');
    samsPicture = first;
    expect((await assetOf(samsPicture)).uploadedBy).toBe(SAM_PERSON);
    expect(await processed(samsPicture)).toBe('ready');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 27: on a public season, the upload stores the picture and hero.use sets and publishes it
// ---------------------------------------------------------------------------------------------------------

/**
 * The pictures Ana stores for the public seasons A and B, each of its own size: a published copy is named
 * by its bytes, so two equal pictures would share one copy in the public store.
 */
let pictureX: string;
let pictureY: string;
let pictureZ: string;

describe('27. on a public season the upload stores the picture only', () => {
  test('303 with ?asset=<id> and done=hero.stored; the hero is not changed and nothing is public', async () => {
    const before = await seasonRow(SEASON_A);
    const answer = await upload(ana, SEASON_A, await plainPng(640, 410));
    expect(answer.status, roleText(answer.text, 'alert') || answer.text.slice(0, 300)).toBe(303);
    const location = new URL(headerOf(answer, 'location'), app.origin);
    expect(placeOf(location)).toBe(websitePage(SEASON_A));
    expect(location.searchParams.get('done')).toBe('hero.stored');
    pictureX = storedAsset(answer);

    const after = await seasonRow(SEASON_A);
    expect(after.hero_asset_id).toBe(before.hero_asset_id);
    expect(after.hero_alt).toEqual(before.hero_alt);
    const asset = await assetOf(pictureX);
    expect(asset.uploadedBy).toBe(ANA_PERSON);
    expect(asset.state).toBe('pending');
    expect(asset.visibility).toBe('private');

    const followed = await view(ana, `${location.pathname}${location.search}`);
    expect(roleText(followed.text, 'status')).toContain(t('season.done.hero.stored'));
  });

  test('the page offers hero.use for the picture only once it is ready', async () => {
    expect(await heroUseForms(ana, SEASON_A, pictureX), 'offered while pending').toEqual([]);
    expect(await processed(pictureX)).toBe('ready');
    const offered = await heroUseForms(ana, SEASON_A, pictureX);
    expect(offered).toHaveLength(1);
    const [form] = offered;
    if (form === undefined) throw new Error('unreachable');
    assetFieldOf(form, pictureX);
    const expected = form.controls.find((each) => each.attributes.get('name') === 'expected');
    expect(expected?.value).toBe(String((await seasonRow(SEASON_A)).version));
  });
});

describe('27. hero.use refuses a picture that is not this person’s ready image', () => {
  /**
   * Expects a refused `hero.use` with one of `codes`, and nothing changed: the season, the picture's
   * visibility, the public store. The hero route is an endpoint and draws no page, so a refusal is either
   * the page drawn again with the code's status (ruling 26: 403 `not_allowed`, 404 `not_found`, 409
   * `not_ready` by ruling 37, 422 for the rest), or, as ruling 36 has the feature endpoint answer, a 303 to
   * the season's page with `?error=hero.<code>`, which that page then shows in a live region.
   */
  async function expectRefused(asset: string, codes: readonly RefusalCode[]): Promise<void> {
    const before = await seasonRow(SEASON_A);
    const publicBefore = await filesUnder(publicDir);
    const visibilityBefore = (await assetOf(asset).catch(() => null))?.visibility;
    const answer = await useHeroByHand(ana, SEASON_A, pictureX, asset);
    if (answer.status === 303) {
      const location = new URL(headerOf(answer, 'location'), app.origin);
      expect(placeOf(location)).toBe(websitePage(SEASON_A));
      const error = location.searchParams.get('error') ?? '';
      expect(location.searchParams.get('done'), 'a refusal said done').toBeNull();
      const code = error.replace(/^hero\./, '');
      expect(codes, `hero.use of ${asset} was refused with ?error=${error}`).toContain(code);
      const followed = await view(ana, `${location.pathname}${location.search}`);
      expect(followed.status).toBe(200);
      // The page says why in a live region, a status or an alert.
      expect(`${roleText(followed.text, 'status')} ${roleText(followed.text, 'alert')}`).toContain(
        t(`season.error.${code}` as MessageKey),
      );
    } else {
      const statuses = codes.map((code) => REFUSAL_STATUS[code]);
      expect(statuses, `hero.use of ${asset} answered ${String(answer.status)}`).toContain(
        answer.status,
      );
      expect(headerOf(answer, 'content-type')).toContain('text/html');
    }
    expect(await seasonRow(SEASON_A)).toEqual(before);
    if (visibilityBefore !== undefined) {
      expect((await assetOf(asset)).visibility).toBe(visibilityBefore);
    }
    expect(await filesUnder(publicDir)).toEqual(publicBefore);
  }

  test('39. a picture another person uploaded, though ready, is refused exactly as an id that names no asset', async () => {
    expect((await assetOf(samsPicture)).state).toBe('ready');
    const others = await useHeroByHand(ana, SEASON_A, pictureX, samsPicture);
    const none = await useHeroByHand(ana, SEASON_A, pictureX, NO_ASSET);
    expect(others.status, "Sam's picture against an id of nothing").toBe(none.status);
    expect(headerOf(others, 'location'), "Sam's picture against an id of nothing").toBe(
      headerOf(none, 'location'),
    );
    expect(others.text).toBe(none.text);
    await expectRefused(samsPicture, ['not_found']);
  });

  test('a picture not ready', async () => {
    const pending = await storedPicture(ana, SEASON_A, await plainPng(50, 40), false);
    expect((await assetOf(pending)).state).toBe('pending');
    // Ruling 37: not_ready is 409.
    await expectRefused(pending, ['not_ready']);
  });

  test('a picture whose processing failed', async () => {
    const broken = await storedPicture(ana, SEASON_A, brokenPng(), false);
    expect(await processed(broken)).toBe('failed');
    await expectRefused(broken, ['failed', 'not_ready']);
  });

  test('a PDF, though ready and uploaded by the same person', async () => {
    const pdf = await withClient(database.urls.admin, (client) =>
      acceptUpload({
        client,
        store: stores.private,
        body: plainPdf(),
        kinds: ['pdf'],
        name: 'example.pdf',
        uploadedBy: ANA_PERSON,
      }),
    );
    expect(pdf.state).toBe('ready');
    await expectRefused(pdf.id, ['type', 'invalid']);
  });

  test('an id that names no asset', async () => {
    await expectRefused(NO_ASSET, ['not_found']);
  });
});

describe('27. hero.use on a public season publishes the picture and withdraws the one it replaced when nothing else uses it', () => {
  test('hero.use sets the hero, makes it public and keeps the alternative text; 303 with done=hero.use', async () => {
    const before = await seasonRow(SEASON_A);
    const answer = await useHero(ana, SEASON_A, pictureX);
    expect(answer.status, roleText(answer.text, 'alert')).toBe(303);
    const location = new URL(headerOf(answer, 'location'), app.origin);
    expect(placeOf(location)).toBe(websitePage(SEASON_A));
    expect(location.searchParams.get('done')).toBe('hero.use');

    const after = await seasonRow(SEASON_A);
    expect(after.hero_asset_id).toBe(pictureX);
    expect(after.hero_alt).toEqual(before.hero_alt);
    expect(after.version).toBeGreaterThan(before.version);
    const asset = await assetOf(pictureX);
    expect(asset.visibility).toBe('public');
    expect(await inPublicUse(pictureX)).toBe(true);
    const names = publicNames(asset);
    expect(names.length).toBeGreaterThan(0);
    const published = await filesUnder(publicDir);
    for (const name of names)
      expect(
        published.some((file) => file.endsWith(name)),
        name,
      ).toBe(true);

    const followed = await view(ana, `${location.pathname}${location.search}`);
    expect(roleText(followed.text, 'status')).toContain(t('season.done.hero.use'));
  });

  test('replaced on A while public season B names it as its hero, the picture stays public', async () => {
    const onB = await useHero(ana, seasonB, pictureX);
    expect(onB.status, roleText(onB.text, 'alert')).toBe(303);
    expect((await seasonRow(seasonB)).hero_asset_id).toBe(pictureX);

    // The alternative text of A's hero, set through the page's form of hero.alt.
    const drawn = await view(ana, websitePage(SEASON_A));
    const altForm = formsOf(drawn.text).find((form) => form.action === 'hero.alt');
    if (altForm === undefined) throw new Error("A's page has no form of hero.alt");
    const english = altForm.controls.find((control) =>
      /(^|[._-])en$/.test(control.attributes.get('name') ?? ''),
    );
    const englishName = english?.attributes.get('name');
    if (englishName === undefined) throw new Error('The form of hero.alt has no English field');
    // The box "decorative" is unticked, as a person giving the text would.
    const altFields = fieldsOf(altForm)
      .filter(([name]) => name !== 'decorative')
      .map(([name, value]): [string, string] =>
        name === englishName ? [name, 'Example children at a summer camp'] : [name, value],
      );
    const alt = await postForm(ana, targetOf(altForm, websitePage(SEASON_A)), altFields);
    expect(alt.status, roleText(alt.text, 'alert')).toBe(303);
    const withAlt = await seasonRow(SEASON_A);
    expect(JSON.stringify(withAlt.hero_alt)).toContain('Example children at a summer camp');

    pictureY = await storedPicture(ana, SEASON_A, await plainPng(650, 400));
    const answer = await useHero(ana, SEASON_A, pictureY);
    expect(answer.status, roleText(answer.text, 'alert')).toBe(303);
    expect((await seasonRow(SEASON_A)).hero_asset_id).toBe(pictureY);
    expect(
      (await seasonRow(SEASON_A)).hero_alt,
      '38. the replacement kept the alternative text',
    ).toEqual(withAlt.hero_alt);
    expect((await assetOf(pictureY)).visibility).toBe('public');
    expect((await assetOf(pictureX)).visibility, 'B still names X').toBe('public');
    expect(await inPublicUse(pictureX)).toBe(true);
  });

  test('replaced on B, where nothing else names it, the picture is withdrawn from the public store', async () => {
    const xNames = publicNames(await assetOf(pictureX));
    pictureZ = await storedPicture(ana, seasonB, await plainPng(330, 200));
    const answer = await useHero(ana, seasonB, pictureZ);
    expect(answer.status, roleText(answer.text, 'alert')).toBe(303);
    expect((await seasonRow(seasonB)).hero_asset_id).toBe(pictureZ);
    expect((await assetOf(pictureZ)).visibility).toBe('public');

    const withdrawn = await assetOf(pictureX);
    expect(withdrawn.visibility).toBe('private');
    expect(await inPublicUse(pictureX)).toBe(false);
    const published = await filesUnder(publicDir);
    for (const name of xNames) {
      expect(
        published.some((file) => file.endsWith(name)),
        `${name} left in the public store`,
      ).toBe(false);
    }
    // The heroes of A and B are still public.
    expect((await assetOf(pictureY)).visibility).toBe('public');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 29. The private preview answers only for that season's hero
// ---------------------------------------------------------------------------------------------------------

/** The preview route's pattern, the name of the route its log lines carry. */
const PREVIEW_ROUTE = '/admin/seasons/[season]/files/[asset]/[width].[format]';

function previewOf(season: string, asset: string, width: number | string, format: string): string {
  return `${seasonPage(season)}/files/${asset}/${String(width)}.${format}`;
}

describe("29. the private preview answers only for that season's hero, with privateFileHeaders", () => {
  test("the draft's private hero, each variant made, with privateFileHeaders", async () => {
    const asset = await assetOf(draftHero);
    expect(asset.visibility).toBe('private');
    expect(asset.variants.length).toBeGreaterThan(0);
    for (const variant of asset.variants) {
      const answer = await view(ana, previewOf(seasonD, draftHero, variant.width, variant.format));
      expect(answer.status, `${String(variant.width)}.${variant.format}`).toBe(200);
      const headers = privateFileHeaders(asset, { format: variant.format, width: variant.width });
      for (const [name, value] of Object.entries(headers)) {
        if (name === 'Content-Security-Policy') continue;
        expect(headerOf(answer, name), name).toBe(value);
      }
      // A browser enforces every policy an answer carries: the file's policy must be one of them.
      const policies = headerOf(answer, 'content-security-policy').split(/,\s*/);
      expect(policies).toContain(headers['Content-Security-Policy']);
      expect(answer.body.length).toBe(variant.bytes);
    }
  });

  test("a public season's hero is served the same way (A's hero)", async () => {
    const asset = await assetOf(pictureY);
    const [variant] = asset.variants;
    if (variant === undefined) throw new Error('the hero has no variant');
    const answer = await view(ana, previewOf(SEASON_A, pictureY, variant.width, variant.format));
    expect(answer.status).toBe(200);
    expect(headerOf(answer, 'cache-control')).toBe('private, no-store');
    expect(headerOf(answer, 'content-disposition')).toBe(
      privateFileHeaders(asset, variant)['Content-Disposition'],
    );
  });

  test('404 for an asset that is not the season’s hero: one it had before, one never set', async () => {
    const old = await assetOf(pictureX);
    const [variant] = old.variants;
    if (variant === undefined) throw new Error('the old hero has no variant');
    const formerly = await view(ana, previewOf(SEASON_A, pictureX, variant.width, variant.format));
    expect(formerly.status, "A's former hero").toBe(404);
    expect(formerly.body.length, "the body of A's former hero's 404").toBe(0);

    const answer = await view(ana, previewOf(SEASON_A, samsPicture, 40, 'webp'));
    expect(answer.status, 'a ready picture no season names').toBe(404);
    expect(answer.body.length, 'the body of the 404').toBe(0);
  });

  test("404 for another season's hero, though the person may manage both", async () => {
    const asset = await assetOf(pictureZ);
    const [variant] = asset.variants;
    if (variant === undefined) throw new Error("B's hero has no variant");
    const own = await view(ana, previewOf(seasonB, pictureZ, variant.width, variant.format));
    expect(own.status, "B's hero through B's address (control)").toBe(200);
    const other = await view(ana, previewOf(SEASON_A, pictureZ, variant.width, variant.format));
    expect(other.status, "B's hero through A's address").toBe(404);
    expect(other.body.length, "the body of the 404 of B's hero through A").toBe(0);
    const draft = await view(ana, previewOf(SEASON_A, draftHero, 320, 'webp'));
    expect(draft.status, "D's hero through A's address").toBe(404);
    expect(draft.body.length, "the body of the 404 of D's hero through A").toBe(0);
  });

  test('404 for a width or a format not made', async () => {
    const asset = await assetOf(draftHero);
    const widths = asset.variants.map((variant) => variant.width);
    expect(widths).toEqual(expect.arrayContaining([320, 640]));
    expect(widths).not.toContain(960);
    for (const [width, format] of [
      [960, 'webp'],
      [1920, 'avif'],
      [321, 'webp'],
      [0, 'webp'],
      [320, 'png'],
      [320, 'jpg'],
      [320, 'gif'],
      ['abc', 'webp'],
    ] as const) {
      const answer = await view(ana, previewOf(seasonD, draftHero, width, format));
      expect(answer.status, `${String(width)}.${format}`).toBe(404);
      expect(answer.body.length, `the body of the 404 of ${String(width)}.${format}`).toBe(0);
    }
  });

  test('404 for a picture the season names that has no variants yet', async () => {
    const answer = await upload(ana, seasonD, await plainPng(400, 300));
    expect(answer.status, roleText(answer.text, 'alert')).toBe(303);
    const pending = (await seasonRow(seasonD)).hero_asset_id ?? '';
    expect(pending).not.toBe(draftHero);
    expect((await assetOf(pending)).state).toBe('pending');
    const preview = await view(ana, previewOf(seasonD, pending, 320, 'webp'));
    expect(preview.status).toBe(404);
    expect(preview.body.length, 'the body of the 404').toBe(0);
  });

  test("43. a read that fails is 500 without a body and stored by no one, logged by name and code without the driver's message", async () => {
    const hero = (await seasonRow(seasonD)).hero_asset_id ?? '';
    expect(hero).not.toBe('');
    const mark = app.output().length;
    // The asset's row is read only for the season's hero: with its column of variants renamed, that read
    // fails in the driver with a message that names the column.
    await withClient(database.urls.admin, (client) =>
      client.query('alter table media_asset rename column variants to variants_hidden'),
    );
    let answer: Answer;
    try {
      answer = await view(ana, previewOf(seasonD, hero, 320, 'webp'));
    } finally {
      await withClient(database.urls.admin, (client) =>
        client.query('alter table media_asset rename column variants_hidden to variants'),
      );
    }
    expect(answer.status).toBe(500);
    expect(answer.body.length, 'the body of the 500').toBe(0);
    expect(headerOf(answer, 'cache-control')).toBe('no-store');

    const logged = await loggedSince(mark, (line) => line['level'] === 'error');
    expect(logged, `no error was logged:\n${app.output().slice(mark)}`).toBeDefined();
    expect(logged?.['code']).toBe('42703');
    expect(logged?.['route']).toBe(PREVIEW_ROUTE);
    const output = app.output().slice(mark);
    expect(output, "the driver's message").not.toContain('does not exist');
    expect(output, "the driver's message").not.toContain('column "variants"');
  });
});

// ---------------------------------------------------------------------------------------------------------
// A season changed while the service is between two of its steps
// ---------------------------------------------------------------------------------------------------------

/** Ana's context for seasons.manage, with which the cluster's superuser changes a season as she could. */
const ANA_CONTEXT: ActorContext = {
  person: ANA_PERSON,
  purpose: 'seasons.manage',
  permissions: ['seasons.manage'],
  regions: [],
  seasons: [],
  teams: [],
};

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
  throw new Error('No connection waited for the season held');
}

/**
 * Raises the version of `season` in a transaction that holds its row, sends `request`, and commits once a
 * connection of the service waits for that row. The service's first read of the season sees the version
 * before (the raise is not committed, and a plain read does not wait); the service's write takes the row
 * (`lockedSeason` of `setHeroAsset`, or `seasonAt` with its lock), waits, and finds the version changed.
 * `meanwhile` runs while the service waits, and what it returns is given back as `seen`.
 */
async function changedWhileWaiting<T>(
  season: string,
  request: () => Promise<Answer>,
  meanwhile: () => Promise<T>,
): Promise<{ answer: Answer; seen: T }> {
  const held = await withContext(adminPool, { actor: ANA_CONTEXT }, async (client) => {
    await client.query(
      'update season set version = version + 1, updated_at = now() where id = $1',
      [season],
    );
    const pending = request();
    // Kept from an unhandled rejection while the transaction waits: the caller awaits it after the commit.
    pending.catch(() => undefined);
    await untilWaiting();
    return { pending, seen: await meanwhile() };
  });
  return { answer: await held.pending, seen: held.seen };
}

/** The lines `app` wrote since `mark` that read as JSON, waiting up to 2 seconds for one `wanted` takes. */
async function loggedSince(
  mark: number,
  wanted: (line: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown> | undefined> {
  const deadline = Date.now() + 2_000;
  for (;;) {
    for (const text of app.output().slice(mark).split('\n')) {
      let line: unknown;
      try {
        line = JSON.parse(text);
      } catch {
        continue;
      }
      if (typeof line === 'object' && line !== null && wanted(line as Record<string, unknown>)) {
        return line as Record<string, unknown>;
      }
    }
    if (Date.now() > deadline) return undefined;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 50);
    });
  }
}

/** The `?error=` and `?done=` of a redirect, with its path and language. */
function outcomeOf(answer: Answer): {
  path: string;
  done: string | null;
  error: string | null;
  lang: string | null;
} {
  const location = new URL(headerOf(answer, 'location'), app.origin);
  return {
    path: placeOf(location),
    done: location.searchParams.get('done'),
    error: location.searchParams.get('error'),
    lang: location.searchParams.get('lang'),
  };
}

// ---------------------------------------------------------------------------------------------------------
// Ruling 37: a file above MAX_IMAGE_BYTES inside a body within the cap
// ---------------------------------------------------------------------------------------------------------

describe('37. a file of MAX_IMAGE_BYTES + 1 bytes in a body within the cap is 413, and nothing is stored', () => {
  test('413; no row, no file, the season as it was', async () => {
    const png = await plainPng(60, 40);
    const bytes = Buffer.alloc(MAX_IMAGE_BYTES + 1);
    png.copy(bytes);
    const before = await seasonRow(seasonD);
    const assetsBefore = await assetCount();
    const storedBefore = await filesUnder(privateDir);
    const { form, path } = await uploadForm(ana, seasonD);
    const body = multipart(fieldsOf(form), {
      field: fileFieldOf(form),
      name: 'example-large.png',
      type: 'image/png',
      bytes,
    });
    expect(body.length, 'the body is within the cap').toBeLessThanOrEqual(UPLOAD_MAX_BYTES);
    const answer = await postUpload(ana, path, body);
    expect(answer.status, answer.text.slice(0, 200)).toBe(413);
    expect(await seasonRow(seasonD)).toEqual(before);
    expect(await assetCount(), 'a row of the refused picture').toBe(assetsBefore);
    expect(await filesUnder(privateDir), 'a file of the refused picture').toEqual(storedBefore);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 38: a picture stored for a draft's hero that could not be set is deleted again
// ---------------------------------------------------------------------------------------------------------

describe('38. a picture stored for a draft hero that could not then be set is deleted again', () => {
  test('the version changed between the first read and setHeroAsset: hero.stale, the stored row and its files gone', async () => {
    const before = await seasonRow(seasonD);
    const assetsBefore = await assetCount();
    const storedBefore = await filesUnder(privateDir);
    const { form, path } = await uploadForm(ana, seasonD);
    const body = multipart(fieldsOf(form), {
      field: fileFieldOf(form),
      name: 'example-raced.png',
      type: 'image/png',
      bytes: await plainPng(520, 310),
    });
    const { answer, seen } = await changedWhileWaiting(
      seasonD,
      () => postUpload(ana, path, body),
      () => assetCount(),
    );
    expect(seen, 'the picture was stored before setHeroAsset waited').toBe(assetsBefore + 1);
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.done, 'a refused upload said done').toBeNull();
    expect(outcome.error).toBe('hero.stale');
    const after = await seasonRow(seasonD);
    expect(after.version).toBe(before.version + 1);
    expect(after.hero_asset_id).toBe(before.hero_asset_id);
    expect(await assetCount(), 'the row of the picture whose hero was not set').toBe(assetsBefore);
    expect(await filesUnder(privateDir), 'the files of the picture whose hero was not set').toEqual(
      storedBefore,
    );
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 44: the redirects of the hero route keep ?lang
// ---------------------------------------------------------------------------------------------------------

describe('44. the redirects of the hero route keep ?lang of the request', () => {
  test('an upload posted from the page opened with ?lang=ro comes back with lang=ro', async () => {
    const answer = await upload(
      ana,
      seasonD,
      await plainPng(470, 290),
      'example-ro.png',
      'image/png',
      '&lang=ro',
    );
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.path).toBe(websitePage(seasonD));
    expect(outcome.done).toBe('hero.upload');
    expect(outcome.lang).toBe('ro');
  });

  test('a hero.use posted from the page opened with ?lang=ro comes back with lang=ro', async () => {
    const picture = await storedPicture(ana, SEASON_A, await plainPng(615, 385));
    const answer = await useHero(ana, SEASON_A, picture, '&lang=ro');
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.path).toBe(websitePage(SEASON_A));
    expect(outcome.done).toBe('hero.use');
    expect(outcome.lang).toBe('ro');
    expect((await seasonRow(SEASON_A)).hero_asset_id).toBe(picture);
  });

  test('a refused hero.use posted from the page opened with ?lang=ro comes back with lang=ro', async () => {
    const page = `${websitePage(SEASON_A)}&lang=ro`;
    const drawn = await view(ana, page);
    const form = formsOf(drawn.text).find(
      (each) => each.attributes.get('enctype')?.toLowerCase() === 'multipart/form-data',
    );
    if (form === undefined) throw new Error('The page has no upload form');
    const answer = await postForm(ana, targetOf(form, page), [
      ['action', 'use'],
      ['asset', NO_ASSET],
      ['expected', String((await seasonRow(SEASON_A)).version)],
    ]);
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.error).toBe('hero.not_found');
    expect(outcome.lang).toBe('ro');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 27: hero.use whose transaction fails after publishAsset
// ---------------------------------------------------------------------------------------------------------

describe('27. a hero.use whose transaction fails after publishAsset leaves the picture private again', () => {
  test('the version changed between publishAsset and setHeroAsset: hero.stale, the picture private, its copies gone', async () => {
    const picture = await storedPicture(ana, SEASON_A, await plainPng(625, 395));
    expect((await assetOf(picture)).visibility).toBe('private');
    const before = await seasonRow(SEASON_A);
    const publicBefore = await filesUnder(publicDir);
    const page = `${websitePage(SEASON_A)}&asset=${picture}`;
    const [form] = await heroUseForms(ana, SEASON_A, picture);
    if (form === undefined) throw new Error(`The page offers no hero.use for ${picture}`);
    const { answer, seen } = await changedWhileWaiting(
      SEASON_A,
      () => postForm(ana, targetOf(form, page), fieldsOf(form)),
      async () => (await assetOf(picture)).visibility,
    );
    expect(seen, 'the picture was public while the transaction waited').toBe('public');
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.done, 'a refused hero.use said done').toBeNull();
    expect(outcome.error).toBe('hero.stale');
    const after = await seasonRow(SEASON_A);
    expect(after.version).toBe(before.version + 1);
    expect(after.hero_asset_id).toBe(before.hero_asset_id);
    expect((await assetOf(picture)).visibility).toBe('private');
    expect(await filesUnder(publicDir), 'the public store').toEqual(publicBefore);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 45: a hero taken off a season is withdrawn when unused, whatever the season's state
// ---------------------------------------------------------------------------------------------------------

describe('45. an upload to an archived season withdraws the hero it replaces when nothing else uses it', () => {
  test('an archived season whose hero is still public, given a new hero by upload: the old hero is withdrawn', async () => {
    // The hero archiving left public: published as an announced season's hero is, then named by the
    // archived season, as archiving leaves a hero whose withdrawal failed (`notWithdrawn`).
    const accepted = await withClient(database.urls.admin, async (client) =>
      acceptUpload({
        client,
        store: stores.private,
        body: await plainPng(455, 275),
        kinds: ['image'],
        name: 'example-archived.png',
        uploadedBy: ANA_PERSON,
      }),
    );
    const old = accepted.id;
    expect(await processed(old)).toBe('ready');
    await withClient(database.urls.admin, (client) => publishAsset({ client, stores, id: old }));
    const published = await assetOf(old);
    expect(published.visibility).toBe('public');
    const names = publicNames(published);
    expect(names.length).toBeGreaterThan(0);
    await withContext(adminPool, { actor: ANA_CONTEXT }, (client) =>
      client.query(
        'update season set hero_asset_id = $2, version = version + 1, updated_at = now() where id = $1',
        [SEASON_ARCHIVED, old],
      ),
    );
    const before = await seasonRow(SEASON_ARCHIVED);
    expect(before.state).toBe('archived');
    expect(before.hero_asset_id).toBe(old);
    expect(await inPublicUse(old), 'an archived season is not public use').toBe(false);

    const answer = await upload(ana, SEASON_ARCHIVED, await plainPng(445, 265));
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    expect(outcomeOf(answer).done).toBe('hero.upload');
    const after = await seasonRow(SEASON_ARCHIVED);
    expect(after.hero_asset_id).not.toBe(old);
    expect(after.hero_asset_id).not.toBeNull();

    expect((await assetOf(old)).visibility, 'the hero replaced').toBe('private');
    const files = await filesUnder(publicDir);
    for (const name of names) {
      expect(
        files.some((file) => file.endsWith(name)),
        `${name} left in the public store`,
      ).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 33: hero.remove on a public season
// ---------------------------------------------------------------------------------------------------------

/** Posts the season page's form of hero.remove as drawn, and expects the hero gone. */
async function removeHero(season: string): Promise<void> {
  const page = websitePage(season);
  const drawn = await view(ana, page);
  const form = formsOf(drawn.text).find((each) => each.action === 'hero.remove');
  if (form === undefined) throw new Error(`The page of ${season} has no form of hero.remove`);
  const answer = await postForm(ana, targetOf(form, page), fieldsOf(form));
  expect(answer.status, roleText(answer.text, 'alert')).toBe(303);
  expect(outcomeOf(answer).done).toBe('hero.remove');
  expect((await seasonRow(season)).hero_asset_id).toBeNull();
}

/**
 * Publishes revision `number` of the page `key`, naming `assets`, as P1-04's publication leaves it: the
 * revision written as a draft with its pictures, then published. The page is made at its first revision.
 */
async function publishPage(key: string, number: number, assets: readonly string[]): Promise<void> {
  await withClient(database.urls.admin, async (client) => {
    await client.query('insert into page (key) values ($1) on conflict (key) do nothing', [key]);
    const revision = await client.query<{ id: string }>(
      `insert into page_revision (page_id, number, blocks, created_by)
       select id, $2, '[]'::jsonb, $3 from page where key = $1
       returning id`,
      [key, number, ANA_PERSON],
    );
    const id = revision.rows[0]?.id;
    if (id === undefined) throw new Error(`No revision of ${key} was written`);
    for (const asset of assets) {
      await client.query(
        'insert into page_revision_media (revision_id, asset_id) values ($1, $2)',
        [id, asset],
      );
    }
    await client.query(
      `update page_revision
          set status = 'published', published_at = now(), published_by = $2, version = version + 1
        where id = $1`,
      [id, ANA_PERSON],
    );
  });
}

describe('33. hero.remove on a public season withdraws the picture when nothing else in public use names it', () => {
  test('kept public while public season B names it, then while a published page does; withdrawn once nothing does', async () => {
    const picture = await storedPicture(ana, SEASON_A, await plainPng(605, 375));
    expect((await useHero(ana, SEASON_A, picture)).status).toBe(303);
    expect((await useHero(ana, seasonB, picture)).status).toBe(303);
    const names = publicNames(await assetOf(picture));
    expect(names.length).toBeGreaterThan(0);

    await removeHero(SEASON_A);
    expect((await assetOf(picture)).visibility, 'public season B names it').toBe('public');

    await publishPage('example-hero-page', 1, [picture]);
    await removeHero(seasonB);
    expect((await assetOf(picture)).visibility, 'a published page names it').toBe('public');

    await publishPage('example-hero-page', 2, []);
    expect(await inPublicUse(picture)).toBe(false);
    expect((await useHero(ana, SEASON_A, picture)).status).toBe(303);
    expect((await assetOf(picture)).visibility).toBe('public');
    await removeHero(SEASON_A);

    expect((await assetOf(picture)).visibility, 'nothing names it').toBe('private');
    const files = await filesUnder(publicDir);
    for (const name of names) {
      expect(
        files.some((file) => file.endsWith(name)),
        `${name} left in the public store`,
      ).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 38: an upload that replaces a draft's hero keeps its alternative text
// ---------------------------------------------------------------------------------------------------------

/** Gives the hero of `season` the English alternative text `text` through the page's form of hero.alt. */
async function setHeroAlt(season: string, text: string): Promise<void> {
  const page = websitePage(season);
  const drawn = await view(ana, page);
  const altForm = formsOf(drawn.text).find((form) => form.action === 'hero.alt');
  if (altForm === undefined) throw new Error(`The page of ${season} has no form of hero.alt`);
  const english = altForm.controls.find((control) =>
    /(^|[._-])en$/.test(control.attributes.get('name') ?? ''),
  );
  const englishName = english?.attributes.get('name');
  if (englishName === undefined) throw new Error('The form of hero.alt has no English field');
  // The box "decorative" is unticked, as a person giving the text would.
  const fields = fieldsOf(altForm)
    .filter(([name]) => name !== 'decorative')
    .map(([name, value]): [string, string] =>
      name === englishName ? [name, text] : [name, value],
    );
  const answer = await postForm(ana, targetOf(altForm, page), fields);
  expect(answer.status, roleText(answer.text, 'alert')).toBe(303);
}

describe('38. an upload that replaces the hero of a draft keeps its alternative text', () => {
  test('the draft hero given a text through hero.alt, then replaced by an upload: the new hero, the same text', async () => {
    const first = await upload(ana, seasonD, await plainPng(435, 255));
    expect(first.status, first.text.slice(0, 200)).toBe(303);
    expect(outcomeOf(first).done).toBe('hero.upload');
    await setHeroAlt(seasonD, 'Example volunteers painting a fence');
    const withAlt = await seasonRow(seasonD);
    expect(withAlt.state).toBe('draft');
    expect(JSON.stringify(withAlt.hero_alt)).toContain('Example volunteers painting a fence');

    const answer = await upload(ana, seasonD, await plainPng(425, 245));
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    expect(outcomeOf(answer).done).toBe('hero.upload');
    const after = await seasonRow(seasonD);
    expect(after.hero_asset_id).not.toBeNull();
    expect(after.hero_asset_id).not.toBe(withAlt.hero_asset_id);
    expect(after.hero_alt, 'the alternative text after the upload').toEqual(withAlt.hero_alt);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 27: hero.use reads the picture again under the lock of public use
// ---------------------------------------------------------------------------------------------------------

describe('27. a withdrawal that holds the lock of public use while hero.use waits for it: hero.stale', () => {
  /**
   * The picture is public and named by nothing in public use, so `hero.use` publishes nothing and goes
   * straight to its transaction. A withdrawal of the picture (`withdrawAsset`, its question asked by
   * `assetInPublicUse`, which takes the lock of public use alone) runs on a connection of the cluster's
   * superuser; between its question and its change it sends `hero.use` and waits until the service waits
   * for the lock (`lockPublicUseShared`). It then makes the picture private and commits, and the service
   * takes the lock and reads the picture.
   */
  test('the picture made private by the withdrawal is not set: ?error=hero.stale, the season as it was', async () => {
    const picture = await storedPicture(ana, SEASON_A, await plainPng(595, 365));
    await withClient(database.urls.admin, (client) =>
      publishAsset({ client, stores, id: picture }),
    );
    expect((await assetOf(picture)).visibility).toBe('public');
    expect(await inPublicUse(picture)).toBe(false);
    const before = await seasonRow(SEASON_A);
    const page = `${websitePage(SEASON_A)}&asset=${picture}`;
    const [form] = await heroUseForms(ana, SEASON_A, picture);
    if (form === undefined) throw new Error(`The page offers no hero.use for ${picture}`);

    let pending: Promise<Answer> | undefined;
    const withdrawn = await withClient(database.urls.admin, (client) =>
      withdrawAsset({
        client,
        stores,
        id: picture,
        inUse: async () => {
          const used = await assetInPublicUse(client, picture);
          pending = postForm(ana, targetOf(form, page), fieldsOf(form));
          // Kept from an unhandled rejection while the withdrawal waits: awaited after it commits.
          pending.catch(() => undefined);
          await untilWaiting();
          return used;
        },
      }),
    );
    expect(withdrawn.visibility).toBe('private');
    if (pending === undefined) throw new Error('hero.use was not sent');
    const answer = await pending;
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.path).toBe(websitePage(SEASON_A));
    expect(outcome.done, 'a refused hero.use said done').toBeNull();
    expect(outcome.error).toBe('hero.stale');
    expect(await seasonRow(SEASON_A)).toEqual(before);
    expect((await assetOf(picture)).visibility).toBe('private');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 35: the private preview reads under seasons.manage
// ---------------------------------------------------------------------------------------------------------

/**
 * Gives Sam the Coordinator's role in the scope of `season` only, granted by Ana, a System Admin of the
 * seed: written through the superuser's address, as the seed writes its assignments and the season editor's
 * browser test writes the one it gives Sam. Returns the assignment's id.
 */
async function grantSeasonCoordinator(season: string): Promise<string> {
  const id = randomUUID();
  await withClient(database.urls.admin, (client) =>
    client.query(
      `insert into role_assignment (id, person_id, role, scope_type, season_id, granted_by, reason, active)
       values ($1, $2, 'coordinator', 'season', $3, $4, $5, true)`,
      [id, SAM_PERSON, season, ANA_PERSON, 'Example: the hero preview of a draft'],
    ),
  );
  return id;
}

/** Gives Sam the Editor's role. Returns the assignment's id. */
async function grantEditor(): Promise<string> {
  const id = randomUUID();
  await withClient(database.urls.admin, (client) =>
    client.query(
      `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
       values ($1, $2, 'editor', 'org', $3, $4, true)`,
      [id, SAM_PERSON, ANA_PERSON, 'Example: the pictures of the site'],
    ),
  );
  return id;
}

/** Revokes the assignment `grantSeasonCoordinator` or `grantEditor` made, as a System Admin revokes one. */
async function revokeAssignment(id: string): Promise<void> {
  await withClient(database.urls.admin, (client) =>
    client.query(
      `update role_assignment set revoked_at = now(), revoked_by = $2
        where id = $1 and revoked_at is null`,
      [id, ANA_PERSON],
    ),
  );
}

describe('35. the private preview reads with seasons.manage: a Coordinator of the season only is served its hero', () => {
  /**
   * Sam holds the Coordinator's role in the scope of season A (the seed's assignment) and, for this test,
   * in the scope of draft D: seasons.manage for those seasons, and no permission in the organisation's
   * scope. The draft and its hero are private, so the preview of D's hero reads only what seasons.manage
   * for D lets Sam read.
   */
  test("Sam, a Coordinator of draft D, is answered 200 with the variant's bytes for D's hero", async () => {
    const stored = await upload(ana, seasonD, await plainPng(585, 355));
    expect(stored.status, stored.text.slice(0, 200)).toBe(303);
    expect(outcomeOf(stored).done).toBe('hero.upload');
    const after = await seasonRow(seasonD);
    expect(after.state).toBe('draft');
    const picture = after.hero_asset_id ?? '';
    expect(await processed(picture)).toBe('ready');
    const asset = await assetOf(picture);
    expect(asset.visibility).toBe('private');
    const [variant] = asset.variants;
    if (variant === undefined) throw new Error("D's hero has no variant");

    const assignment = await grantSeasonCoordinator(seasonD);
    try {
      const answer = await view(sam, previewOf(seasonD, picture, variant.width, variant.format));
      expect(answer.status).toBe(200);
      expect(headerOf(answer, 'cache-control')).toBe('private, no-store');
      expect(answer.body.length).toBe(variant.bytes);
    } finally {
      await revokeAssignment(assignment);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------
// Ruling 45: hero.use on a draft withdraws the hero it replaces when nothing else in public use names it
// ---------------------------------------------------------------------------------------------------------

/**
 * A ready image of Ana's, stored as the service stores an upload but written by the cluster's superuser,
 * so that it takes nothing from Ana's uploads in ten minutes. It is private.
 */
async function readyPicture(width: number, height: number, name: string): Promise<string> {
  const accepted = await withClient(database.urls.admin, async (client) =>
    acceptUpload({
      client,
      store: stores.private,
      body: await plainPng(width, height),
      kinds: ['image'],
      name,
      uploadedBy: ANA_PERSON,
    }),
  );
  expect(await processed(accepted.id)).toBe('ready');
  return accepted.id;
}

/**
 * Posts `hero.use` of `asset` to the hero route of `season` as Ana, at the season's current version: the
 * fields the page draws for it (`action=use`, `asset`, `expected`), posted by hand, since a season that is
 * not public draws no such form.
 */
async function useHeroPostedByHand(season: string, asset: string): Promise<Answer> {
  const { version } = await seasonRow(season);
  return postForm(ana, openingPost(season), [
    ['action', 'use'],
    ['asset', asset],
    ['expected', String(version)],
  ]);
}

describe('45. a hero.use posted by hand to a draft withdraws the public hero it replaces when nothing else uses it', () => {
  test("the draft's public hero, named by nothing in public use, replaced by another ready image: both private", async () => {
    const draft = await newSeason('Example Autumn Draft', 'example-autumn-draft');
    // The hero left public: published as an announced season's hero is, then named by the draft.
    const old = await readyPicture(415, 235, 'example-draft-public.png');
    await withClient(database.urls.admin, (client) => publishAsset({ client, stores, id: old }));
    const published = await assetOf(old);
    expect(published.visibility).toBe('public');
    const names = publicNames(published);
    expect(names.length).toBeGreaterThan(0);
    await withContext(adminPool, { actor: ANA_CONTEXT }, (client) =>
      client.query(
        'update season set hero_asset_id = $2, version = version + 1, updated_at = now() where id = $1',
        [draft, old],
      ),
    );
    const before = await seasonRow(draft);
    expect(before.state).toBe('draft');
    expect(before.hero_asset_id).toBe(old);
    expect(await inPublicUse(old), 'a draft is not public use').toBe(false);

    const picture = await readyPicture(405, 225, 'example-draft-new.png');
    expect((await assetOf(picture)).visibility).toBe('private');
    const answer = await useHeroPostedByHand(draft, picture);
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.path).toBe(websitePage(draft));
    expect(outcome.error).toBeNull();
    expect(outcome.done).toBe('hero.use');

    const after = await seasonRow(draft);
    expect(after.state).toBe('draft');
    expect(after.hero_asset_id).toBe(picture);
    expect(after.version).toBe(before.version + 1);
    expect((await assetOf(picture)).visibility, 'the new hero of a draft').toBe('private');
    expect((await assetOf(old)).visibility, 'the hero replaced').toBe('private');
    const files = await filesUnder(publicDir);
    for (const name of names) {
      expect(
        files.some((file) => file.endsWith(name)),
        `${name} left in the public store`,
      ).toBe(false);
    }
  });
});
