/**
 * Acceptance tests 34 and 35 of docs/slices/P1-04.md (part 2) with the lead's rulings on the upload, the
 * preview and the private files of pages (33, 34, 35, 41, 43 and 44). docs/slices/P1-23.md, section 4, puts the page
 * itself in the editor's frame in the place of the preview, and the upload form beside the fields of the part that is
 * open. With the cases ruling 52 asked for: a replaced picture's alternative text and decorative mark, and an image
 * deleted again when the draft changed between the route's first read and its save. Over HTTP against the built service,
 * on a migrated and seeded database of the file's own.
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
 * The drafts the tests start from are written by the cluster's superuser through the store of
 * `packages/content` (`openDraft`, `saveDraft`), as an editor's actions would write them: these tests are
 * about the upload, the page in its frame and the files route, not the editor's other actions. The upload forms are
 * read from the editor as drawn, and posted as a browser would post them.
 *
 * The service runs no worker: the file makes a picture's variants itself with `processAsset` of
 * `packages/media`, on the private store the service writes to, as the worker would. Every value is
 * invented.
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

import {
  newBlock,
  type Block,
  type PageKey,
  type Picture,
} from '../../../packages/content/src/blocks.ts';
import { discardDraft, openDraft, saveDraft } from '../../../packages/content/src/store.ts';
import { applyPath, IDENTITY_PATHS } from '../../../packages/core/src/identity.ts';
import { createPool, withClient } from '../../../packages/db/src/client.ts';
import { type ActorContext, withContext } from '../../../packages/db/src/context.ts';
import { SEED_PEOPLE, SEED_SEASONS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { type MessageKey, translator } from '../../../packages/i18n/src/index.ts';
import { getAsset, type MediaAsset, variantKey } from '../../../packages/media/src/assets.ts';
import { MAX_IMAGE_BYTES } from '../../../packages/media/src/kinds.ts';
import { processAsset } from '../../../packages/media/src/process.ts';
import { privateFileHeaders } from '../../../packages/media/src/serve.ts';
import { directoryStore, type MediaStores } from '../../../packages/media/src/store.ts';
import { acceptUpload } from '../../../packages/media/src/upload.ts';
import { createSeason, setHeroAsset } from '../../../packages/season/src/store.ts';
import { brokenPng, orientedJpeg, plainPng } from '../../../packages/media/test/support/images.ts';
import { createAuth } from '../src/session.ts';
import { loadSettings } from '../src/settings.ts';
import { UPLOAD_MAX_BYTES } from '../src/upload.ts';
import { utcText } from '../src/components/staff/words.ts';

const LONG_TIMEOUT = 180_000;

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

/** Invented credentials of this file. */
const APP_ID = 'page-files-app';
const APP_SECRET = 'page-files-app-secret-0001';
const READER_ID = 'page-files-reader';
const READER_SECRET = 'page-files-reader-secret-0001';
const MANAGEMENT_RESOURCE = 'https://id.example.org/api';
const SESSION_SECRET = 'an-invented-session-secret-of-the-page-files-test';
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

/** Ana's context for content.manage, with which the cluster's superuser writes a draft as she could. */
const ANA_CONTEXT: ActorContext = {
  person: ANA_PERSON,
  purpose: 'content.manage',
  permissions: ['content.manage'],
  regions: [],
  seasons: [],
  teams: [],
};

const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';
const t = translator('en');

/** The multipart boundary of every upload this file sends. */
const BOUNDARY = '----example-boundary-page-files';

/** The files route's pattern, the name of the route its log lines carry. */
const FILES_ROUTE = '/admin/pages/files/[asset]/[width].[format]';

/** An asset id no row has. */
const NO_ASSET = '3c9e1f7a-52b4-4d0e-8f61-7a2b9c4d5e60';

/**
 * The page the upload tests work on: the seed publishes no revision of it, so its draft is the file's own.
 * Its draft holds a hero without a picture and a story whose scenes have none.
 */
const UPLOAD_PAGE: PageKey = 'resources';
const UPLOAD_HERO = 'bfileshero1';
const UPLOAD_STORY = 'bfilesstry1';

/** The page whose draft the preview tests draw: a hero, a rich text and a people block, with pictures. */
const PREVIEW_PAGE: PageKey = 'about';
const PREVIEW_HERO = 'bpreviewhr1';
const PREVIEW_TEXT = 'bpreviewrt1';
const PREVIEW_PEOPLE = 'bpreviewpp1';

/** A page whose draft is discarded between the read of the editor and the upload. */
const DISCARD_PAGE: PageKey = 'terms';
const DISCARD_HERO = 'bdiscardhr1';

type Language = 'en' | 'ro' | 'es';
const LANGUAGES: readonly Language[] = ['en', 'ro', 'es'];

/** The words of the preview's draft in the three languages; each is found in its language only. */
const WORDS = {
  headline: {
    en: 'Example summer headline',
    ro: 'Titlu de vară exemplu',
    es: 'Titular de verano ejemplo',
  },
  sentence: {
    en: 'An example sentence of the hero.',
    ro: 'O propoziție exemplu a eroului.',
    es: 'Una frase de ejemplo del héroe.',
  },
  heroAlt: {
    en: 'Example children around a table',
    ro: 'Copii exemplu în jurul unei mese',
    es: 'Niños de ejemplo alrededor de una mesa',
  },
  body: {
    en: 'An example paragraph written in English.',
    ro: 'Un paragraf exemplu scris în română.',
    es: 'Un párrafo de ejemplo escrito en español.',
  },
  heading: { en: 'Example team', ro: 'Echipa exemplu', es: 'Equipo de ejemplo' },
  role: { en: 'Example leader', ro: 'Lider exemplu', es: 'Líder de ejemplo' },
  portraitAlt: {
    en: 'Portrait of Ion Example',
    ro: 'Portretul lui Ion Example',
    es: 'Retrato de Ion Example',
  },
} as const satisfies Record<string, Record<Language, string>>;

const PERSON_NAME = 'Ion Example';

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
        reply(200, { access_token: 'page-files-token', expires_in: 3600 });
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
    IDP_WEBHOOK_SIGNING_KEY: 'page-files-signing-key-0001',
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

/**
 * The forms of the markup, each with its controls as a browser associates them: the controls inside it
 * that name no other form, and every control of the page whose `form` attribute names its id. The editor
 * draws an upload form's file input and button inside the block's card, outside the form itself.
 */
function formsOf(markup: string): Form[] {
  const everywhere = controlsOf(markup);
  return [...markup.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map((match) => {
    const attributes = attributesOf(match[1] ?? '');
    const id = attributes.get('id');
    const inside = controlsOf(match[2] ?? '').filter((control) => !control.attributes.has('form'));
    const owned =
      id === undefined || id === ''
        ? []
        : everywhere.filter((control) => control.attributes.get('form') === id);
    return { attributes, controls: [...inside, ...owned] };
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

/** The `?error=` and `?done=` of a redirect, with its path and language. */
function outcomeOf(answer: Answer): {
  path: string;
  done: string | null;
  error: string | null;
  lang: string | null;
} {
  const location = new URL(headerOf(answer, 'location'), app.origin);
  return {
    path: location.pathname,
    done: location.searchParams.get('done'),
    error: location.searchParams.get('error'),
    lang: location.searchParams.get('lang'),
  };
}

// ---------------------------------------------------------------------------------------------------------
// The file's state
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;
let provider: FakeLogto;
let factors: Server;
let factorsOrigin: string;
let pool: pg.Pool;
/** A pool of the cluster's superuser, for the drafts the tests start from. */
let adminPool: pg.Pool;
let app: Instance;
let files: string;
let privateDir: string;
let publicDir: string;
let stores: MediaStores;
let ana: string;
let sam: string;

function editorPath(key: string): string {
  return `/website/${key}`;
}

/** The editor of `key` with the fields of `block` open. */
function partPath(key: string, block: string): string {
  return `${editorPath(key)}?part=${block}`;
}

function uploadPath(key: string): string {
  return `/admin/pages/${key}/upload`;
}

function view(cookie: string, path: string): Promise<Answer> {
  return send({ path, headers: { cookie } });
}

// ---------------------------------------------------------------------------------------------------------
// The database as the cluster's superuser reads it
// ---------------------------------------------------------------------------------------------------------

interface DraftRow {
  version: number;
  blocks: unknown;
}

/** The draft of a page as stored, or `null` without one. */
async function draftRow(key: PageKey): Promise<DraftRow | null> {
  return withClient(database.urls.admin, async (client) => {
    const result = await client.query<DraftRow>(
      `select r.version, r.blocks from page_revision r join page p on p.id = r.page_id
        where p.key = $1 and r.status = 'draft'`,
      [key],
    );
    return result.rows[0] ?? null;
  });
}

async function draftOf(key: PageKey): Promise<DraftRow> {
  const row = await draftRow(key);
  if (row === null) throw new Error(`The page ${key} has no draft`);
  return row;
}

/** The stored block of a draft with `key`. */
function blockIn(draft: DraftRow, key: string): Record<string, unknown> {
  const found = (draft.blocks as Record<string, unknown>[]).find((block) => block['key'] === key);
  if (found === undefined) throw new Error(`The draft holds no block ${key}`);
  return found;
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
      .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1))
      .sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** What a refused upload must leave as it was: the rows of `media_asset`, the private store, the draft. */
async function stateOf(
  key: PageKey,
): Promise<{ assets: string[]; files: string[]; draft: DraftRow | null }> {
  return {
    assets: await assetIds(),
    files: await filesUnder(privateDir),
    draft: await draftRow(key),
  };
}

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

/** Opens the draft of `key` if it has none and writes `blocks` into it, as Ana's editor would. */
async function writeDraft(key: PageKey, blocks: readonly Block[]): Promise<void> {
  await withContext(adminPool, { actor: ANA_CONTEXT }, async (client) => {
    const draft = await openDraft(client, { key, personId: ANA_PERSON });
    await saveDraft(client, { key, blocks, expected: draft.version, personId: ANA_PERSON });
  });
}

/**
 * Writes the picture the hero of the upload page's draft holds again with `marks` (its alternative text and
 * its decorative mark), as a save of the editor would, the other blocks as they are; returns the picture
 * written. Ruling 43 is about what a replacement keeps of these, so the tests write them before an upload.
 */
async function markHeroPicture(marks: Omit<Picture, 'asset'>): Promise<Picture> {
  const draft = await draftOf(UPLOAD_PAGE);
  const stored = blockIn(draft, UPLOAD_HERO)['picture'] as { asset?: unknown } | undefined;
  if (typeof stored?.asset !== 'string') {
    throw new Error('The hero of the upload page holds no picture to mark');
  }
  const picture: Picture = { asset: stored.asset, ...marks };
  await writeDraft(
    UPLOAD_PAGE,
    (draft.blocks as Block[]).map((block) =>
      block.key === UPLOAD_HERO && block.type === 'hero' ? { ...block, picture } : block,
    ),
  );
  const written = blockIn(await draftOf(UPLOAD_PAGE), UPLOAD_HERO)['picture'];
  expect(written, 'the marks written on the hero before the upload').toEqual(picture);
  return picture;
}

// ---------------------------------------------------------------------------------------------------------
// The upload form, read from the editor
// ---------------------------------------------------------------------------------------------------------

/**
 * The upload form of `block`'s picture, beside the fields of that part in the editor of `key` as `cookie`'s person sees
 * it, and the path it posts to. The file is chosen in the row of the picture, which names this form by `form`.
 */
async function uploadFormOf(
  cookie: string,
  key: PageKey,
  block: string,
  query = '',
): Promise<{ form: Form; path: string }> {
  const page = `${partPath(key, block)}${query}`;
  const drawn = await view(cookie, page);
  expect(drawn.status, `the read of ${page} before the upload`).toBe(200);
  const form = formsOf(drawn.text).find(
    (each) =>
      each.attributes.get('enctype')?.toLowerCase() === 'multipart/form-data' &&
      each.controls.some((control) => control.value === block),
  );
  if (form === undefined) {
    throw new Error(`The editor of ${key} has no upload form naming the block ${block}`);
  }
  const id = form.attributes.get('id') ?? '';
  const file = controlsOf(drawn.text).find(
    (each) => each.attributes.get('type') === 'file' && each.attributes.get('form') === id,
  );
  if (file !== undefined) form.controls.push(file);
  return { form, path: targetOf(form, page) };
}

/** The name of the form's file control. */
function fileFieldOf(form: Form): string {
  const control = form.controls.find((each) => each.attributes.get('type') === 'file');
  const name = control?.attributes.get('name');
  if (name === undefined) throw new Error('The upload form has no named file control');
  return name;
}

/** The control of an upload form that names the dotted path of the picture field (ruling 33). */
function pathControlOf(form: Form): Control {
  const control = form.controls.find(
    (each) =>
      each.tag === 'input' &&
      each.attributes.get('type') === 'hidden' &&
      each.attributes.get('name') !== 'expected' &&
      /^[a-z0-9_.]*picture[a-z0-9_.]*$/i.test(each.value),
  );
  if (control === undefined) {
    const shown = form.controls.map(
      (each) => `${each.attributes.get('name') ?? '(none)'}=${each.value}`,
    );
    throw new Error(`The upload form names no picture field: ${shown.join(', ')}`);
  }
  return control;
}

/** The form's fields with the control whose value is `from` set to `to`. */
function replaced(form: Form, from: string, to: string): [string, string][] {
  const control = form.controls.find((each) => each.value === from);
  const name = control?.attributes.get('name');
  if (name === undefined) throw new Error(`The upload form has no control with ${from}`);
  return fieldsOf(form).map(([field, value]): [string, string] =>
    field === name && value === from ? [field, to] : [field, value],
  );
}

/**
 * The form's fields with the field `expected` set to `version`, and without the mark of the part, which a save is held
 * to in the place of the version (docs/slices/P1-22.md, repair 31).
 */
function withExpected(
  fields: readonly [string, string][],
  version: number | string,
): [string, string][] {
  return fields
    .filter(([name]) => name !== 'base')
    .map(([name, value]): [string, string] =>
      name === 'expected' ? [name, String(version)] : [name, value],
    );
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

interface UploadFile {
  bytes: Buffer;
  name: string;
  type: string;
}

/**
 * Uploads `file` through the upload form of `block` in the editor of `key` opened with `query`, as
 * `cookie`'s person, with `change` applied to the form's fields first.
 */
async function upload(
  cookie: string,
  key: PageKey,
  block: string,
  file: UploadFile,
  options: {
    query?: string;
    change?: (form: Form, fields: [string, string][]) => [string, string][];
  } = {},
): Promise<Answer> {
  const { form, path } = await uploadFormOf(cookie, key, block, options.query ?? '');
  const fields =
    options.change === undefined ? fieldsOf(form) : options.change(form, fieldsOf(form));
  return postUpload(
    cookie,
    path,
    multipart(fields, {
      field: fileFieldOf(form),
      name: file.name,
      type: file.type,
      bytes: file.bytes,
    }),
  );
}

/** A GIF of one pixel: a picture of a type the platform does not take. */
const GIF = Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==', 'base64');

/** The first bytes of an HEIC file, as a phone writes one: an `ftyp` box of the brand `heic`. */
function heic(): Buffer {
  const box = Buffer.alloc(64);
  box.writeUInt32BE(24, 0);
  box.write('ftyp', 4, 'latin1');
  box.write('heic', 8, 'latin1');
  box.write('mif1', 16, 'latin1');
  box.write('heic', 20, 'latin1');
  return box;
}

/**
 * Expects a refused upload answered by a redirect to the editor of `key` with `?error=upload.<code>` (ruling
 * 33), whose page then says why in a live region.
 */
async function expectRefusedUpload(answer: Answer, key: PageKey, code: string): Promise<void> {
  expect(answer.status, answer.text.slice(0, 300)).toBe(303);
  const outcome = outcomeOf(answer);
  expect(outcome.path).toBe(editorPath(key));
  expect(outcome.done, 'a refused upload said done').toBeNull();
  expect(outcome.error).toBe(`upload.${code}`);
  const location = new URL(headerOf(answer, 'location'), app.origin);
  const followed = await view(ana, `${location.pathname}${location.search}`);
  expect(followed.status).toBe(200);
  expect(`${roleText(followed.text, 'status')} ${roleText(followed.text, 'alert')}`).toContain(
    t(`content.error.${code}` as MessageKey),
  );
}

/**
 * Gives Sam the Editor's role in the organisation, granted by Ana, written through the superuser's address
 * as the seed writes its assignments: a second person with content.manage, with a bucket of their own.
 */
async function grantEditor(): Promise<void> {
  await withClient(database.urls.admin, (client) =>
    client.query(
      `insert into role_assignment (id, person_id, role, scope_type, granted_by, reason, active)
       values ($1, $2, 'editor', 'org', $3, $4, true)`,
      [randomUUID(), SAM_PERSON, ANA_PERSON, 'Example: a second editor of pages'],
    ),
  );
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
  files = await mkdtemp(join(tmpdir(), 'page-files-'));
  privateDir = join(files, 'private');
  publicDir = join(files, 'public');
  await mkdir(privateDir, { recursive: true });
  await mkdir(publicDir, { recursive: true });
  stores = { private: directoryStore(privateDir), public: directoryStore(publicDir) };
  pool = createPool(database.urls.app, 2);
  adminPool = createPool(database.urls.admin, 2);
  await grantEditor();
  app = await startApp(await freePort());
  ana = await signIn(ANA_ACCOUNT);
  sam = await signIn(SAM_ACCOUNT);
  await writeDraft(UPLOAD_PAGE, [newBlock('hero', UPLOAD_HERO), newBlock('story', UPLOAD_STORY)]);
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
// 34. The cap, before the body is read
// ---------------------------------------------------------------------------------------------------------

/** The head of a post to the upload route of `key` as `cookie`'s person, with the headers given. */
function headOf(key: string, headers: Record<string, string>, cookie: string = ana): string {
  const { host } = new URL(app.origin);
  const lines = [
    `POST ${uploadPath(key)} HTTP/1.1`,
    `Host: ${host}`,
    `Cookie: ${cookie}`,
    `Origin: ${app.origin}`,
    `Accept-Language: ${BROWSER_LANGUAGE}`,
    `Content-Type: multipart/form-data; boundary=${BOUNDARY}`,
    ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
  ];
  return `${lines.join('\r\n')}\r\n\r\n`;
}

describe('34. the upload refuses a body without Content-Length or above the cap with 413, before reading it', () => {
  test('the editor posts its upload forms to the upload route of the page', async () => {
    const { path } = await uploadFormOf(ana, UPLOAD_PAGE, UPLOAD_HERO);
    expect(path.split('?')[0]).toBe(uploadPath(UPLOAD_PAGE));
  });

  test('a body without Content-Length (sent in chunks, never finished) is answered 413 at once', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const answer = await sendHeadOnly(
      headOf(UPLOAD_PAGE, { 'Transfer-Encoding': 'chunked' }),
      Buffer.from(`10\r\n--${BOUNDARY.slice(0, 14)}\r\n`, 'latin1'),
    );
    expect(answer, 'the service waited for a body that never ended').toBeDefined();
    expect(answer?.status).toBe(413);
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test('a Content-Length above the cap is answered 413 with only a few bytes of the body sent', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const answer = await sendHeadOnly(
      headOf(UPLOAD_PAGE, { 'Content-Length': String(UPLOAD_MAX_BYTES + 1) }),
      Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
    );
    expect(answer, 'the service waited for a body that never came').toBeDefined();
    expect(answer?.status).toBe(413);
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test('a Content-Length of the cap itself is not refused by the cap: the service waits for the body (control)', async () => {
    const answer = await sendHeadOnly(
      headOf(UPLOAD_PAGE, { 'Content-Length': String(UPLOAD_MAX_BYTES) }),
      Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
      2_000,
    );
    expect(answer?.status, 'the service answered before the body it was promised').toBeUndefined();
  });
});

describe('34. the cap comes before the bucket: an upload the cap refuses takes no token', () => {
  /**
   * Ana's bucket of uploads holds 30 when this test starts: no upload of hers came before it in this file,
   * and the file's later tests upload fewer than 30 pictures as Ana. Were each refusal to take a token, the
   * 31st refusal would find the bucket empty and be answered 429, and the upload after them too.
   */
  test('31 uploads above the cap are each 413 without Retry-After; then an upload within the cap is taken (303)', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    for (let count = 1; count <= 31; count += 1) {
      const answer = await sendHeadOnly(
        headOf(UPLOAD_PAGE, { 'Content-Length': String(UPLOAD_MAX_BYTES + 1) }),
        Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
      );
      expect(answer, `upload ${String(count)} above the cap waited for its body`).toBeDefined();
      expect(answer?.status, `upload ${String(count)} above the cap`).toBe(413);
      expect(answer?.head, `upload ${String(count)} above the cap`).not.toMatch(/^retry-after:/im);
    }
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);

    const within = await upload(ana, UPLOAD_PAGE, UPLOAD_HERO, {
      bytes: await orientedJpeg(),
      name: 'example-within.jpg',
      type: 'image/jpeg',
    });
    expect(within.status, `the upload within the cap: ${within.text.slice(0, 200)}`).toBe(303);
    expect(outcomeOf(within).done).toBe('upload');
  });
});

// docs/hardening.md, review H7, files: each upload held its whole body in memory, whatever the others held.
describe('H7. a large upload is read only while there is room for it, and its place is given back', () => {
  /** A picture with bytes after its end, so that the body is above 1 MiB. */
  async function largePicture(name: string): Promise<Answer> {
    const bytes = Buffer.alloc(2 * 1_048_576);
    (await orientedJpeg()).copy(bytes);
    return upload(ana, UPLOAD_PAGE, UPLOAD_HERO, { bytes, name, type: 'image/jpeg' });
  }

  test('503 with Retry-After beside another large one; after that connection broke it is taken, and so is the next', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const head = headOf(UPLOAD_PAGE, { 'Content-Length': String(UPLOAD_MAX_BYTES) });
    const start = Buffer.from(`--${BOUNDARY}\r\n`, 'latin1');
    const broken = sendHeadOnly(head, start, 4_000);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 1_500);
    });
    const beside = await sendHeadOnly(head, start);
    expect(beside?.status).toBe(503);
    expect(beside?.head).toMatch(/^retry-after: [1-9][0-9]*\r?$/im);
    // The first was never answered: its socket is closed from here, in the middle of its body.
    expect(await broken).toBeUndefined();
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);

    let taken = await largePicture('example-after-broken.jpg');
    for (let tries = 0; taken.status === 503 && tries < 3; tries += 1) {
      // The service hears of the closed socket a moment after it was closed.
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 1_000);
      });
      taken = await largePicture('example-after-broken.jpg');
    }
    expect(taken.status, taken.text.slice(0, 200)).toBe(303);
    expect(outcomeOf(taken).done).toBe('upload');

    // The one that was taken left no place behind either: its answer gave it back.
    const next = await largePicture('example-after-taken.jpg');
    expect(next.status, next.text.slice(0, 200)).toBe(303);
    expect(outcomeOf(next).done).toBe('upload');
  });
});

describe('33. statuses of the upload outside its redirect', () => {
  test('a file of MAX_IMAGE_BYTES + 1 bytes in a body within the cap is 413; nothing stored, the draft as it was', async () => {
    const jpeg = await orientedJpeg();
    const bytes = Buffer.alloc(MAX_IMAGE_BYTES + 1);
    jpeg.copy(bytes);
    const before = await stateOf(UPLOAD_PAGE);
    const { form, path } = await uploadFormOf(ana, UPLOAD_PAGE, UPLOAD_HERO);
    const body = multipart(fieldsOf(form), {
      field: fileFieldOf(form),
      name: 'example-large.jpg',
      type: 'image/jpeg',
      bytes,
    });
    expect(body.length, 'the body is within the cap').toBeLessThanOrEqual(UPLOAD_MAX_BYTES);
    const answer = await postUpload(ana, path, body);
    expect(answer.status, answer.text.slice(0, 200)).toBe(413);
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test('a body within the cap that is no multipart form (a boundary other than the one named) is 400 as plain text', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const { path } = await uploadFormOf(ana, UPLOAD_PAGE, UPLOAD_HERO);
    const other = '----example-boundary-not-named';
    const body = Buffer.from(
      `--${other}\r\nContent-Disposition: form-data; name="expected"\r\n\r\n1\r\n--${other}--\r\n`,
      'utf8',
    );
    const answer = await postUpload(ana, path, body);
    expect(answer.status, answer.text.slice(0, 200)).toBe(400);
    expect(headerOf(answer, 'content-type')).toContain('text/plain');
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test('44. a body of another media type than multipart/form-data is 415', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const answer = await send({
      method: 'POST',
      path: uploadPath(UPLOAD_PAGE),
      headers: {
        cookie: ana,
        origin: app.origin,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: Buffer.from(`block=${UPLOAD_HERO}&expected=1`, 'utf8'),
    });
    expect(answer.status, answer.text.slice(0, 200)).toBe(415);
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test('44. an upload to a key that names no page is 404 without a body and stored by no one, before the body is read', async () => {
    const early = await sendHeadOnly(
      headOf('no-such-page', { 'Content-Length': '4000' }),
      Buffer.from(`--${BOUNDARY}\r\n`, 'latin1'),
    );
    expect(early, 'the service waited for the body of an upload to no page').toBeDefined();
    expect(early?.status).toBe(404);

    const before = await stateOf(UPLOAD_PAGE);
    const { form } = await uploadFormOf(ana, UPLOAD_PAGE, UPLOAD_HERO);
    const answer = await postUpload(
      ana,
      uploadPath('no-such-page'),
      multipart(fieldsOf(form), {
        field: fileFieldOf(form),
        name: 'example.jpg',
        type: 'image/jpeg',
        bytes: await orientedJpeg(),
      }),
    );
    expect(answer.status).toBe(404);
    expect(answer.body.length, 'the body of the 404').toBe(0);
    expect(headerOf(answer, 'cache-control')).toBe('no-store');
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 34. The type: a GIF and an HEIC are refused, and nothing of them is stored
// ---------------------------------------------------------------------------------------------------------

describe('34. a GIF and an HEIC are refused with ?error=upload.type, and nothing of them is stored', () => {
  test.each([
    ['a GIF', { bytes: GIF, name: 'example.gif', type: 'image/gif' }],
    ['an HEIC', { bytes: heic(), name: 'example.heic', type: 'image/heic' }],
    ['an HEIC sent as a JPEG', { bytes: heic(), name: 'example.jpg', type: 'image/jpeg' }],
  ] as const)(
    '%s: 303 with ?error=upload.type; no row, no file, the draft as it was',
    async (_name, file) => {
      const before = await stateOf(UPLOAD_PAGE);
      const answer = await upload(ana, UPLOAD_PAGE, UPLOAD_HERO, {
        ...file,
        bytes: Buffer.from(file.bytes),
      });
      await expectRefusedUpload(answer, UPLOAD_PAGE, 'type');
      expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
    },
  );
});

// ---------------------------------------------------------------------------------------------------------
// 34. A JPEG is stored, the draft names it, and the editor shows it as processing until it is ready
// ---------------------------------------------------------------------------------------------------------

/** The JPEG of the next test, named by the hero of the upload page's draft. */
let storedJpeg: string;

/** The alternative text of the hero's picture typed before the next upload, in the three languages. */
const REPLACED_ALT = {
  en: 'Example volunteers painting a fence',
  ro: 'Voluntari exemplu vopsind un gard',
  es: 'Voluntarios de ejemplo pintando una valla',
} as const satisfies Record<Language, string>;

describe('34. a JPEG is stored, the draft names it, and the editor shows it as processing until its variants are made', () => {
  test('303 to the editor with done=upload; one new row, an image of Ana, pending and private; the hero names it', async () => {
    // The picture it replaces holds an alternative text typed in the three languages (ruling 43).
    const replaced = await markHeroPicture({ alt: REPLACED_ALT });
    const before = await stateOf(UPLOAD_PAGE);
    const draftBefore = await draftOf(UPLOAD_PAGE);
    const answer = await upload(ana, UPLOAD_PAGE, UPLOAD_HERO, {
      bytes: await orientedJpeg(),
      name: 'example-photo.jpg',
      type: 'image/jpeg',
    });
    expect(answer.status, roleText(answer.text, 'alert') || answer.text.slice(0, 300)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.path).toBe(editorPath(UPLOAD_PAGE));
    expect(outcome.done).toBe('upload');
    expect(outcome.error).toBeNull();

    const added = (await assetIds()).filter((id) => !before.assets.includes(id));
    expect(added, 'the rows the upload added').toHaveLength(1);
    storedJpeg = added[0] ?? '';
    const asset = await assetOf(storedJpeg);
    expect(asset.kind).toBe('image');
    expect(asset.contentType).toBe('image/jpeg');
    expect(asset.uploadedBy).toBe(ANA_PERSON);
    expect(asset.state).toBe('pending');
    expect(asset.visibility).toBe('private');
    expect(await filesUnder(publicDir), 'the public store').toEqual([]);

    const draft = await draftOf(UPLOAD_PAGE);
    expect(draft.version).toBe(draftBefore.version + 1);
    const hero = blockIn(draft, UPLOAD_HERO);
    const picture = hero['picture'] as { asset?: string; alt?: unknown } | undefined;
    expect(picture?.asset).toBe(storedJpeg);
    // Ruling 43: the alternative text of the picture it replaced stays, in its three languages.
    expect(picture?.asset).not.toBe(replaced.asset);
    expect(picture).toEqual({ asset: storedJpeg, alt: REPLACED_ALT });
    // The other block is as it was.
    expect(blockIn(draft, UPLOAD_STORY)).toEqual(blockIn(draftBefore, UPLOAD_STORY));

    const followed = await view(ana, `${editorPath(UPLOAD_PAGE)}?done=upload`);
    expect(followed.status).toBe(200);
    expect(roleText(followed.text, 'status')).toContain(t('content.done.upload'));
  });

  test('43. a replaced picture marked decorative keeps its mark and its alternative text', async () => {
    const replaced = await markHeroPicture({ alt: { en: '' }, decorative: true });
    const before = await assetIds();
    const answer = await upload(ana, UPLOAD_PAGE, UPLOAD_HERO, {
      bytes: await orientedJpeg(),
      name: 'example-decorative.jpg',
      type: 'image/jpeg',
    });
    expect(answer.status, answer.text.slice(0, 300)).toBe(303);
    expect(outcomeOf(answer).done).toBe('upload');
    const added = (await assetIds()).filter((id) => !before.includes(id));
    expect(added, 'the rows the upload added').toHaveLength(1);
    expect(added[0]).not.toBe(replaced.asset);
    const picture = blockIn(await draftOf(UPLOAD_PAGE), UPLOAD_HERO)['picture'];
    expect(picture).toEqual({ asset: added[0], alt: { en: '' }, decorative: true });
  });

  test('43. a field that had no picture gets an empty English alternative text', async () => {
    await writeDraft(UPLOAD_PAGE, [newBlock('hero', UPLOAD_HERO), newBlock('story', UPLOAD_STORY)]);
    const answer = await upload(ana, UPLOAD_PAGE, UPLOAD_HERO, {
      bytes: await orientedJpeg(),
      name: 'example-first.jpg',
      type: 'image/jpeg',
    });
    expect(answer.status, answer.text.slice(0, 300)).toBe(303);
    expect(outcomeOf(answer).done).toBe('upload');
    const hero = blockIn(await draftOf(UPLOAD_PAGE), UPLOAD_HERO);
    const picture = hero['picture'] as { asset?: string; alt?: unknown } | undefined;
    expect(picture?.alt).toEqual({ en: '' });
    storedJpeg = picture?.asset ?? '';
    expect((await assetOf(storedJpeg)).state).toBe('pending');
  });

  test('the editor draws the pending picture as processing, and no longer once the worker has made its variants', async () => {
    const pending = await view(ana, partPath(UPLOAD_PAGE, UPLOAD_HERO));
    expect(pending.status).toBe(200);
    expect(textOf(pending.text)).toContain(t('website.picture.pending'));

    expect(await processed(storedJpeg)).toBe('ready');
    const ready = await view(ana, partPath(UPLOAD_PAGE, UPLOAD_HERO));
    expect(ready.status).toBe(200);
    expect(textOf(ready.text)).not.toContain(t('website.picture.pending'));
    expect(textOf(ready.text)).not.toContain(t('website.picture.failed'));
  });

  test('a picture whose processing failed is drawn as failed, with the upload form of its field', async () => {
    const answer = await upload(ana, UPLOAD_PAGE, UPLOAD_HERO, {
      bytes: brokenPng(),
      name: 'example-broken.png',
      type: 'image/png',
    });
    expect(answer.status, answer.text.slice(0, 300)).toBe(303);
    expect(outcomeOf(answer).done).toBe('upload');
    const broken =
      (
        blockIn(await draftOf(UPLOAD_PAGE), UPLOAD_HERO)['picture'] as
          { asset?: string } | undefined
      )?.asset ?? '';
    expect(broken).not.toBe(storedJpeg);
    expect(await processed(broken)).toBe('failed');

    const drawn = await view(ana, partPath(UPLOAD_PAGE, UPLOAD_HERO));
    expect(drawn.status).toBe(200);
    expect(textOf(drawn.text)).toContain(t('website.picture.failed'));
    expect(textOf(drawn.text)).not.toContain(t('website.picture.pending'));
    // The upload form of the hero's picture is still drawn.
    await uploadFormOf(ana, UPLOAD_PAGE, UPLOAD_HERO);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 34 and ruling 33: an image stored for a field it could not be written to is deleted again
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
  throw new Error('No connection waited for the draft held');
}

/**
 * Raises the version of the draft of `key` in a transaction that holds its row, sends `request`, and
 * commits once a connection of the service waits for that row (as season-hero.integration.test.ts does for
 * a season). The route's first read of the draft (`draftAt`) sees the version before, since the raise is
 * not committed and a plain read does not wait; the image is then stored; the route's save takes the row
 * (`lockedDraft` of `saveDraft`), waits, and finds the version changed. `meanwhile` runs while the service
 * waits, and what it returns is given back as `seen`.
 */
async function changedWhileWaiting<T>(
  key: PageKey,
  request: () => Promise<Answer>,
  meanwhile: () => Promise<T>,
): Promise<{ answer: Answer; seen: T }> {
  const held = await withContext(adminPool, { actor: ANA_CONTEXT }, async (client) => {
    const raised = await client.query(
      `update page_revision r set version = r.version + 1, updated_at = now()
         from page p
        where p.id = r.page_id and p.key = $1 and r.status = 'draft'`,
      [key],
    );
    expect(raised.rowCount, `the draft of ${key} raised`).toBe(1);
    const pending = request();
    // Kept from an unhandled rejection while the transaction waits: the caller awaits it after the commit.
    pending.catch(() => undefined);
    await untilWaiting();
    return { pending, seen: await meanwhile() };
  });
  return { answer: await held.pending, seen: held.seen };
}

describe('33. an upload whose field could not be written is refused, and the stored image deleted again', () => {
  test('34. a stale expected: ?error=upload.stale; no row, no file, the draft as it was', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const version = (await draftOf(UPLOAD_PAGE)).version;
    expect(version).toBeGreaterThan(1);
    const answer = await upload(
      ana,
      UPLOAD_PAGE,
      UPLOAD_HERO,
      { bytes: await orientedJpeg(), name: 'example-stale.jpg', type: 'image/jpeg' },
      { change: (_form, fields) => withExpected(fields, version - 1) },
    );
    await expectRefusedUpload(answer, UPLOAD_PAGE, 'stale');
    expect(await stateOf(UPLOAD_PAGE), 'a row or a file of the refused picture was kept').toEqual(
      before,
    );
  });

  test("a draft changed between the route's first read and its save: ?error=upload.stale; the image stored for it deleted again", async () => {
    const { form, path } = await uploadFormOf(ana, UPLOAD_PAGE, UPLOAD_HERO);
    const body = multipart(fieldsOf(form), {
      field: fileFieldOf(form),
      name: 'example-raced.jpg',
      type: 'image/jpeg',
      bytes: await orientedJpeg(),
    });
    const before = await stateOf(UPLOAD_PAGE);
    if (before.draft === null) throw new Error('The upload page has no draft');
    const { answer, seen } = await changedWhileWaiting(
      UPLOAD_PAGE,
      () => postUpload(ana, path, body),
      async () => ({ assets: await assetIds(), files: await filesUnder(privateDir) }),
    );
    // The image was stored before the save waited, so its deletion is what leaves nothing of it.
    const stored = seen.assets.filter((id) => !before.assets.includes(id));
    expect(stored, 'the rows stored before the save waited').toHaveLength(1);
    expect(
      seen.files.filter((file) => !before.files.includes(file)),
      'the files stored before the save waited',
    ).not.toEqual([]);
    await expectRefusedUpload(answer, UPLOAD_PAGE, 'stale');
    const after = await stateOf(UPLOAD_PAGE);
    expect(after.assets, 'a row of the picture whose field was not written').toEqual(before.assets);
    expect(after.files, 'a file of the picture whose field was not written').toEqual(before.files);
    expect(after.draft?.version).toBe(before.draft.version + 1);
    expect(after.draft?.blocks).toEqual(before.draft.blocks);
  });

  test('a field that is no picture field of the block (the headline of the hero) is not_found; nothing kept', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const answer = await upload(
      ana,
      UPLOAD_PAGE,
      UPLOAD_HERO,
      { bytes: await orientedJpeg(), name: 'example-headline.jpg', type: 'image/jpeg' },
      { change: (form) => replaced(form, pathControlOf(form).value, 'headline') },
    );
    await expectRefusedUpload(answer, UPLOAD_PAGE, 'not_found');
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test("a picture field of another block type (a story scene's, named on the hero) is not_found; nothing kept", async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const answer = await upload(
      ana,
      UPLOAD_PAGE,
      UPLOAD_HERO,
      { bytes: await orientedJpeg(), name: 'example-scene.jpg', type: 'image/jpeg' },
      {
        change: (form) => {
          const path = pathControlOf(form).value;
          return replaced(form, path, `scenes.0.${path}`);
        },
      },
    );
    await expectRefusedUpload(answer, UPLOAD_PAGE, 'not_found');
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test("the hero's picture field named on the story block, which has no such field, is not_found; nothing kept", async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const answer = await upload(
      ana,
      UPLOAD_PAGE,
      UPLOAD_HERO,
      { bytes: await orientedJpeg(), name: 'example-story.jpg', type: 'image/jpeg' },
      { change: (form) => replaced(form, UPLOAD_HERO, UPLOAD_STORY) },
    );
    await expectRefusedUpload(answer, UPLOAD_PAGE, 'not_found');
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test('a block key the draft does not hold is not_found; nothing kept', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const answer = await upload(
      ana,
      UPLOAD_PAGE,
      UPLOAD_HERO,
      { bytes: await orientedJpeg(), name: 'example-absent.jpg', type: 'image/jpeg' },
      { change: (form) => replaced(form, UPLOAD_HERO, 'bnosuchblk1') },
    );
    await expectRefusedUpload(answer, UPLOAD_PAGE, 'not_found');
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test('a draft discarded between the read of the editor and the upload: ?error=upload.no_draft; nothing kept', async () => {
    await writeDraft(DISCARD_PAGE, [newBlock('hero', DISCARD_HERO)]);
    const { form, path } = await uploadFormOf(ana, DISCARD_PAGE, DISCARD_HERO);
    const { version } = await draftOf(DISCARD_PAGE);
    await withContext(adminPool, { actor: ANA_CONTEXT }, (client) =>
      discardDraft(client, { key: DISCARD_PAGE, expected: version }),
    );
    const before = await stateOf(DISCARD_PAGE);
    expect(before.draft).toBeNull();
    const answer = await postUpload(
      ana,
      path,
      multipart(fieldsOf(form), {
        field: fileFieldOf(form),
        name: 'example-discarded.jpg',
        type: 'image/jpeg',
        bytes: await orientedJpeg(),
      }),
    );
    await expectRefusedUpload(answer, DISCARD_PAGE, 'no_draft');
    expect(await stateOf(DISCARD_PAGE)).toEqual(before);
  });
});

describe('33. the redirects of the upload keep ?lang of the request', () => {
  test('an upload posted from the editor opened with ?lang=ro comes back with lang=ro', async () => {
    const answer = await upload(
      ana,
      UPLOAD_PAGE,
      UPLOAD_HERO,
      { bytes: await orientedJpeg(), name: 'example-ro.jpg', type: 'image/jpeg' },
      { query: '&lang=ro' },
    );
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.path).toBe(editorPath(UPLOAD_PAGE));
    expect(outcome.done).toBe('upload');
    expect(outcome.lang).toBe('ro');
  });

  test('a refused upload posted from the editor opened with ?lang=es comes back with lang=es', async () => {
    const answer = await upload(
      ana,
      UPLOAD_PAGE,
      UPLOAD_HERO,
      { bytes: GIF, name: 'example.gif', type: 'image/gif' },
      { query: '&lang=es' },
    );
    expect(answer.status, answer.text.slice(0, 200)).toBe(303);
    const outcome = outcomeOf(answer);
    expect(outcome.error).toBe('upload.type');
    expect(outcome.lang).toBe('es');
  });
});

describe('33. the 31st upload in ten minutes by one person is 429 with Retry-After', () => {
  test("Sam's 31st upload is 429 with Retry-After and stores nothing; Ana's next one is not refused", async () => {
    const started = Date.now();
    const { form, path } = await uploadFormOf(sam, UPLOAD_PAGE, UPLOAD_HERO);
    const jpeg = await orientedJpeg();
    for (let count = 1; count <= 30; count += 1) {
      const { version } = await draftOf(UPLOAD_PAGE);
      const answer = await postUpload(
        sam,
        path,
        multipart(withExpected(fieldsOf(form), version), {
          field: fileFieldOf(form),
          name: 'example-sam.jpg',
          type: 'image/jpeg',
          bytes: jpeg,
        }),
      );
      expect(answer.status, `Sam's upload ${String(count)}: ${answer.text.slice(0, 200)}`).toBe(
        303,
      );
      expect(outcomeOf(answer).done, `Sam's upload ${String(count)}`).toBe('upload');
    }
    const before = await stateOf(UPLOAD_PAGE);
    const refused = await postUpload(
      sam,
      path,
      multipart(withExpected(fieldsOf(form), (await draftOf(UPLOAD_PAGE)).version), {
        field: fileFieldOf(form),
        name: 'example-sam.jpg',
        type: 'image/jpeg',
        bytes: jpeg,
      }),
    );
    expect(
      Date.now() - started,
      'the 31 uploads took so long that the bucket could have refilled one',
    ).toBeLessThan(18_000);
    expect(refused.status).toBe(429);
    expect(headerOf(refused, 'retry-after')).toMatch(/^[1-9][0-9]*$/);
    expect(await stateOf(UPLOAD_PAGE), 'the 31st upload stored or changed something').toEqual(
      before,
    );

    const anas = await upload(ana, UPLOAD_PAGE, UPLOAD_HERO, {
      bytes: jpeg,
      name: 'example-ana.jpg',
      type: 'image/jpeg',
    });
    expect(anas.status, "Ana's upload after Sam's 31st").toBe(303);
    expect(outcomeOf(anas).done).toBe('upload');
  });
});

// ---------------------------------------------------------------------------------------------------------
// 35. The page in the editor's frame, in each language, with pictures from the private route
// ---------------------------------------------------------------------------------------------------------

/** The ready pictures of the draft that is drawn: the hero's and the portrait's. */
let heroPicture: string;
let portrait: string;

/** The page `key` as the editor's frame shows it in `lang`: its draft, or the version `revision` names. */
function canvasPath(key: string, revision: string, lang: string): string {
  const query = new URLSearchParams({
    text: lang,
    ...(revision === 'draft' ? {} : { version: revision }),
  });
  return `/admin/pages/${key}/canvas?${query.toString()}`;
}

function filePath(asset: string, width: number | string, format: string): string {
  return `/admin/pages/files/${asset}/${String(width)}.${format}`;
}

/** Every address a picture of the markup names: the `src` of each `<img>` and each `srcset` entry. */
function pictureAddresses(markup: string): string[] {
  const addresses: string[] = [];
  for (const match of markup.matchAll(/<(img|source)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attributes = attributesOf(match[2] ?? '');
    const src = attributes.get('src');
    if (src !== undefined && src !== '') addresses.push(src);
    const srcset = attributes.get('srcset');
    if (srcset !== undefined) {
      for (const entry of srcset.split(',')) {
        const [address] = entry.trim().split(/\s+/);
        if (address !== undefined && address !== '') addresses.push(address);
      }
    }
  }
  return addresses;
}

/** The `alt` of each `<img>` of the markup. */
function altsOf(markup: string): string[] {
  return [...markup.matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)].map(
    (match) => attributesOf(match[1] ?? '').get('alt') ?? '',
  );
}

const FILE_ADDRESS = /^\/admin\/pages\/files\/([0-9a-f-]{36})\/([0-9]+)\.([a-z]+)$/;

/** Expects a 200 of the files route with the variant's bytes and `privateFileHeaders`. */
async function expectServed(address: string, cookie: string = ana): Promise<void> {
  const match = FILE_ADDRESS.exec(new URL(address, app.origin).pathname);
  if (match === null) throw new Error(`${address} is not an address of the files route`);
  const [, id = '', widthText = '', format = ''] = match;
  const asset = await assetOf(id);
  const variant = asset.variants.find(
    (each) => each.width === Number(widthText) && each.format === format,
  );
  if (variant === undefined) throw new Error(`${address} names no variant of ${id}`);
  const answer = await view(cookie, address);
  expect(answer.status, address).toBe(200);
  const headers = privateFileHeaders(asset, { format: variant.format, width: variant.width });
  for (const [name, value] of Object.entries(headers)) {
    if (name === 'Content-Security-Policy') continue;
    expect(headerOf(answer, name), `${name} of ${address}`).toBe(value);
  }
  // A browser enforces every policy an answer carries: the file's policy must be one of them.
  const policies = headerOf(answer, 'content-security-policy').split(/,\s*/);
  expect(policies, `the policies of ${address}`).toContain(headers['Content-Security-Policy']);
  expect(answer.body.length, `the bytes of ${address}`).toBe(variant.bytes);
}

describe('35. the page in the frame shows the blocks of a draft in each language with pictures from the private route', () => {
  beforeAll(async () => {
    heroPicture = await readyPicture(1000, 600, 'example-hero.png');
    portrait = await readyPicture(400, 400, 'example-portrait.png');
    const blocks: Block[] = [
      {
        key: PREVIEW_HERO,
        type: 'hero',
        headline: { ...WORDS.headline },
        sentence: { ...WORDS.sentence },
        picture: { asset: heroPicture, alt: { ...WORDS.heroAlt } },
      },
      { key: PREVIEW_TEXT, type: 'rich_text', body: { ...WORDS.body } },
      {
        key: PREVIEW_PEOPLE,
        type: 'people',
        heading: { ...WORDS.heading },
        people: [
          {
            name: PERSON_NAME,
            role: { ...WORDS.role },
            picture: { asset: portrait, alt: { ...WORDS.portraitAlt } },
          },
        ],
      },
    ];
    await writeDraft(PREVIEW_PAGE, blocks);
  }, LONG_TIMEOUT);

  test.each(LANGUAGES)(
    'text=%s: 200, the blocks in that language and in no other',
    async (lang) => {
      const answer = await view(ana, canvasPath(PREVIEW_PAGE, 'draft', lang));
      expect(answer.status, answer.text.slice(0, 300)).toBe(200);
      expect(headerOf(answer, 'content-type')).toContain('text/html');
      const text = textOf(answer.text);
      for (const words of [WORDS.headline, WORDS.sentence, WORDS.body, WORDS.heading, WORDS.role]) {
        expect(text, `the ${lang} text of the draft`).toContain(words[lang]);
        for (const other of LANGUAGES.filter((each) => each !== lang)) {
          expect(text, `the ${other} text in the ${lang} page`).not.toContain(words[other]);
        }
      }
      expect(text).toContain(PERSON_NAME);
      expect(altsOf(answer.text)).toEqual(
        expect.arrayContaining([WORDS.heroAlt[lang], WORDS.portraitAlt[lang]]),
      );
    },
  );

  test.each(LANGUAGES)(
    'text=%s: every picture comes from the private route, both pictures of the draft drawn',
    async (lang) => {
      const answer = await view(ana, canvasPath(PREVIEW_PAGE, 'draft', lang));
      expect(answer.status).toBe(200);
      const addresses = pictureAddresses(answer.text);
      expect(addresses.length).toBeGreaterThan(0);
      const named = new Set<string>();
      for (const address of addresses) {
        const match = FILE_ADDRESS.exec(new URL(address, app.origin).pathname);
        expect(match, `${address} is not an address of the private route`).not.toBeNull();
        named.add(match?.[1] ?? '');
      }
      expect([...named].sort()).toEqual([heroPicture, portrait].sort());
    },
  );

  test('every address the page names is served by the files route with privateFileHeaders', async () => {
    const answer = await view(ana, canvasPath(PREVIEW_PAGE, 'draft', 'en'));
    const addresses = [...new Set(pictureAddresses(answer.text))];
    expect(addresses.length).toBeGreaterThan(1);
    for (const address of addresses) await expectServed(address);
  });

  test('every variant of the draft’s pictures is served, each with privateFileHeaders', async () => {
    for (const id of [heroPicture, portrait]) {
      const asset = await assetOf(id);
      expect(asset.variants.length).toBeGreaterThan(0);
      for (const variant of asset.variants) {
        await expectServed(filePath(id, variant.width, variant.format));
      }
    }
  });

  test('a version by its number: the seed’s revision 1 of home, in English and in Romanian', async () => {
    // Between two seasons the page opens with its own words.
    const english = await view(ana, `${canvasPath('home', '1', 'en')}&state=none`);
    expect(english.status, english.text.slice(0, 300)).toBe(200);
    expect(textOf(english.text)).toContain('A summer that stays with you.');
    const romanian = await view(ana, `${canvasPath('home', '1', 'ro')}&state=none`);
    expect(romanian.status).toBe(200);
    expect(textOf(romanian.text)).toContain('O vară care rămâne cu tine.');
    expect(textOf(romanian.text)).not.toContain('A summer that stays with you.');
  });
});

describe('35. the page in the frame refuses a version that does not exist and one out of form', () => {
  test('a revision that does not exist: 404', async () => {
    for (const [key, revision] of [
      ['home', '2'],
      ['home', '99'],
      [DISCARD_PAGE, '99'],
    ] as const) {
      const answer = await view(ana, canvasPath(key, revision, 'en'));
      expect(answer.status, `${key} version=${revision}`).toBe(404);
    }
  });

  test('a revision text out of form: 404', async () => {
    for (const revision of [
      'abc',
      '0',
      '-1',
      '1.0',
      '1e0',
      '+1',
      '0x1',
      ' 1',
      'DRAFT',
      'draft1',
      '99999999999999999999',
    ]) {
      const answer = await view(ana, canvasPath('home', revision, 'en'));
      expect(answer.status, `version=${JSON.stringify(revision)}`).toBe(404);
    }
  });

  test('a language that is not one of the three is as if none was named', async () => {
    for (const lang of ['fr', 'de', 'xx', 'english']) {
      const answer = await view(ana, canvasPath(PREVIEW_PAGE, 'draft', lang));
      expect(answer.status, `the draft with text=${lang}`).toBe(200);
      expect(textOf(answer.text), `the draft with text=${lang}`).toContain(WORDS.headline.en);
    }
  });

  test('30. a key that names no page: 404', async () => {
    const answer = await view(ana, canvasPath('no-such-page', 'draft', 'en'));
    expect(answer.status).toBe(404);
  });

  test('the controls of the refusals: the same addresses with a version that exists are 200', async () => {
    expect((await view(ana, canvasPath('home', '1', 'es'))).status).toBe(200);
    expect((await view(ana, canvasPath(PREVIEW_PAGE, 'draft', 'es'))).status).toBe(200);
  });
});

// ---------------------------------------------------------------------------------------------------------
// 35. The files route refuses what no page revision uses, and what was not made
// ---------------------------------------------------------------------------------------------------------

describe('35. the files route answers a picture of a page, of a season the reader sees, or of their own', () => {
  async function expectBare404(address: string, what: string, cookie = sam): Promise<void> {
    const answer = await view(cookie, address);
    expect(answer.status, what).toBe(404);
    expect(answer.body.length, `the body of the 404 of ${what}`).toBe(0);
  }

  /** The address of the smallest variant of a picture. */
  async function addressOf(id: string): Promise<string> {
    const [variant] = (await assetOf(id)).variants;
    if (variant === undefined) throw new Error('the picture has no variant');
    return filePath(id, variant.width, variant.format);
  }

  test('a ready picture nothing names: 404 without a body, but for whoever uploaded it', async () => {
    const unused = await readyPicture(700, 450, 'example-unused.png');
    const asset = await assetOf(unused);
    for (const variant of asset.variants) {
      const address = filePath(unused, variant.width, variant.format);
      await expectBare404(
        address,
        `${String(variant.width)}.${variant.format} of a picture no revision uses`,
      );
      // It waits like that for the opening of a season, and whoever sent it sees what they sent.
      await expectServed(address);
    }
  });

  test('a picture a draft stopped using is no longer served (with a control while it used it)', async () => {
    const dropped = await readyPicture(660, 420, 'example-dropped.png');
    const address = await addressOf(dropped);
    await writeDraft(DISCARD_PAGE, [
      {
        key: DISCARD_HERO,
        type: 'hero',
        headline: { en: 'Example dropped picture' },
        picture: { asset: dropped, alt: { en: 'An example picture' } },
      },
    ]);
    await expectServed(address, sam);
    await writeDraft(DISCARD_PAGE, [
      { key: DISCARD_HERO, type: 'hero', headline: { en: 'Example dropped picture' } },
    ]);
    await expectBare404(address, 'a picture the draft dropped');
  });

  test('the picture of a season is an Editor’s once visitors are told of it, and before that of whoever prepares it', async () => {
    const opening = await readyPicture(720, 430, 'example-opening.png');
    const address = await addressOf(opening);
    // Somebody else uploaded it: what each of the two gets here is not for having sent it.
    await withClient(database.urls.admin, (client) =>
      client.query('update media_asset set uploaded_by = null where id = $1', [opening]),
    );
    const seasons: ActorContext = {
      ...ANA_CONTEXT,
      purpose: 'seasons.manage',
      permissions: ['seasons.manage'],
    };
    const ofSeason = (season: string, asset: string | null, expected: number) =>
      withContext(adminPool, { actor: seasons }, (client) =>
        setHeroAsset(client, {
          season,
          asset,
          alt: asset === null ? null : { en: 'An example picture' },
          expected,
        }),
      );
    const draft = await withContext(adminPool, { actor: seasons }, (client) =>
      createSeason(client, {
        slug: 'example-not-told',
        name: { en: 'Example season nobody was told of' },
        kind: 'mission',
        timeZone: 'Europe/Madrid',
      }),
    );
    const held = await ofSeason(draft.id, opening, draft.version);
    await expectServed(address);
    await expectBare404(address, 'the picture of a season nobody was told of');
    await ofSeason(draft.id, null, held.version);

    const { rows } = await withClient(database.urls.admin, (client) =>
      client.query<{ id: string; version: number }>(
        'select id, version from season where featured',
      ),
    );
    const [shown] = rows;
    if (shown === undefined) throw new Error('The seed shows no season');
    const told = await ofSeason(shown.id, opening, shown.version);
    await expectServed(address, sam);
    await ofSeason(shown.id, null, told.version);
  });

  test('an id that names no asset, and a text that is no id: 404 without a body', async () => {
    await expectBare404(filePath(NO_ASSET, 320, 'webp'), 'an id of nothing', ana);
    await expectBare404(filePath('not-an-id', 320, 'webp'), 'a text that is no id');
  });

  test('a width or a format not made: 404 without a body', async () => {
    const asset = await assetOf(heroPicture);
    const widths = asset.variants.map((variant) => variant.width);
    expect(widths).toEqual(expect.arrayContaining([320, 640]));
    expect(widths).not.toContain(1920);
    for (const [width, format] of [
      [1920, 'webp'],
      [1920, 'avif'],
      [321, 'webp'],
      [0, 'webp'],
      ['0320', 'webp'],
      [320, 'png'],
      [320, 'jpg'],
      [320, 'gif'],
      [320, 'WEBP'],
      ['abc', 'webp'],
    ] as const) {
      await expectBare404(filePath(heroPicture, width, format), `${String(width)}.${format}`);
    }
  });

  test('a picture a draft uses that has no variants yet: 404 without a body', async () => {
    const pending = await withClient(database.urls.admin, async (client) =>
      acceptUpload({
        client,
        store: stores.private,
        body: await plainPng(500, 300),
        kinds: ['image'],
        name: 'example-pending.png',
        uploadedBy: ANA_PERSON,
      }),
    );
    await writeDraft(DISCARD_PAGE, [
      {
        key: DISCARD_HERO,
        type: 'hero',
        headline: { en: 'Example pending picture' },
        picture: { asset: pending.id, alt: { en: 'An example picture' } },
      },
    ]);
    expect((await assetOf(pending.id)).state).toBe('pending');
    await expectBare404(filePath(pending.id, 320, 'webp'), 'a pending picture');
  });

  test('a variant missing from the private store: 404 without a body', async () => {
    const asset = await assetOf(portrait);
    const [kept, gone] = asset.variants;
    if (kept === undefined || gone === undefined)
      throw new Error('the portrait has too few variants');
    await stores.private.delete(variantKey(portrait, gone.width, gone.format));
    await expectServed(filePath(portrait, kept.width, kept.format));
    await expectBare404(
      filePath(portrait, gone.width, gone.format),
      'a variant missing from the store',
    );
  });

  test("a read that fails is 500 without a body and stored by no one, logged by name and code without the driver's message", async () => {
    const [variant] = (await assetOf(heroPicture)).variants;
    if (variant === undefined) throw new Error('the hero has no variant');
    const address = filePath(heroPicture, variant.width, variant.format);
    await expectServed(address);
    const mark = app.output().length;
    // The rows of page_revision_media say which pictures a revision uses: with the table renamed, the
    // route's read fails in the driver with a message that names the table.
    await withClient(database.urls.admin, (client) =>
      client.query('alter table page_revision_media rename to page_revision_media_hidden'),
    );
    let answer: Answer;
    try {
      answer = await view(ana, address);
    } finally {
      await withClient(database.urls.admin, (client) =>
        client.query('alter table page_revision_media_hidden rename to page_revision_media'),
      );
    }
    expect(answer.status).toBe(500);
    expect(answer.body.length, 'the body of the 500').toBe(0);
    expect(headerOf(answer, 'cache-control')).toBe('no-store');

    const logged = await loggedSince(mark, (line) => line['level'] === 'error');
    expect(logged, `no error was logged:\n${app.output().slice(mark)}`).toBeDefined();
    expect(logged?.['code']).toBe('42P01');
    expect(logged?.['route']).toBe(FILES_ROUTE);
    const output = app.output().slice(mark);
    expect(output, "the driver's message").not.toContain('does not exist');
    expect(output, "the driver's message").not.toContain('relation "page_revision_media');

    await expectServed(address);
  });
});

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

// ---------------------------------------------------------------------------------------------------------
// Rules the mutation check of part 2 found no test to hold (private/work/mut/page-files-mutations.py)
// ---------------------------------------------------------------------------------------------------------

describe('the upload: the rules the mutation check found no test to hold', () => {
  test('44. 31 bodies of another media type are each 415 without taking a token; then an upload is taken (303)', async () => {
    // The route refuses another media type before the limit; readUploadForm refuses it too, but after the
    // limit took a token. Were the route's check gone, the 31st post would find the bucket empty (429).
    const before = await stateOf(UPLOAD_PAGE);
    for (let count = 1; count <= 31; count += 1) {
      const answer = await send({
        method: 'POST',
        path: uploadPath(UPLOAD_PAGE),
        headers: {
          cookie: ana,
          origin: app.origin,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: Buffer.from(`block=${UPLOAD_HERO}&expected=1`, 'utf8'),
      });
      expect(answer.status, `post ${String(count)} of another media type`).toBe(415);
      expect(headerOf(answer, 'retry-after'), `post ${String(count)}`).toBe('');
    }
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);

    const within = await upload(ana, UPLOAD_PAGE, UPLOAD_HERO, {
      bytes: await orientedJpeg(),
      name: 'example-after-415.jpg',
      type: 'image/jpeg',
    });
    expect(within.status, `the upload after them: ${within.text.slice(0, 200)}`).toBe(303);
    expect(outcomeOf(within).done).toBe('upload');
  });

  test('46. an expected that is no version is stale: ?error=upload.stale; nothing kept', async () => {
    const before = await stateOf(UPLOAD_PAGE);
    const answer = await upload(
      ana,
      UPLOAD_PAGE,
      UPLOAD_HERO,
      { bytes: await orientedJpeg(), name: 'example-no-version.jpg', type: 'image/jpeg' },
      {
        change: (_form, fields) => withExpected(fields, 'version-one'),
      },
    );
    await expectRefusedUpload(answer, UPLOAD_PAGE, 'stale');
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });

  test('47. a block posted twice is read by its first value: the picture goes into the first block named', async () => {
    const { form, path } = await uploadFormOf(ana, UPLOAD_PAGE, UPLOAD_HERO);
    const blockField = form.controls
      .find((control) => control.value === UPLOAD_HERO)
      ?.attributes.get('name');
    if (blockField === undefined) throw new Error('The upload form names no block');
    const assetsBefore = await assetIds();
    const draftBefore = await draftOf(UPLOAD_PAGE);
    // The story has no field `picture` of its own: read by its last value, the post would be not_found.
    const answer = await postUpload(
      ana,
      path,
      multipart([...fieldsOf(form), [blockField, UPLOAD_STORY]], {
        field: fileFieldOf(form),
        name: 'example-twice.jpg',
        type: 'image/jpeg',
        bytes: await orientedJpeg(),
      }),
    );
    expect(answer.status, answer.text.slice(0, 300)).toBe(303);
    expect(outcomeOf(answer).done).toBe('upload');
    const added = (await assetIds()).filter((id) => !assetsBefore.includes(id));
    expect(added, 'the rows the upload added').toHaveLength(1);
    const draft = await draftOf(UPLOAD_PAGE);
    expect((blockIn(draft, UPLOAD_HERO)['picture'] as { asset?: string } | undefined)?.asset).toBe(
      added[0],
    );
    expect(blockIn(draft, UPLOAD_STORY)).toEqual(blockIn(draftBefore, UPLOAD_STORY));
  });

  test('33. a field that is no picture field is refused before the image is stored: with media_asset out of reach, still not_found; nothing kept', async () => {
    // The route checks the field against the draft before it stores anything; the save's own check comes
    // after the store, and a store that cannot be reached would then fail first (upload.failed).
    const { form, path } = await uploadFormOf(ana, UPLOAD_PAGE, UPLOAD_HERO);
    const body = multipart(replaced(form, pathControlOf(form).value, 'headline'), {
      field: fileFieldOf(form),
      name: 'example-before-store.jpg',
      type: 'image/jpeg',
      bytes: await orientedJpeg(),
    });
    const before = await stateOf(UPLOAD_PAGE);
    await withClient(database.urls.admin, (client) =>
      client.query('alter table media_asset rename to media_asset_hidden'),
    );
    let answer: Answer;
    try {
      answer = await postUpload(ana, path, body);
    } finally {
      await withClient(database.urls.admin, (client) =>
        client.query('alter table media_asset_hidden rename to media_asset'),
      );
    }
    await expectRefusedUpload(answer, UPLOAD_PAGE, 'not_found');
    expect(await stateOf(UPLOAD_PAGE)).toEqual(before);
  });
});

/** The page whose draft the left-out block is read from. */
const BAND_PAGE: PageKey = 'mission';
const BAND_TEXT = 'bmissiontx1';
const BAND_LEFT_OUT = 'bmissionlo1';
/** The words of the block the editor names as left out: a rich text whose body is no text in three languages. */
const LEFT_OUT_WORDS = 'Example words of a block left out';

/** The page whose draft holds the season's variables and the apply action. */
const SEASON_PAGE: PageKey = 'privacy';
const SEASON_TEXT = 'bprivacytx1';
const SEASON_CALL = 'bprivacyca1';
const SEASON_SENTENCE = {
  en: 'Example words about {season.name}.',
  ro: 'Cuvinte exemplu despre {season.name}.',
  es: 'Palabras de ejemplo sobre {season.name}.',
} as const satisfies Record<Language, string>;
const CALL_LINE = {
  en: 'Example line to apply',
  ro: 'Rând exemplu de înscriere',
  es: 'Línea de ejemplo',
} as const satisfies Record<Language, string>;

const FEATURED = SEED_SEASONS.find((season) => season.featured);

/** The featured season's name in `lang`, or in English where the seed gives none in `lang`. */
function featuredName(lang: Language): string {
  const names: Partial<Record<string, string>> = FEATURED?.name ?? {};
  const name = names[lang] ?? names['en'];
  if (name === undefined) throw new Error('The featured season of the seed has no name');
  return name;
}

describe('the page in the frame: the rules the mutation check found no test to hold', () => {
  beforeAll(async () => {
    await writeDraft(BAND_PAGE, [
      {
        key: BAND_TEXT,
        type: 'rich_text',
        body: { en: 'Example words of the mission page.' },
      },
    ]);
    // A block stored before the library changed: its body is no text in three languages, so the draft is
    // read with it in `leftOut`. Written by the superuser, the version raised as every write raises it.
    await withClient(database.urls.admin, async (client) => {
      const changed = await client.query(
        `update page_revision r set blocks = r.blocks || $2::jsonb, version = r.version + 1,
                updated_at = now()
           from page p
          where p.id = r.page_id and p.key = $1 and r.status = 'draft'`,
        [
          BAND_PAGE,
          JSON.stringify([{ key: BAND_LEFT_OUT, type: 'rich_text', body: LEFT_OUT_WORDS }]),
        ],
      );
      expect(changed.rowCount, 'the left-out block written').toBe(1);
    });
    await writeDraft(SEASON_PAGE, [
      { key: SEASON_TEXT, type: 'rich_text', body: { ...SEASON_SENTENCE } },
      {
        key: SEASON_CALL,
        type: 'call_to_action',
        line: { ...CALL_LINE },
        action: { kind: 'apply' },
      },
    ]);
  }, LONG_TIMEOUT);

  test('34. over a version stands the page with the hour it was published at, and over the draft nothing', async () => {
    const at = new URLSearchParams({ show: 'versions', version: '1' }).toString();
    const { rows } = await withClient(database.urls.admin, (client) =>
      client.query<{ published_at: Date }>(
        `select r.published_at from page_revision r join page p on p.id = r.page_id
          where p.key = 'home' and r.number = 1`,
      ),
    );
    const [published] = rows;
    if (published === undefined) throw new Error('Home has no version 1');
    const said = t('website.band', {
      page: t('content.page.home'),
      date: utcText('en', published.published_at),
    });
    const version = await view(ana, `${editorPath('home')}?${at}`);
    expect(version.status).toBe(200);
    expect(textOf(version.text)).toContain(said);
    expect(textOf((await view(ana, editorPath('home'))).text)).not.toContain(said);
  });

  test('34. a block the draft holds out of form is named in the editor by its type and key, and not drawn', async () => {
    const answer = await view(ana, canvasPath(BAND_PAGE, 'draft', 'en'));
    expect(answer.status).toBe(200);
    expect(textOf(answer.text)).toContain('Example words of the mission page.');
    expect(textOf(answer.text)).not.toContain(LEFT_OUT_WORDS);
    const left = t('content.left.block', {
      type: t('content.type.rich_text'),
      key: BAND_LEFT_OUT,
    });
    const editor = await view(ana, editorPath(BAND_PAGE));
    expect(roleText(editor.text, 'status')).toContain(left);
    expect(textOf(editor.text)).not.toContain(LEFT_OUT_WORDS);
    // The control: a page that leaves nothing out names nothing.
    const whole = await view(ana, editorPath('about'));
    expect(textOf(whole.text)).not.toContain(t('content.left.notCarried'));
  });

  test("42. the featured season's variables are resolved in the language of the page", async () => {
    if (FEATURED === undefined) throw new Error('The seed features no season');
    for (const lang of LANGUAGES) {
      const answer = await view(ana, canvasPath(SEASON_PAGE, 'draft', lang));
      expect(answer.status, answer.text.slice(0, 300)).toBe(200);
      expect(textOf(answer.text), `the season's name in ${lang}`).toContain(
        SEASON_SENTENCE[lang].replace('{season.name}', featuredName(lang)),
      );
    }
  });

  /**
   * The last test of the file: it moves the featured season on from registration_open, which a season
   * never moves back to.
   */
  test('41. the apply action is drawn while the featured season takes applications, and not once it has moved on', async () => {
    if (FEATURED === undefined) throw new Error('The seed features no season');
    expect(FEATURED.state).toBe('registration_open');
    const apply = applyPath(FEATURED.slug);
    const applyLinks = (markup: string): string[] =>
      [...markup.matchAll(/<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a>/gi)]
        .filter((match) => attributesOf(match[1] ?? '').get('href') === apply)
        .map((match) => textOf(match[2] ?? ''));

    const open = await view(ana, canvasPath(SEASON_PAGE, 'draft', 'en'));
    expect(open.status).toBe(200);
    expect(applyLinks(open.text), 'the apply action while registration is open').toEqual([
      translator('en')('shell.apply'),
    ]);
    expect(textOf(open.text)).toContain(CALL_LINE.en);

    await withContext(
      adminPool,
      {
        actor: {
          ...ANA_CONTEXT,
          purpose: 'seasons.manage',
          permissions: ['seasons.manage'],
        },
      },
      async (client) => {
        const moved = await client.query(
          `update season set state = 'preparation', version = version + 1
            where id = $1 and state = 'registration_open'`,
          [FEATURED.id],
        );
        expect(moved.rowCount, 'the featured season moved to preparation').toBe(1);
      },
    );
    const closed = await view(ana, canvasPath(SEASON_PAGE, 'draft', 'en'));
    expect(closed.status).toBe(200);
    expect(applyLinks(closed.text), 'the apply action in preparation').toEqual([]);
    expect(textOf(closed.text)).not.toContain(CALL_LINE.en);
    // The draft is still drawn: its text with the season's name.
    expect(textOf(closed.text)).toContain(
      SEASON_SENTENCE.en.replace('{season.name}', featuredName('en')),
    );
  });
});
