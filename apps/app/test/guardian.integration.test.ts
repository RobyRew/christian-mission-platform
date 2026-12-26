/**
 * Acceptance test 28 of docs/slices/P1-12.md (part 2; decisions 22 and 23, ruling 19): the guardian's page
 * of `app`, `GET` and `POST /guardian/[token]`, over HTTP against the built service.
 *
 * The page is an Astro route, and the integration settings compile no `.astro` file, so the file starts the
 * build of `apps/app` (`node .`, as the end-to-end settings start it) on a migrated database of its own,
 * with a master key of its own, and asks it as a browser would. The build must be current: run
 * `npm run build -w @platform/app` before this file.
 *
 * Five instances of the service are started:
 * - `main`: the test's database and keys; the loopback address is trusted as a proxy, so that each test
 *   names a client of its own in `X-Forwarded-For` and the posts' bucket of one test does not reach another.
 * - `keyless`: the same database without the C3 keys: the page answers 503.
 * - `cut`: the C3 keys and a database address where a listener of the test counts each connection and
 *   closes it: the page answers 503 for a well-formed token, and a malformed token reaches no database.
 * - `foreign`: the same database and a master key of another id, under which no stored key is wrapped: the
 *   ring loads with no key of the guardian's kind active, and the page answers 503 (ruling 31).
 * - `wrong`: the same database and the master key's id with other bytes, which unwrap none of the stored
 *   keys: the ring does not load, and the page answers 503 (ruling 31).
 *
 * The requests are made by fixtures through the database's own functions (support.ts of packages/apply):
 * a minor's application sent, the guardian's details and a medical answer sealed, and a request issued
 * under `guardian-consent` for a token of the test's own. Every value is invented.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer, type Server, type Socket } from 'node:net';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { messageRef } from '../../../packages/apply/src/application.ts';
import { GUARDIAN_CONSENTS } from '../../../packages/apply/src/consents.ts';
import { newGuardianToken } from '../../../packages/apply/src/token.ts';
import {
  type World,
  adminCount,
  adminRow,
  adminRows,
  asApp,
  insertApplication,
  insertSealed,
  markSubmitted,
  newAddress,
  dayIn,
  insertDefinition,
  standardQuestions,
  ZONE,
  SEALED_TABLES,
  seedPerson,
  yearsBefore,
} from '../../../packages/apply/test/support.ts';
import { createKeys, KeyRing, loadMasterKey } from '../../../packages/db/src/c3/core.ts';
import { withClient } from '../../../packages/db/src/client.ts';
import type { Context } from '../../../packages/db/src/context.ts';
import { migratedDatabase } from '../../../packages/db/test/support/database.ts';
import { translator } from '../../../packages/i18n/src/index.ts';

const LONG_TIMEOUT = 120_000;

const GUARDIAN_CONSENT: Context = { system: 'guardian-consent' };

/** The route's pattern, which the log names in place of the address. */
const PATTERN = '/guardian/[token]';

/** The master key of this file: 32 random bytes, given to the service as its settings. */
const MASTER_KEY = randomBytes(32).toString('base64');
const MASTER_KEY_ID = 'app-guardian-test-1';

/** The language the browser asks for: never the request's, so that the page's language tells whose it is. */
const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';

/** The season's name in each language, in plain letters so that the page writes them as they are. */
const SEASON_NAME = {
  en: 'Example Summer Season',
  ro: 'Sezonul Exemplu de Vara',
  es: 'Temporada Ejemplo de Verano',
} as const;

/** The words of a 503 page in the browser's language (en): its title and its sentence (ruling 37). */
const UNAVAILABLE_WORDS = [
  translator('en')('guardian.unavailable.title'),
  translator('en')('guardian.unavailable.text'),
];

/** The plain values sealed for every application: none may reach a page or a log line. */
const GUARDIAN_NAME = 'Gabriela Exemplara';
const ALLERGY = 'An invented allergy to quince and lupin';

const APP_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

// ---------------------------------------------------------------------------------------------------------
// The service under test
// ---------------------------------------------------------------------------------------------------------

interface Instance {
  origin: string;
  child: ChildProcess;
  /** Everything the process wrote to standard output and error. */
  output: () => string;
}

/** A port nothing listens on at the moment of the call. */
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

/** The settings of `app` common to every instance, each with an invented value. */
function baseSettings(origin: string): Record<string, string> {
  return {
    APP_ORIGIN: origin,
    WEB_ORIGIN: 'https://www.example.org',
    ORG_NAME: 'Example Mission',
    APP_SESSION_SECRET: 'session-secret-of-the-guardian-test-0001',
    IDP_ENDPOINT: 'https://id.example.org',
    IDP_APP_ID: 'example-app-id',
    IDP_APP_SECRET: 'example-app-secret-0001',
    IDP_WEBHOOK_SIGNING_KEY: 'example-signing-key-0001',
    IDP_READER_APP_ID: 'example-reader-id',
    IDP_READER_APP_SECRET: 'example-reader-secret-0001',
    APP_TRUSTED_PROXIES: '127.0.0.1',
    APP_SIGNIN_ALLOWED_SUBS: '',
  };
}

/**
 * Starts the built service with `settings` and waits for its probe. The runner's database addresses and C3
 * keys are set empty first, so that the instance inherits none of them.
 */
async function startApp(settings: (origin: string) => Record<string, string>): Promise<Instance> {
  const port = await freePort();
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
    ...baseSettings(origin),
    ...settings(origin),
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
    if (child.exitCode !== null) {
      throw new Error(`app stopped at its start:\n${instance.output()}`);
    }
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
  // Nothing to stop for an instance that did not start or has stopped.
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

/**
 * One request to an instance through node:http, which sends the headers as given and adds no `Origin`;
 * redirects are not followed.
 */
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

let clients = 0;

/** A network address of its own for each post, from the range kept for documentation (RFC 5737). */
function newClient(): string {
  clients += 1;
  return `198.51.100.${String(clients)}`;
}

function pageOf(token: string): string {
  return `/guardian/${token}`;
}

/** A `GET` of the page for `token`. */
function view(instance: Instance, token: string): Promise<Answer> {
  return send(instance, { path: pageOf(token) });
}

/** A `POST` to the page for `token` from `client`, with the service's own origin unless told otherwise. */
function post(
  instance: Instance,
  token: string,
  body: URLSearchParams,
  options: { client?: string; origin?: string | null } = {},
): Promise<Answer> {
  const origin = options.origin === undefined ? instance.origin : options.origin;
  return send(instance, {
    method: 'POST',
    path: pageOf(token),
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-forwarded-for': options.client ?? newClient(),
      ...(origin === null ? {} : { origin }),
    },
    body: body.toString(),
  });
}

// ---------------------------------------------------------------------------------------------------------
// Reading a page: the document's language and the form the guardian posts
// ---------------------------------------------------------------------------------------------------------

function decodeEntities(text: string): string {
  return text
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&#x27;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const match of source.matchAll(pattern)) {
    const [, name, double, single, bare] = match;
    if (name === undefined) continue;
    attributes.set(name.toLowerCase(), decodeEntities(double ?? single ?? bare ?? ''));
  }
  return attributes;
}

/** The `lang` of the document's root element. */
function languageOf(html: string): string | undefined {
  const match = /<html\b([^>]*)>/i.exec(html);
  if (match?.[1] === undefined) return undefined;
  return attributesOf(match[1]).get('lang');
}

interface Control {
  tag: 'input' | 'button';
  type: string;
  name: string;
  value: string;
}

/** The controls of the page's one form that posts. */
function postedForm(html: string): Control[] {
  const forms = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].filter(
    (match) => (attributesOf(match[1] ?? '').get('method') ?? '').toLowerCase() === 'post',
  );
  expect(forms, 'the page holds one form that posts').toHaveLength(1);
  const inner = forms[0]?.[2] ?? '';
  const controls: Control[] = [];
  for (const match of inner.matchAll(/<(input|button)\b([^>]*)>/gi)) {
    const tag = (match[1] ?? '').toLowerCase() === 'button' ? 'button' : 'input';
    const attributes = attributesOf(match[2] ?? '');
    const name = attributes.get('name');
    if (name === undefined || name === '') continue;
    const type = (attributes.get('type') ?? (tag === 'button' ? 'submit' : 'text')).toLowerCase();
    controls.push({ tag, type, name, value: attributes.get('value') ?? 'on' });
  }
  return controls;
}

/** The four answers of the page, each named by a word of its field's name. */
const ANSWER_WORDS = ['processing', 'rules', 'photo', 'chat'] as const;
type AnswerWord = (typeof ANSWER_WORDS)[number];

const YES = /^(yes|true|1|on|given|da|si)$/i;
const NO = /^(no|false|0|off|not_given|nu)$/i;

/**
 * The body a browser posts from the page's form: the hidden fields as they are, each of the four answers as
 * `answers` gives it (a checkbox sent when yes; of a pair of radio buttons the yes or the no), and the
 * button to give consent or the one to decline (the one whose name or value says decline).
 */
function bodyFrom(
  html: string,
  choice: 'give' | 'decline',
  answers: Readonly<Record<AnswerWord, boolean>>,
): URLSearchParams {
  const controls = postedForm(html);
  const body = new URLSearchParams();
  for (const control of controls.filter((each) => each.type === 'hidden')) {
    body.append(control.name, control.value);
  }
  for (const word of ANSWER_WORDS) {
    const own = controls.filter(
      (control) =>
        control.tag === 'input' &&
        (control.type === 'checkbox' || control.type === 'radio') &&
        control.name.toLowerCase().includes(word),
    );
    expect(own.length, `the form has an answer named for ${word}`).toBeGreaterThan(0);
    const wanted = answers[word];
    const checkbox = own.find((control) => control.type === 'checkbox');
    if (checkbox !== undefined) {
      if (wanted) body.append(checkbox.name, checkbox.value);
      continue;
    }
    const radio = own.find((control) => (wanted ? YES : NO).test(control.value));
    expect(radio, `the answer ${word} has a ${wanted ? 'yes' : 'no'} button`).toBeDefined();
    if (radio !== undefined) body.append(radio.name, radio.value);
  }
  const buttons = controls.filter(
    (control) => control.tag === 'button' || control.type === 'submit',
  );
  const declines = (control: Control): boolean =>
    /declin/i.test(`${control.name} ${control.value}`);
  const button =
    choice === 'decline' ? buttons.find(declines) : buttons.find((control) => !declines(control));
  expect(button, `the form has a button to ${choice}`).toBeDefined();
  if (button !== undefined) body.append(button.name, button.value);
  return body;
}

/** A body with the four answers given and photographs refused: what a guardian posts most often. */
const GIVEN = { processing: true, rules: true, photo: false, chat: true } as const;

/** The 410 page with the token written in it replaced, so that pages for different links compare. */
function unusable(answer: Answer, token: string): string {
  expect(answer.status).toBe(410);
  return answer.body.replaceAll(token, '<token>');
}

/** The page an unknown token of the right form gets: the one every unusable link is compared with. */
async function referencePage(): Promise<string> {
  const token = unknownToken();
  return unusable(await view(running(main), token), token);
}

// ---------------------------------------------------------------------------------------------------------
// The database
// ---------------------------------------------------------------------------------------------------------

let world: World;
let season: { id: string; startsOn: string; definition: string };
let main: Instance | undefined;
let keyless: Instance | undefined;
let cut: Instance | undefined;
let foreign: Instance | undefined;
let wrong: Instance | undefined;
let listener: Server | undefined;
let connections = 0;
/** Every token this file presents, so that the logs can be searched for each. */
const tokens: string[] = [];
/** Every guardian's address sealed by this file. */
const guardianAddresses: string[] = [];

/** The running instance; fails the test when it did not start. */
function running(instance: Instance | undefined): Instance {
  if (instance === undefined) throw new Error('the instance did not start');
  return instance;
}

beforeAll(async () => {
  if (!existsSync(new URL('../dist/server.mjs', import.meta.url))) {
    throw new Error('apps/app is not built: run npm run build -w @platform/app before this file');
  }
  const database = await migratedDatabase();
  const master = loadMasterKey({ C3_MASTER_KEY: MASTER_KEY, C3_MASTER_KEY_ID: MASTER_KEY_ID });
  await withClient(database.urls.migrator, (client) => createKeys(client, master));
  const ring = await withClient(database.urls.app, (client) => KeyRing.load(client, master));
  world = { database, master, ring, secret: randomBytes(32), staff: '' };
  world.staff = await seedPerson(world, { givenName: 'Staff', source: 'staff' });
  season = await namedSeason();

  listener = createServer((socket: Socket) => {
    connections += 1;
    socket.destroy();
  });
  const cutListener = listener;
  await new Promise<void>((resolve) => {
    cutListener.listen(0, '127.0.0.1', resolve);
  });
  const cutAddress = cutListener.address();
  if (cutAddress === null || typeof cutAddress === 'string') throw new Error('no listener');

  const keys = { C3_MASTER_KEY: MASTER_KEY, C3_MASTER_KEY_ID: MASTER_KEY_ID };
  // Other bytes than the master key's: 32 random bytes are never the same 32 twice.
  const otherBytes = randomBytes(32).toString('base64');
  [main, keyless, cut, foreign, wrong] = await Promise.all([
    startApp(() => ({ ...keys, DATABASE_APP_URL: database.urls.app })),
    startApp(() => ({ DATABASE_APP_URL: database.urls.app })),
    startApp(() => ({
      ...keys,
      DATABASE_APP_URL: `postgres://app_rw:not-a-real-password@127.0.0.1:${String(cutAddress.port)}/nowhere`,
    })),
    startApp(() => ({
      C3_MASTER_KEY: otherBytes,
      C3_MASTER_KEY_ID: `${MASTER_KEY_ID}-other`,
      DATABASE_APP_URL: database.urls.app,
    })),
    startApp(() => ({
      C3_MASTER_KEY: otherBytes,
      C3_MASTER_KEY_ID: MASTER_KEY_ID,
      DATABASE_APP_URL: database.urls.app,
    })),
  ]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await Promise.all([
    stopApp(main),
    stopApp(keyless),
    stopApp(cut),
    stopApp(foreign),
    stopApp(wrong),
  ]);
  const open = listener;
  if (open !== undefined) {
    await new Promise<void>((resolve) => {
      open.close(() => {
        resolve();
      });
    });
  }
  await world.database.drop();
}, LONG_TIMEOUT);

/**
 * A season taking applications, named in the three languages, with version 1 of the standard questions
 * published: put in as support.ts's `seedSeason` puts one in, since the database refuses a change of a
 * season's name outside a context.
 */
async function namedSeason(): Promise<{ id: string; startsOn: string; definition: string }> {
  const startsOn = await dayIn(world, ZONE, 60);
  const row = await adminRow<{ id: string }>(
    world,
    `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                         starts_on, ends_on)
     values ($1, $2::jsonb, 'mission', $3, 'registration_open', $4::date, $5::date, $6::date, $6::date + 10)
     returning id`,
    [
      `example-${randomBytes(6).toString('hex')}`,
      JSON.stringify(SEASON_NAME),
      ZONE,
      await dayIn(world, ZONE, -10),
      await dayIn(world, ZONE, 10),
      startsOn,
    ],
  );
  const definition = await insertDefinition(world, row.id, 1, standardQuestions());
  return { id: row.id, startsOn, definition };
}

interface Minor {
  person: string;
  application: string;
  givenName: string;
  guardianEmail: string;
}

let minors = 0;

/**
 * A person of 15 on the season's first day whose application is sent, with the guardian's details and a
 * medical answer sealed, as the applicant's steps write them. The person's own language is `personLocale`.
 */
async function minorApplication(personLocale: 'en' | 'ro' | 'es' = 'ro'): Promise<Minor> {
  minors += 1;
  const givenName = `Ilinca${'abcdefghijklmnopqrstuvwxyz'.charAt(minors % 26).toUpperCase()}`;
  const person = await seedPerson(world, {
    givenName,
    email: newAddress('applicant'),
    locale: personLocale,
  });
  const birthDate = await yearsBefore(world, season.startsOn, 15);
  const application = await insertApplication(world, {
    season: season.id,
    person,
    definition: season.definition,
    core: { givenName, familyName: 'Example', birthDate },
  });
  await markSubmitted(world, application);
  expect(
    await adminRow<{ minor: boolean; status: string }>(
      world,
      'select minor, status from application where id = $1',
      [application],
    ),
  ).toEqual({ minor: true, status: 'submitted' });
  const guardianEmail = newAddress('guardian');
  guardianAddresses.push(guardianEmail);
  await insertSealed(
    world,
    SEALED_TABLES.guardian,
    application,
    { name: GUARDIAN_NAME, relationship: 'parent', email: guardianEmail, locale: 'es' },
    { part: 'details', complete: true },
  );
  await insertSealed(
    world,
    SEALED_TABLES.medical,
    application,
    { hasNeeds: true, needs: '', allergies: ALLERGY, diet: '' },
    { complete: true },
  );
  return { person, application, givenName, guardianEmail };
}

/** A request issued under `guardian-consent` for a new token in `locale`; returns the token. */
async function issue(minor: Minor, locale: 'en' | 'ro' | 'es'): Promise<string> {
  const { token, hash } = newGuardianToken();
  tokens.push(token);
  const row = await asApp(world, GUARDIAN_CONSENT, async (client) => {
    const result = await client.query<{ answer: string }>(
      'select guardian_request_issue($1::uuid, $2::uuid, $3::bytea, $4) as answer',
      [minor.application, minor.person, Buffer.from(hash), locale],
    );
    return result.rows[0];
  });
  expect(row?.answer).toBe('issued');
  return token;
}

/** A token of the right form that no request holds. */
function unknownToken(): string {
  const { token } = newGuardianToken();
  tokens.push(token);
  return token;
}

interface RequestRow {
  locale: string;
  used: boolean;
  superseded: boolean;
  outcome: string | null;
}

async function requestsOf(application: string): Promise<RequestRow[]> {
  return adminRows<RequestRow & Record<string, unknown>>(
    world,
    `select locale, used_at is not null as used, superseded_at is not null as superseded, outcome
       from guardian_consent_request where application_id = $1 order by created_at`,
    [application],
  );
}

interface ConsentRow {
  kind: string;
  given: boolean;
  given_by: string;
  recorded_by: string | null;
  text_ref: string;
  locale: string;
}

async function consentsOf(application: string): Promise<ConsentRow[]> {
  return adminRows<ConsentRow & Record<string, unknown>>(
    world,
    `select kind, given, given_by, recorded_by::text as recorded_by, text_ref, locale
       from consent where application_id = $1 order by kind`,
    [application],
  );
}

function evidenceCount(application: string): Promise<number> {
  return adminCount(
    world,
    `select count(*) as n from application_guardian where application_id = $1 and part = 'evidence'`,
    [application],
  );
}

/** A 503 page: the words of `guardian.unavailable` in English, no form and nothing of the applicant. */
function expectUnavailable(answer: Answer, minor: Minor): void {
  expect(answer.status).toBe(503);
  const text = decodeEntities(answer.body);
  for (const words of UNAVAILABLE_WORDS) expect(text).toContain(words);
  expect(answer.body).not.toMatch(/<form\b/i);
  expect(answer.body).not.toContain(minor.givenName);
  expect(answer.body).not.toContain(SEASON_NAME.es);
}

/** Nothing of a guardian's answer is written for the application, and its one request is live. */
async function expectUntouched(application: string): Promise<void> {
  expect(await consentsOf(application)).toEqual([]);
  expect(await evidenceCount(application)).toBe(0);
  const requests = await requestsOf(application);
  expect(requests.filter((row) => !row.used && !row.superseded)).toHaveLength(1);
}

// ---------------------------------------------------------------------------------------------------------
// The tests
// ---------------------------------------------------------------------------------------------------------

describe('28: the guardian page of app over a migrated database', () => {
  test(
    "28: GET of an issued token answers 200, no-store, with the given name and the season's name in the request's language, no sealed value, and changes nothing",
    async () => {
      const minor = await minorApplication('ro');
      const token = await issue(minor, 'es');

      const answer = await view(running(main), token);

      expect(answer.status).toBe(200);
      expect(headerOf(answer, 'cache-control')).toContain('no-store');
      expect(answer.body).toContain(minor.givenName);
      expect(answer.body).toContain(SEASON_NAME.es);
      // The page is drawn in the request's language: not the browser's (en), not the applicant's (ro).
      expect(languageOf(answer.body)).toBe('es');
      expect(answer.body).not.toContain(SEASON_NAME.en);
      expect(answer.body).not.toContain(SEASON_NAME.ro);
      // No sealed value: the guardian's details and the applicant's medical answer stay sealed.
      expect(answer.body).not.toContain(GUARDIAN_NAME);
      expect(answer.body).not.toContain(minor.guardianEmail);
      expect(answer.body).not.toContain(ALLERGY);
      // The page loads no script.
      expect(answer.body).not.toMatch(/<script\b/i);
      // The days of the season, read beside the request, which names it alone.
      expect(answer.body).toMatch(/<dl\b[^>]*>[\s\S]*\b20\d\d\b[\s\S]*<\/dl>/);
      // The four answers and the two buttons are in the form.
      expect(bodyFrom(answer.body, 'give', GIVEN).toString()).not.toBe('');

      // A GET changes nothing: the request is live and no consent is written.
      await expectUntouched(minor.application);
      expect(await requestsOf(minor.application)).toEqual([
        { locale: 'es', used: false, superseded: false, outcome: null },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    "the season's facts are the ones of the season to come when an earlier one had its name, and none while two have it",
    async () => {
      const token = await issue(await minorApplication('ro'), 'es');
      const facts = async (): Promise<boolean> =>
        /<dl\b/.test((await view(running(main), token)).body);
      const named: string[] = [];
      const another = async (state: string): Promise<void> => {
        const { id } = await adminRow<{ id: string }>(
          world,
          `insert into season (slug, name, kind, time_zone, state, registration_opens_on, registration_closes_on,
                               starts_on, ends_on)
           values ($1, $2::jsonb, 'mission', $3, $4, '2020-05-01', '2020-06-01', '2020-07-01', '2020-07-10')
           returning id`,
          [`example-${randomBytes(6).toString('hex')}`, JSON.stringify(SEASON_NAME), ZONE, state],
        );
        named.push(id);
      };
      try {
        await another('thanks');
        await another('archived');
        expect(await facts()).toBe(true);
        await another('announced');
        expect(await facts()).toBe(false);
      } finally {
        await adminRows(world, `delete from season where id = any ($1::uuid[]) returning id`, [
          named,
        ]);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    "28, ruling 19: the page of a request in ro is drawn in ro whatever the browser and the applicant's language",
    async () => {
      const minor = await minorApplication('en');
      const token = await issue(minor, 'ro');

      const answer = await view(running(main), token);

      expect(answer.status).toBe(200);
      expect(languageOf(answer.body)).toBe('ro');
      expect(answer.body).toContain(SEASON_NAME.ro);
      expect(answer.body).toContain(minor.givenName);
      expect(answer.body).not.toContain(SEASON_NAME.es);
    },
    LONG_TIMEOUT,
  );

  test(
    "28: a POST with the four answers stores four consent rows given by the guardian in the request's language and marks the request used; a second POST gets the unusable-link page, and a GET what the link still says",
    async () => {
      const minor = await minorApplication('ro');
      const token = await issue(minor, 'es');
      const page = await view(running(main), token);
      expect(page.status).toBe(200);
      const body = bodyFrom(page.body, 'give', GIVEN);

      const first = await post(running(main), token, body);

      expect([200, 303]).toContain(first.status);
      expect(first.body).not.toContain(GUARDIAN_NAME);
      expect(first.body).not.toContain(minor.guardianEmail);
      const rows = await consentsOf(minor.application);
      expect(rows.map((row) => row.kind)).toEqual([...GUARDIAN_CONSENTS].sort());
      const expected: Record<string, boolean> = {
        guardian_processing: true,
        guardian_rules: true,
        guardian_photo: false,
        guardian_chat: true,
      };
      for (const row of rows) {
        expect(row.given, row.kind).toBe(expected[row.kind]);
        expect(row.given_by, row.kind).toBe('guardian');
        expect(row.recorded_by, row.kind).toBeNull();
        expect(row.locale, row.kind).toBe('es');
        // The text named is the one shown, in the request's language (ruling 19).
        expect(row.text_ref, row.kind).toBe(
          messageRef(row.kind as (typeof GUARDIAN_CONSENTS)[number], 'es'),
        );
      }
      // The positive control of the references: the words differ between the languages.
      expect(messageRef('guardian_processing', 'es')).not.toBe(
        messageRef('guardian_processing', 'en'),
      );
      expect(await requestsOf(minor.application)).toEqual([
        { locale: 'es', used: true, superseded: false, outcome: 'given' },
      ]);
      expect(await evidenceCount(minor.application)).toBe(1);
      expect(
        await adminCount(
          world,
          `select count(*) as n from application_event
            where application_id = $1 and kind = 'guardian_consented'`,
          [minor.application],
        ),
      ).toBe(1);

      // The same link again: the post answers the page of a link that cannot be used, the same an unknown token
      // gets. The page says to whoever agreed that they may ask at any time (docs/slices/P1-24.md, section 3), with
      // no form. Nothing more is written.
      const reference = await referencePage();
      const second = await post(running(main), token, body);
      expect(unusable(second, token)).toBe(reference);
      const after = await view(running(main), token);
      expect(after.status).toBe(200);
      expect(headerOf(after, 'cache-control')).toContain('no-store');
      expect(after.body).toContain(
        translator('es')('guardian.trip.ask', { name: minor.givenName }),
      );
      expect(after.body).not.toMatch(/<form\b[^>]*method="post"/i);
      expect(reference).not.toContain(minor.givenName);
      expect(reference).not.toContain(SEASON_NAME.es);
      expect(await consentsOf(minor.application)).toHaveLength(4);
      expect(await evidenceCount(minor.application)).toBe(1);
    },
    LONG_TIMEOUT,
  );

  test(
    '28: an expired token gets the unusable-link page for its GET and its POST, and nothing is written',
    async () => {
      const minor = await minorApplication('ro');
      const { token, hash } = newGuardianToken();
      tokens.push(token);
      await adminRows(
        world,
        `insert into guardian_consent_request
                (application_id, token_hash, locale, created_by, created_at, expires_at)
         values ($1, $2, 'es', $3, now() - interval '15 days', now() - interval '1 day')
         returning id`,
        [minor.application, Buffer.from(hash), minor.person],
      );
      // The positive control: a live request's page, whose form the expired one is posted with.
      const control = await minorApplication('ro');
      const live = await view(running(main), await issue(control, 'es'));
      expect(live.status).toBe(200);
      const body = bodyFrom(live.body, 'give', GIVEN);

      const reference = await referencePage();
      const page = await view(running(main), token);
      expect(unusable(page, token)).toBe(reference);
      expect(page.body).not.toContain(minor.givenName);
      expect(unusable(await post(running(main), token, body), token)).toBe(reference);

      expect(await consentsOf(minor.application)).toEqual([]);
      expect(await evidenceCount(minor.application)).toBe(0);
      expect(await requestsOf(minor.application)).toEqual([
        { locale: 'es', used: false, superseded: false, outcome: null },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    '28: a superseded token gets the unusable-link page for its GET and its POST; the token that superseded it still shows the page',
    async () => {
      const minor = await minorApplication('ro');
      const old = await issue(minor, 'es');
      const oldPage = await view(running(main), old);
      expect(oldPage.status).toBe(200);
      const body = bodyFrom(oldPage.body, 'give', GIVEN);
      const current = await issue(minor, 'es');

      const reference = await referencePage();
      const page = await view(running(main), old);
      expect(unusable(page, old)).toBe(reference);
      expect(page.body).not.toContain(minor.givenName);
      expect(unusable(await post(running(main), old, body), old)).toBe(reference);

      expect(await consentsOf(minor.application)).toEqual([]);
      expect(await evidenceCount(minor.application)).toBe(0);
      expect(await requestsOf(minor.application)).toEqual([
        { locale: 'es', used: false, superseded: true, outcome: null },
        { locale: 'es', used: false, superseded: false, outcome: null },
      ]);
      const now = await view(running(main), current);
      expect(now.status).toBe(200);
      expect(now.body).toContain(minor.givenName);
    },
    LONG_TIMEOUT,
  );

  test(
    '28: a malformed token gets the same unusable-link page, and reaches no database',
    async () => {
      const reference = await referencePage();
      // 42 letters; 43 whose last letter carries bits past the 32 bytes; letters outside base64url.
      const malformed = ['A'.repeat(42), `${'A'.repeat(42)}B`, `${'A'.repeat(42)}.`, 'not-a-token'];
      for (const token of malformed) {
        tokens.push(token);
        expect(unusable(await view(running(main), token), token), token).toBe(reference);
      }

      // On the instance whose database address is the test's listener: no connection for any of them.
      const before = connections;
      for (const token of malformed) {
        const answer = await view(running(cut), token);
        expect(answer.status, token).toBe(410);
      }
      const post410 = await post(running(cut), malformed[1] ?? '', new URLSearchParams());
      expect(post410.status).toBe(410);
      expect(connections).toBe(before);
    },
    LONG_TIMEOUT,
  );

  test(
    '28: a POST without a matching Origin is 403 and writes nothing',
    async () => {
      const minor = await minorApplication('ro');
      const token = await issue(minor, 'es');
      const page = await view(running(main), token);
      expect(page.status).toBe(200);
      const body = bodyFrom(page.body, 'give', GIVEN);

      expect((await post(running(main), token, body, { origin: null })).status).toBe(403);
      expect(
        (await post(running(main), token, body, { origin: 'https://other.example.org' })).status,
      ).toBe(403);
      await expectUntouched(minor.application);

      // The positive control: the same body from the service's own origin is taken.
      const taken = await post(running(main), token, body);
      expect([200, 303]).toContain(taken.status);
      expect(await consentsOf(minor.application)).toHaveLength(4);
    },
    LONG_TIMEOUT,
  );

  test(
    '28: the eleventh POST from one address in an hour is 429; another address is still answered',
    async () => {
      const client = newClient();
      for (let index = 1; index <= 10; index += 1) {
        const answer = await post(running(main), unknownToken(), new URLSearchParams(), { client });
        expect(answer.status, `post ${String(index)}`).toBe(410);
      }
      const limited = await post(running(main), unknownToken(), new URLSearchParams(), { client });
      expect(limited.status).toBe(429);
      // When to try again, in whole seconds: one post comes back within the hour of the refill.
      const retryAfter = headerOf(limited, 'retry-after');
      expect(retryAfter).toMatch(/^[1-9][0-9]*$/);
      expect(Number(retryAfter)).toBeLessThanOrEqual(3600);

      // The limit holds for a live link too: its consent is not written from that address.
      const minor = await minorApplication('ro');
      const token = await issue(minor, 'es');
      const page = await view(running(main), token);
      const body = bodyFrom(page.body, 'give', GIVEN);
      expect((await post(running(main), token, body, { client })).status).toBe(429);
      await expectUntouched(minor.application);

      const other = await post(running(main), unknownToken(), new URLSearchParams());
      expect(other.status).toBe(410);
    },
    LONG_TIMEOUT,
  );

  test(
    '28: without the C3 keys, or without the database, the page answers 503 with a sentence and writes nothing',
    async () => {
      const minor = await minorApplication('ro');
      const token = await issue(minor, 'es');
      const page = await view(running(main), token);
      expect(page.status).toBe(200);
      const body = bodyFrom(page.body, 'give', GIVEN);

      expectUnavailable(await view(running(keyless), token), minor);
      expectUnavailable(await post(running(keyless), token, body), minor);
      await expectUntouched(minor.application);

      const before = connections;
      expectUnavailable(await view(running(cut), token), minor);
      // The positive control of the listener: a well-formed token did try the database.
      expect(connections).toBeGreaterThan(before);
      expectUnavailable(await post(running(cut), token, body), minor);
      await expectUntouched(minor.application);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 31: with a master key that opens no stored key, the GET and the POST answer 503 and write nothing',
    async () => {
      const minor = await minorApplication('ro');
      const token = await issue(minor, 'es');
      // The positive control: the instance with the master key that wrapped the stored keys draws the form.
      const page = await view(running(main), token);
      expect(page.status).toBe(200);
      const body = bodyFrom(page.body, 'give', GIVEN);

      // Another id: no stored key is wrapped under it, so no key of the guardian's kind is active.
      expectUnavailable(await view(running(foreign), token), minor);
      expectUnavailable(await post(running(foreign), token, body), minor);
      // The same id with other bytes: the stored keys do not unwrap, and the ring does not load.
      expectUnavailable(await view(running(wrong), token), minor);
      expectUnavailable(await post(running(wrong), token, body), minor);
      await expectUntouched(minor.application);
    },
    LONG_TIMEOUT,
  );

  test.each(['processing', 'rules'] as const)(
    'ruling 32: a consent given with %s left out answers 422 with the form and its fault, and writes nothing',
    async (field) => {
      const minor = await minorApplication('ro');
      const token = await issue(minor, 'es');
      const page = await view(running(main), token);
      expect(page.status).toBe(200);
      const body = bodyFrom(page.body, 'give', { ...GIVEN, [field]: false });
      // The positive control of the body: the button that gives consent and the other required answer.
      expect(body.get('outcome')).toBe('given');
      expect(body.get(field === 'processing' ? 'rules' : 'processing')).toBe('yes');
      expect(body.has(field)).toBe(false);

      const refused = await post(running(main), token, body);
      expect(refused.status).toBe(422);
      // The form again, with the fault of the answer left out.
      expect(postedForm(refused.body).length).toBeGreaterThan(0);
      expect(refused.body).toContain(`id="guardian-${field}-error"`);
      expect(refused.body).not.toContain(GUARDIAN_NAME);
      await expectUntouched(minor.application);
      expect(await requestsOf(minor.application)).toEqual([
        { locale: 'es', used: false, superseded: false, outcome: null },
      ]);

      // The positive control: the same link with both required answers is taken.
      const taken = await post(running(main), token, bodyFrom(page.body, 'give', GIVEN));
      expect([200, 303]).toContain(taken.status);
      expect(await consentsOf(minor.application)).toHaveLength(4);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 32: a decline is asked about first and writes nothing, then the required answers are written as not given',
    async () => {
      const minor = await minorApplication('ro');
      const token = await issue(minor, 'es');
      const page = await view(running(main), token);
      const body = bodyFrom(page.body, 'decline', GIVEN);

      const asked = await post(running(main), token, body);
      expect(asked.status).toBe(200);
      expect(asked.body).toContain(minor.givenName);
      await expectUntouched(minor.application);

      const again = new URLSearchParams();
      for (const control of postedForm(asked.body)) {
        if (control.type === 'hidden' || control.value === 'declined') {
          again.append(control.name, control.value);
        }
      }
      expect(again.get('outcome')).toBe('declined');
      const recorded = await post(running(main), token, again);
      expect([200, 303]).toContain(recorded.status);
      const rows = await consentsOf(minor.application);
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row.given, row.kind).toBe(false);
      expect(await requestsOf(minor.application)).toEqual([
        { locale: 'es', used: true, superseded: false, outcome: 'declined' },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'ruling 38: a GET of a live link records one read of the request under guardian-consent; an unknown or a malformed token records none',
    async () => {
      const minor = await minorApplication('ro');
      const token = await issue(minor, 'es');
      const request = await adminRow<{ id: string }>(
        world,
        'select id::text as id from guardian_consent_request where application_id = $1',
        [minor.application],
      );
      const readsOf = (id: string): Promise<Record<string, unknown>[]> =>
        adminRows<Record<string, unknown>>(
          world,
          `select actor_person, actor_system, kind, subject, filter, row_count
             from data_access_event where filter ->> 'request' = $1 order by id`,
          [id],
        );
      const allReads = (): Promise<number> =>
        adminCount(world, 'select count(*) as n from data_access_event', []);
      expect(await readsOf(request.id)).toEqual([]);

      expect((await view(running(main), token)).status).toBe(200);
      expect(await readsOf(request.id)).toEqual([
        {
          actor_person: null,
          actor_system: 'guardian-consent',
          kind: 'read',
          subject: 'guardian_consent_request',
          filter: { request: request.id },
          row_count: 1,
        },
      ]);

      // A link that cannot be used shows nothing of the application: no record.
      const before = await allReads();
      expect((await view(running(main), unknownToken())).status).toBe(410);
      const malformed = 'not-a-token';
      tokens.push(malformed);
      expect((await view(running(main), malformed)).status).toBe(410);
      expect(await allReads()).toBe(before);

      // A post records its change, not a read: the request's one record stays the GET's.
      const page = await view(running(main), token);
      expect(await readsOf(request.id)).toHaveLength(2);
      const taken = await post(running(main), token, bodyFrom(page.body, 'give', GIVEN));
      expect([200, 303]).toContain(taken.status);
      expect(await readsOf(request.id)).toHaveLength(2);
    },
    LONG_TIMEOUT,
  );

  test(
    "28: the log of every instance names the route's pattern and holds no token, no token's digest and no guardian's detail",
    () => {
      expect(tokens.length).toBeGreaterThan(0);
      const answers = new Set<unknown>();
      const instances = [main, keyless, cut, foreign, wrong].map(running);
      for (const instance of instances) {
        const output = instance.output();
        // The positive control: the instance wrote its lines, the guardian's route among them.
        expect(output).toContain('"listening"');
        expect(output).toContain(PATTERN);
        // Every line the page writes names the route's pattern (ruling 37).
        const lines = output
          .split('\n')
          .filter((line) => line.startsWith('{'))
          .map((line) => JSON.parse(line) as Record<string, unknown>);
        const page = lines.filter(
          (line) => typeof line['msg'] === 'string' && line['msg'].startsWith('guardian page'),
        );
        expect(page.length).toBeGreaterThan(0);
        for (const line of page) {
          expect(line['route'], JSON.stringify(line)).toBe(PATTERN);
          if (line['msg'] === 'guardian page') answers.add(line['answer']);
        }
        for (const token of tokens) {
          expect(output, 'a token in the log').not.toContain(token);
          const bytes = Buffer.from(token, 'base64url');
          if (bytes.length !== 32) continue;
          const digest = createHash('sha256').update(bytes).digest();
          expect(output, "a token's digest in the log").not.toContain(digest.toString('hex'));
          expect(output, "a token's digest in the log").not.toContain(digest.toString('base64url'));
          expect(output, "a token's digest in the log").not.toContain(digest.toString('base64'));
        }
        for (const address of guardianAddresses) expect(output).not.toContain(address);
        expect(output).not.toContain(GUARDIAN_NAME);
        expect(output).not.toContain(ALLERGY);
      }
      // A line for each answer the tests above draw.
      for (const answer of ['form', 'gone', 'limit', 'unavailable', 'thanks']) {
        expect(answers, answer).toContain(answer);
      }
    },
    LONG_TIMEOUT,
  );
});
