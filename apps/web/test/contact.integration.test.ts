/**
 * The post of the two public forms end to end against a database (docs/slices/P1-09.md, decision 8 and
 * acceptance tests 9, 22 and 23; "As built: part 1" 2 and 10): the site is run in this process by the
 * framework's development server on the loopback interface and asked over HTTP, so that the middleware,
 * the page, the handler of the post, the bot check and the insert function all take part. The bot check's
 * vendor is a stand-in served by this file on the loopback interface (`TURNSTILE_ORIGIN`), which passes
 * every token but two: one it refuses and one it answers too late. The database is a migrated one of this
 * file's own, written through the superuser and read back through it.
 *
 * Every post names a client of its own in `X-Forwarded-For`, and the loopback address is a trusted proxy:
 * the forms allow five posts an hour per client (decision 9).
 *
 * The forms are drawn on About us; a visit to either of their own addresses leads there (docs/slices/P1-22.md, "Every
 * old address of the site"), and a post to one is answered by it.
 *
 * The middleware reads the settings once, when the server takes its first request, so each set of settings
 * has a server of its own: one with the forms, one with a database and no form settings.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { type Locale, translator } from '@platform/i18n';
import { dev } from 'astro';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { withClient } from '../../../packages/db/src/client.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';

const LONG_TIMEOUT = 180_000;

/** The directory of the service: the framework finds its configuration there. */
const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url));

const APP_ORIGIN = 'https://apply.example.org';
const ORGANISATION = 'Example Mission';

/** The vendor's published test keys (decision 10): the site key passes invisibly, the secret passes. */
const TEST_SITE_KEY = '1x00000000000000000000BB';
const TEST_SECRET = '1x0000000000000000000000000000000AA';

/** The tokens the stand-in answers otherwise: one it refuses, one it answers after the 5 seconds. */
const REFUSED_TOKEN = 'stand-in-refused-token';
const SLOW_TOKEN = 'stand-in-slow-token';
const PASSING_TOKEN = 'stand-in-passing-token';

/** More than the minimum fill time of 3 seconds (decision 8, step 5). */
const FILL_WAIT_MS = 3_300;
/** More than the 5 seconds the handler waits for the vendor. */
const SLOW_ANSWER_MS = 6_500;

/** The two invented people of the published contact page. */
const CARD_NAMES = ['Ioana Exemplu', 'Pablo Ejemplo'] as const;
const AUTHOR = '5eed0109-0000-4000-8000-000000000501';

// ---------------------------------------------------------------------------------------------------------
// Reading the markup.
// ---------------------------------------------------------------------------------------------------------

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** A text as the browser reads it from markup: the character references written out. */
function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X'))
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** The attributes of every start tag named `name`, each as a map; an attribute without a value maps to ''. */
function startTags(html: string, name: string): Map<string, string>[] {
  const tags: Map<string, string>[] = [];
  for (const match of html.matchAll(new RegExp(`<${name}(?=[\\s>/])([^>]*)>`, 'gi'))) {
    const attributes = new Map<string, string>();
    const written = match[1] ?? '';
    for (const attribute of written.matchAll(
      /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g,
    )) {
      const key = attribute[1];
      if (key === undefined) continue;
      attributes.set(key.toLowerCase(), decode(attribute[2] ?? attribute[3] ?? attribute[4] ?? ''));
    }
    tags.push(attributes);
  }
  return tags;
}

/** The text of a piece of markup, as read: no scripts, no tags, references written out, spaces collapsed. */
function textOf(html: string): string {
  return decode(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]*>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** The form of a page that posts, as a browser would send it. */
interface DrawnForm {
  /** The address it posts to, without a query. */
  action: string;
  /** The markup inside the form. */
  html: string;
  /** Every hidden input by name, with its value: the form token among them. */
  hidden: Map<string, string>;
  /** The names of every input, select and textarea. */
  names: Set<string>;
  /** The value each text input and textarea holds as drawn. */
  values: Map<string, string>;
  /** The radio button chosen as drawn, by the name of its group. */
  chosen: Map<string, string>;
}

/**
 * The forms of a page that post to one of the two addresses of this slice: both stand on every page that draws
 * one (docs/slices/P1-22.md, 3.14). The footer's newsletter box posts to `/newsletter` (docs/slices/P1-S3.md) and
 * is left out.
 */
function postForms(html: string): DrawnForm[] {
  const forms: DrawnForm[] = [];
  for (const match of html.matchAll(/<form(?=[\s>])([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const [attributes] = startTags(match[0], 'form');
    if ((attributes?.get('method') ?? '').toLowerCase() !== 'post') continue;
    const action = (attributes?.get('action') ?? '').split('?')[0] ?? '';
    if (!action.startsWith('/contact')) continue;
    const inner = match[2] ?? '';
    const hidden = new Map<string, string>();
    const names = new Set<string>();
    const values = new Map<string, string>();
    const chosen = new Map<string, string>();
    for (const input of startTags(inner, 'input')) {
      const name = input.get('name');
      if (name === undefined) continue;
      names.add(name);
      const type = (input.get('type') ?? '').toLowerCase();
      if (type === 'hidden') {
        hidden.set(name, input.get('value') ?? '');
      } else if (type === 'radio') {
        if (input.has('checked')) chosen.set(name, input.get('value') ?? '');
      } else {
        values.set(name, input.get('value') ?? '');
      }
    }
    for (const select of startTags(inner, 'select')) {
      const name = select.get('name');
      if (name !== undefined) names.add(name);
    }
    for (const area of inner.matchAll(/<textarea(?=[\s>])([^>]*)>([\s\S]*?)<\/textarea>/gi)) {
      const [tag] = startTags(area[0], 'textarea');
      const name = tag?.get('name');
      if (name === undefined) continue;
      names.add(name);
      values.set(name, decode(area[2] ?? '').replace(/^\n/, ''));
    }
    forms.push({ action, html: inner, hidden, names, values, chosen });
  }
  return forms;
}

/** The one form of a page that posts to `action`; the test fails when the page has none or more than one. */
function onlyForm(html: string, action = '/contact'): DrawnForm {
  const forms = postForms(html).filter((form) => form.action === action);
  if (forms.length !== 1) {
    throw new Error(`The page has ${String(forms.length)} forms that post to ${action}`);
  }
  const [form] = forms;
  if (form === undefined) throw new Error('The page has no form that posts');
  return form;
}

/** The form token: the longest hidden value, signed and in base64url (decision 8, step 3). */
function tokenOf(form: DrawnForm): { name: string; value: string } {
  let found: { name: string; value: string } | undefined;
  for (const [name, value] of form.hidden) {
    if (found === undefined || value.length > found.value.length) found = { name, value };
  }
  if (found === undefined || found.value === '') throw new Error('The form has no token');
  return found;
}

// ---------------------------------------------------------------------------------------------------------
// The stand-in of the bot check's vendor.
// ---------------------------------------------------------------------------------------------------------

/** One verification the stand-in received, as the handler sent it. */
interface Verification {
  secret: string | undefined;
  response: string | undefined;
  idempotencyKey: string | undefined;
  remoteip: string | undefined;
}

interface StandIn {
  origin: string;
  verifications: Verification[];
  close(): Promise<void>;
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** The fields of a verification, sent as form fields or as JSON. */
function fieldsOf(contentType: string, body: string): Record<string, string | undefined> {
  if (contentType.toLowerCase().startsWith('application/json')) {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => [
        key,
        typeof value === 'string' ? value : undefined,
      ]),
    );
  }
  return Object.fromEntries(new URLSearchParams(body));
}

async function startStandIn(): Promise<StandIn> {
  const verifications: Verification[] = [];
  const answer = (response: ServerResponse, value: unknown): void => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(value));
  };
  const server: Server = createServer((request, response) => {
    void (async () => {
      if (request.method !== 'POST' || request.url !== '/turnstile/v0/siteverify') {
        response.writeHead(404);
        response.end();
        return;
      }
      const fields = fieldsOf(request.headers['content-type'] ?? '', await bodyOf(request));
      verifications.push({
        secret: fields['secret'],
        response: fields['response'],
        idempotencyKey: fields['idempotency_key'],
        remoteip: fields['remoteip'],
      });
      if (fields['response'] === REFUSED_TOKEN) {
        answer(response, { success: false, 'error-codes': ['invalid-input-response'] });
        return;
      }
      if (fields['response'] === SLOW_TOKEN) await sleep(SLOW_ANSWER_MS);
      answer(response, {
        success: true,
        challenge_ts: new Date().toISOString(),
        hostname: '127.0.0.1',
        action: 'contact',
        'error-codes': [],
      });
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('The stand-in has no port');
  return {
    origin: `http://127.0.0.1:${String(address.port)}`,
    verifications,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

// ---------------------------------------------------------------------------------------------------------
// The site and the database.
// ---------------------------------------------------------------------------------------------------------

interface RunningSite {
  origin: string;
  stop(): Promise<void>;
}

/**
 * A port of the loopback interface free now, so that the site's origin is known before it starts. Another
 * process can take it before the site binds it, which `startSite` answers by starting on another one.
 */
async function freePort(): Promise<number> {
  const server = createNetServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
  if (address === null || typeof address === 'string') throw new Error('No port was given');
  return address.port;
}

/** The ports `startSite` tries, the first one given and then free ones, before the start fails. */
const START_ATTEMPTS = 3;

/**
 * The site with these settings, served by the framework's development server in this process on `port`,
 * whose origin is `WEB_ORIGIN`. Every optional setting the test does not give is empty, which counts as not
 * set, so a value in the environment of the run changes nothing.
 *
 * The server binds `port` or fails (the bundler's strict port): without it, a port taken since `freePort`
 * gave it moves the server to the next port while the origin names the first, and every request of the
 * suite is refused. When the port is taken, the start is tried again on a new free port, up to
 * `START_ATTEMPTS` ports in all, and the origin and `WEB_ORIGIN` are those of the port that was bound.
 */
async function startSite(port: number, settings: Record<string, string>): Promise<RunningSite> {
  let tried = port;
  for (let attempt = 1; ; attempt += 1) {
    const origin = `http://127.0.0.1:${String(tried)}`;
    const environment: Record<string, string> = {
      WEB_ROBOTS: '',
      WEB_PREVIEW: '',
      ANALYTICS_SCRIPT_URL: '',
      ANALYTICS_WEBSITE_ID: '',
      DONATE_PAYPAL_BUTTON_ID: '',
      FILES_PUBLIC_DIR: '',
      DATABASE_WEB_URL: '',
      TURNSTILE_SITE_KEY: '',
      TURNSTILE_SECRET_KEY: '',
      TURNSTILE_ORIGIN: '',
      WEB_FORM_SECRET: '',
      WEB_TRUSTED_PROXIES: '',
      // The framework neither reports its use nor asks the registry for a newer version.
      ASTRO_TELEMETRY_DISABLED: '1',
      ASTRO_DISABLE_UPDATE_CHECK: 'true',
      // The framework's development server adds no route handler while VITEST is set; an empty value
      // counts as unset there, and vi.unstubAllEnvs gives the runner its value back.
      VITEST: '',
      WEB_ORIGIN: origin,
      ORG_NAME: ORGANISATION,
      APP_ORIGIN,
      ...settings,
    };
    for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value);
    try {
      const server = await dev({
        root: WEB_ROOT,
        logLevel: 'silent',
        devToolbar: { enabled: false },
        server: { host: '127.0.0.1', port: tried },
        vite: { server: { watch: null, strictPort: true }, optimizeDeps: { noDiscovery: true } },
      });
      if (server.address.port !== tried) {
        await server.stop();
        throw new Error(`The site was bound to another port than ${String(tried)}`);
      }
      return { origin, stop: () => server.stop() };
    } catch (error) {
      // The bundler refuses a taken port with a plain Error of this text and no code.
      const taken =
        error instanceof Error && error.message === `Port ${String(tried)} is already in use`;
      if (!taken || attempt >= START_ATTEMPTS) throw error;
      tried = await freePort();
    }
  }
}

interface Answer {
  status: number;
  headers: Headers;
  html: string;
}

/** A page of `site` as a visitor's browser in `locale`, behind the proxy as `client`, receives it. */
async function visit(
  site: RunningSite,
  path: string,
  client: string,
  locale: Locale = 'en',
): Promise<Answer> {
  const response = await fetch(new URL(path, site.origin), {
    headers: { 'accept-language': locale, 'x-forwarded-for': client },
    redirect: 'manual',
  });
  return { status: response.status, headers: response.headers, html: await response.text() };
}

interface PostOptions {
  client: string;
  locale?: Locale;
  /** The `Origin` header: the site's own unless given; `null` sends none. */
  origin?: string | null;
  contentType?: string;
  method?: string;
}

/** A post of `body` to `path`, as the visitor's browser sends a form. */
async function post(
  site: RunningSite,
  path: string,
  body: URLSearchParams | string,
  options: PostOptions,
): Promise<Answer> {
  const headers: Record<string, string> = {
    'content-type': options.contentType ?? 'application/x-www-form-urlencoded',
    'accept-language': options.locale ?? 'en',
    'x-forwarded-for': options.client,
  };
  const origin = options.origin === undefined ? site.origin : options.origin;
  if (origin !== null) headers['origin'] = origin;
  const response = await fetch(new URL(path, site.origin), {
    method: options.method ?? 'POST',
    headers,
    body: typeof body === 'string' ? body : body.toString(),
    redirect: 'manual',
  });
  return { status: response.status, headers: response.headers, html: await response.text() };
}

/** The sources of the directive `name` of a policy, empty when the policy or the directive is missing. */
function sourcesOf(policy: string | null, name: string): string[] {
  for (const part of (policy ?? '').split(';')) {
    const [directive, ...sources] = part.trim().split(/\s+/);
    if (directive?.toLowerCase() === name) return sources;
  }
  return [];
}

/** What a browser sends for a drawn form: its hidden fields, its choices, the empty honeypot, the widget's token. */
function filled(
  form: DrawnForm,
  fields: Readonly<Record<string, string>>,
  token: string = PASSING_TOKEN,
): URLSearchParams {
  const body = new URLSearchParams();
  for (const [name, value] of [...form.hidden, ...form.chosen]) body.set(name, value);
  body.set('website', '');
  body.set('cf-turnstile-response', token);
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  return body;
}

let database: MigratedDatabase;

async function admin<T = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return withClient(
    database.urls.admin,
    async (client) => (await client.query(text, values)).rows as T[],
  );
}

interface StoredMessage {
  id: string;
  submission_id: string;
  kind: string;
  route: string;
  addressed_role: string | null;
  addressed_person: string | null;
  locale: string;
  name: string;
  email: string;
  body: string | null;
  status: string;
}

/** The messages stored from an address, which each test chooses for itself. */
async function storedFrom(email: string): Promise<StoredMessage[]> {
  return admin<StoredMessage>(
    `select id, submission_id, kind, route, addressed_role, addressed_person, locale, name, email, body, status
       from contact_message where email = $1 order by created_at`,
    [email],
  );
}

async function messageCount(): Promise<number> {
  const [row] = await admin<{ count: string }>(
    'select count(*)::text as count from contact_message',
  );
  return Number(row?.count);
}

/** A published revision of the page `contact`: an introduction and a grid of two invented people. */
async function publishContactPage(): Promise<void> {
  await admin(
    `insert into person (id, given_name, family_name, source) values ($1, 'Autor', 'Example', 'staff')`,
    [AUTHOR],
  );
  await admin(`insert into page (key) values ('contact') on conflict (key) do nothing`);
  const blocks = [
    {
      key: 'bintro00001',
      type: 'rich_text',
      body: { en: 'Write to the team of the mission.', ro: 'Scrieți echipei misiunii.' },
    },
    {
      key: 'bpeople0001',
      type: 'people',
      people: [
        {
          name: CARD_NAMES[0],
          role: { en: 'Coordinator', ro: 'Coordonatoare', es: 'Coordinadora' },
        },
        { name: CARD_NAMES[1], role: { en: 'Director', ro: 'Director', es: 'Director' } },
      ],
    },
  ];
  await admin(
    `insert into page_revision (page_id, number, status, blocks, created_by, published_at, published_by)
     values ((select id from page where key = 'contact'), 1, 'published', $1::jsonb, $2, now(), $2)`,
    [JSON.stringify(blocks), AUTHOR],
  );
}

beforeAll(async () => {
  database = await migratedDatabase({ environment: 'ci' });
  await publishContactPage();
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// The log of the site, which runs in this process.
// ---------------------------------------------------------------------------------------------------------

interface Line {
  level: string;
  msg: string;
  service: string;
  [field: string]: unknown;
}

function isLine(value: unknown): value is Line {
  return (
    typeof value === 'object' &&
    value !== null &&
    'service' in value &&
    value.service === 'web' &&
    'msg' in value &&
    typeof value.msg === 'string'
  );
}

/** The lines the service writes to the standard output while a test runs, and every write as text. */
function captureLog(): { lines: Line[]; written: string[] } {
  const lines: Line[] = [];
  const written: string[] = [];
  const keep = (chunk: string | Uint8Array): boolean => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    written.push(text);
    let ours = false;
    for (const part of text.split('\n')) {
      if (!part.startsWith('{')) continue;
      try {
        const parsed: unknown = JSON.parse(part);
        if (isLine(parsed)) {
          lines.push(parsed);
          ours = true;
        }
      } catch {
        // Not a line of the service's log.
      }
    }
    return ours;
  };
  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write.bind(stream);
    vi.spyOn(stream, 'write').mockImplementation((chunk: string | Uint8Array) =>
      keep(chunk) ? true : original(chunk),
    );
  }
  return { lines, written };
}

// ---------------------------------------------------------------------------------------------------------
// The site with the forms.
// ---------------------------------------------------------------------------------------------------------

describe('the two forms posted to the site with the forms, on a database read as web_ro', () => {
  let site: RunningSite;
  let standIn: StandIn;

  beforeAll(async () => {
    standIn = await startStandIn();
    site = await startSite(await freePort(), {
      DATABASE_WEB_URL: database.urls.web,
      TURNSTILE_SITE_KEY: TEST_SITE_KEY,
      TURNSTILE_SECRET_KEY: TEST_SECRET,
      TURNSTILE_ORIGIN: standIn.origin,
      WEB_FORM_SECRET: randomBytes(32).toString('base64'),
      WEB_TRUSTED_PROXIES: '127.0.0.1,::1,::ffff:127.0.0.1',
    });
    // The first requests compile the pages and their styles.
    await visit(site, '/about', '198.51.100.250');
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await site.stop();
    await standIn.close();
    vi.unstubAllEnvs();
  }, LONG_TIMEOUT);

  beforeEach(() => {
    standIn.verifications.length = 0;
  });

  const MESSAGE_BODY = 'Bună ziua! Aș vrea să ajut la misiunea din vara viitoare, în satul nostru.';

  test(
    'About us draws the form that posts to /contact, with a token, the honeypot website and the fields of decision 6, and is not cached',
    async () => {
      const page = await visit(site, '/about', '198.51.100.1');
      expect(page.status).toBe(200);
      expect(page.headers.get('cache-control') ?? '').toContain('no-store');
      const form = onlyForm(page.html);
      expect(tokenOf(form).value.length).toBeGreaterThan(20);
      for (const name of ['name', 'email', 'body', 'website']) {
        expect([name, form.names.has(name)]).toEqual([name, true]);
      }
      // Only the route general is listed: a message is a question, and the other subject is the offer of a place,
      // whose own form stands beside this one with a token of its own.
      expect(form.chosen.get('route')).toBe('general');
      expect(
        startTags(form.html, 'input')
          .filter((input) => input.get('name') === 'route')
          .map((input) => input.get('value')),
      ).toEqual(['general', 'location']);
      const place = onlyForm(page.html, '/contact/location');
      expect(tokenOf(place).value).not.toBe(tokenOf(form).value);
      const [honeypot] = startTags(form.html, 'input').filter(
        (input) => input.get('name') === 'website',
      );
      expect(honeypot?.get('tabindex')).toBe('-1');
      expect(honeypot?.get('autocomplete')).toBe('off');
      expect(honeypot?.has('style')).toBe(false);

      // Each drawing carries a token of its own.
      const again = onlyForm((await visit(site, '/about', '198.51.100.1')).html);
      expect(tokenOf(again).value).not.toBe(tokenOf(form).value);

      // Decision 19: the policy of a form page names the bot check's origin as a frame's source; another
      // page's does not. The development server writes no policy of its own, so frame-src is the directive
      // that carries it here.
      expect(sourcesOf(page.headers.get('content-security-policy'), 'frame-src')).toContain(
        standIn.origin,
      );
      const home = await visit(site, '/', '198.51.100.1');
      expect(home.status).toBe(200);
      expect(home.headers.get('content-security-policy')).not.toBeNull();
      expect(home.headers.get('content-security-policy') ?? '').not.toContain(standIn.origin);
    },
    LONG_TIMEOUT,
  );

  test(
    '9: a message posted after 3 seconds is stored with the language of the page, the route general and the addressee coordinator, and the thanks view answers 200',
    async () => {
      const client = '198.51.100.2';
      const form = onlyForm((await visit(site, '/about', client, 'ro')).html);
      await sleep(FILL_WAIT_MS);
      const answer = await post(
        site,
        '/contact',
        filled(form, { name: 'Ana Example', email: 'Ana.Visitor@Example.org', body: MESSAGE_BODY }),
        { client, locale: 'ro' },
      );

      expect(answer.status).toBe(200);
      expect(answer.headers.get('cache-control') ?? '').toContain('no-store');
      expect(answer.headers.get('location')).toBeNull();
      expect(textOf(answer.html)).toContain(translator('ro')('contact.thanks.heading'));
      expect(answer.html).not.toContain('ana.visitor@example.org');

      const stored = await storedFrom('ana.visitor@example.org');
      expect(stored).toHaveLength(1);
      const [message] = stored;
      expect(message).toMatchObject({
        kind: 'message',
        route: 'general',
        addressed_role: 'coordinator',
        addressed_person: null,
        locale: 'ro',
        name: 'Ana Example',
        body: MESSAGE_BODY,
        status: 'new',
      });

      // One verification, with the deployment's secret, the widget's token and the submission id; never
      // the visitor's address.
      expect(standIn.verifications).toEqual([
        {
          secret: TEST_SECRET,
          response: PASSING_TOKEN,
          idempotencyKey: message?.submission_id,
          remoteip: undefined,
        },
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'About us draws both forms, each with the address it posts to, and asks for the bot check at no load; a message from it is stored',
    async () => {
      const client = '198.51.100.30';
      const page = await visit(site, '/about', client);
      expect(page.status).toBe(200);
      expect(page.headers.get('cache-control') ?? '').toContain('no-store');
      expect(sourcesOf(page.headers.get('content-security-policy'), 'frame-src')).toContain(
        standIn.origin,
      );
      expect(postForms(page.html).map((form) => form.action)).toEqual([
        '/contact',
        '/contact/location',
      ]);
      // The vendor is reached when the visitor touches a form, not by reading who we are.
      expect(
        startTags(page.html, 'script').filter((script) =>
          (script.get('src') ?? '').startsWith(standIn.origin),
        ),
      ).toEqual([]);
      expect(page.html).toContain(`data-script="${standIn.origin}/turnstile/v0/api.js"`);

      await sleep(FILL_WAIT_MS);
      const answer = await post(
        site,
        '/contact',
        filled(onlyForm(page.html), {
          name: 'Adela Example',
          email: 'adela.visitor@example.org',
          body: MESSAGE_BODY,
        }),
        { client },
      );
      expect(answer.status).toBe(200);
      expect(await storedFrom('adela.visitor@example.org')).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a message posted with the subject "A place for a mission" is answered with the fields of the offer, not a refusal',
    async () => {
      const client = '198.51.100.31';
      const form = onlyForm((await visit(site, '/about', client)).html);
      await sleep(FILL_WAIT_MS);
      const answer = await post(site, '/contact', filled(form, { route: 'location' }), { client });
      expect(answer.status).toBe(200);
      expect(onlyForm(answer.html).chosen.get('route')).toBe('location');
      expect(textOf(answer.html)).not.toContain(translator('en')('contact.summary'));
      expect(standIn.verifications).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '9: the same form posted twice stores one message, and both answers are the thanks view',
    async () => {
      const client = '198.51.100.3';
      const form = onlyForm((await visit(site, '/about', client)).html);
      await sleep(FILL_WAIT_MS);
      const body = filled(form, {
        name: 'Bianca Example',
        email: 'bianca.visitor@example.org',
        body: MESSAGE_BODY,
      });
      const first = await post(site, '/contact', body, { client });
      const second = await post(site, '/contact', body, { client });

      const thanks = translator('en')('contact.thanks.heading');
      expect([first.status, textOf(first.html).includes(thanks)]).toEqual([200, true]);
      expect([second.status, textOf(second.html).includes(thanks)]).toEqual([200, true]);
      expect(await storedFrom('bianca.visitor@example.org')).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    '9: a proposal posted from /contact/location is stored with its fields, the kind location and the addressee of location',
    async () => {
      const client = '198.51.100.4';
      const page = await visit(site, '/about', client, 'es');
      expect(page.status).toBe(200);
      expect(page.headers.get('cache-control') ?? '').toContain('no-store');
      // Decision 19: the policy names the bot check's origin in every language.
      expect(sourcesOf(page.headers.get('content-security-policy'), 'frame-src')).toContain(
        standIn.origin,
      );
      const form = onlyForm(page.html, '/contact/location');
      for (const name of [
        'name',
        'email',
        'phone',
        'country',
        'place',
        'site',
        'siteDetail',
        'aim',
        'website',
      ]) {
        expect([name, form.names.has(name)]).toEqual([name, true]);
      }
      // One text and no region: the form asks neither apart.
      expect(form.names.has('reason')).toBe(false);
      expect(form.names.has('region')).toBe(false);
      await sleep(FILL_WAIT_MS);
      const answer = await post(
        site,
        '/contact/location',
        filled(form, {
          name: 'Carmen Example',
          email: 'carmen.visitor@example.org',
          phone: '+34 600 000 000',
          // This database holds no region, so the form offers the list of every country alone.
          country: 'PT',
          place: 'Pueblo Ejemplo',
          site: 'other',
          siteDetail: 'El patio de la parroquia',
          aim: 'Una semana de juegos y actividades en el patio.',
        }),
        { client, locale: 'es' },
      );

      expect(answer.status).toBe(200);
      expect(textOf(answer.html)).toContain(translator('es')('proposal.thanks.heading'));
      const stored = await storedFrom('carmen.visitor@example.org');
      expect(stored).toHaveLength(1);
      const [message] = stored;
      expect(message).toMatchObject({
        kind: 'location',
        route: 'location',
        addressed_role: 'coordinator',
        locale: 'es',
        name: 'Carmen Example',
        body: null,
      });
      const proposal = await admin(
        `select phone, country, region, place, site, site_detail, aim, reason
           from location_proposal where message_id = $1`,
        [message?.id],
      );
      expect(proposal).toEqual([
        {
          phone: '+34 600 000 000',
          country: 'PT',
          region: null,
          place: 'Pueblo Ejemplo',
          site: 'other',
          site_detail: 'El patio de la parroquia',
          aim: 'Una semana de juegos y actividades en el patio.',
          reason: null,
        },
      ]);
      expect(standIn.verifications.map((each) => each.idempotencyKey)).toEqual([
        message?.submission_id,
      ]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a field at fault answers 422 with the form again, what was typed kept, nothing stored and no call to the vendor',
    async () => {
      const client = '198.51.100.5';
      const form = onlyForm((await visit(site, '/about', client)).html);
      await sleep(FILL_WAIT_MS);
      const answer = await post(
        site,
        '/contact',
        filled(form, { name: 'Dana Example', email: 'dana.visitor@example.org', body: 'Scurt.' }),
        { client },
      );

      expect(answer.status).toBe(422);
      const t = translator('en');
      expect(textOf(answer.html)).toContain(t('contact.summary'));
      expect(textOf(answer.html)).toContain(t('contact.error.too_short', { min: '10' }));
      const again = onlyForm(answer.html);
      expect(again.values.get('name')).toBe('Dana Example');
      expect(again.values.get('body')).toBe('Scurt.');
      const [body] = startTags(again.html, 'textarea').filter((tag) => tag.get('name') === 'body');
      expect(body?.get('aria-invalid')).toBe('true');
      expect(await storedFrom('dana.visitor@example.org')).toEqual([]);
      expect(standIn.verifications).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a filled honeypot shows the thanks view, stores nothing, calls no vendor, logs contact refused with reason honeypot and takes a token of the bucket',
    async () => {
      const client = '198.51.100.6';
      const form = onlyForm((await visit(site, '/about', client)).html);
      await sleep(FILL_WAIT_MS);
      const before = await messageCount();
      const body = filled(form, {
        name: 'Bot Example',
        email: 'bot.visitor@example.org',
        body: MESSAGE_BODY,
      });
      body.set('website', 'https://offers.example.org');
      const { lines, written } = captureLog();
      const answer = await post(site, '/contact', body, { client }).finally(() => {
        vi.restoreAllMocks();
      });

      expect(answer.status).toBe(200);
      expect(textOf(answer.html)).toContain(translator('en')('contact.thanks.heading'));
      expect(await messageCount()).toBe(before);
      expect(standIn.verifications).toEqual([]);
      const refused = lines.filter((line) => line.msg === 'contact refused');
      expect(refused.map((line) => line['reason'])).toEqual(['honeypot']);
      const log = written.join('');
      expect(log).not.toContain('bot.visitor@example.org');
      expect(log).not.toContain('Bot Example');

      // A filled honeypot takes a token of the client's bucket (decision 8 step 4, decision 9): after five
      // of them, a post of the same client that would pass is refused at the limit, before the vendor.
      const forms: DrawnForm[] = [];
      for (let count = 0; count < 5; count += 1) {
        forms.push(onlyForm((await visit(site, '/about', client)).html));
      }
      for (const drawn of forms.slice(0, 4)) {
        const more = filled(drawn, {
          name: 'Bot Example',
          email: 'bot.visitor@example.org',
          body: MESSAGE_BODY,
        });
        more.set('website', 'https://offers.example.org');
        const thanked = await post(site, '/contact', more, { client });
        expect(thanked.status).toBe(200);
      }
      const last = forms[4];
      if (last === undefined) throw new Error('The last form is missing.');
      await sleep(FILL_WAIT_MS);
      const limited = await post(
        site,
        '/contact',
        filled(last, { name: 'Bot Example', email: 'bot.visitor@example.org', body: MESSAGE_BODY }),
        { client },
      );
      expect(limited.status).toBe(429);
      expect(standIn.verifications).toEqual([]);
      expect(await messageCount()).toBe(before);
    },
    LONG_TIMEOUT,
  );

  test(
    'a send faster than 3 seconds answers 400 with the form again, what was typed kept and a fresh token, and stores nothing',
    async () => {
      const client = '198.51.100.7';
      const form = onlyForm((await visit(site, '/about', client)).html);
      const answer = await post(
        site,
        '/contact',
        filled(form, {
          name: 'Elena Example',
          email: 'elena.visitor@example.org',
          body: MESSAGE_BODY,
        }),
        { client },
      );

      expect(answer.status).toBe(400);
      expect(textOf(answer.html)).toContain(translator('en')('contact.resend'));
      const again = onlyForm(answer.html);
      expect(again.values.get('name')).toBe('Elena Example');
      expect(again.values.get('body')).toBe(MESSAGE_BODY);
      const before = tokenOf(form);
      expect(again.hidden.get(before.name)).toBeDefined();
      expect(again.hidden.get(before.name)).not.toBe(before.value);
      expect(await storedFrom('elena.visitor@example.org')).toEqual([]);
      expect(standIn.verifications).toEqual([]);

      // The fresh token passes once its own 3 seconds are over.
      await sleep(FILL_WAIT_MS);
      const resent = await post(
        site,
        '/contact',
        filled(again, {
          name: 'Elena Example',
          email: 'elena.visitor@example.org',
          body: MESSAGE_BODY,
        }),
        { client },
      );
      expect(resent.status).toBe(200);
      expect(await storedFrom('elena.visitor@example.org')).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'a token with one character changed, and a token of the other form, answer 400 and store nothing',
    async () => {
      const client = '198.51.100.8';
      const form = onlyForm((await visit(site, '/about', client)).html);
      const other = onlyForm((await visit(site, '/about', client)).html, '/contact/location');
      await sleep(FILL_WAIT_MS);
      const token = tokenOf(form);
      const fields = {
        name: 'Florin Example',
        email: 'florin.visitor@example.org',
        body: MESSAGE_BODY,
      };

      const middle = Math.floor(token.value.length / 2);
      const changed = `${token.value.slice(0, middle)}${token.value[middle] === 'A' ? 'B' : 'A'}${token.value.slice(middle + 1)}`;
      const tampered = filled(form, fields);
      tampered.set(token.name, changed);
      const first = await post(site, '/contact', tampered, { client });
      expect(first.status).toBe(400);
      expect(textOf(first.html)).toContain(translator('en')('contact.resend'));

      const crossed = filled(form, fields);
      crossed.set(token.name, tokenOf(other).value);
      const second = await post(site, '/contact', crossed, { client });
      expect(second.status).toBe(400);

      expect(await storedFrom('florin.visitor@example.org')).toEqual([]);
      expect(standIn.verifications).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a token the vendor refuses answers 400 with the sentence of the bot check and stores nothing',
    async () => {
      const client = '198.51.100.9';
      const form = onlyForm((await visit(site, '/about', client)).html);
      await sleep(FILL_WAIT_MS);
      const answer = await post(
        site,
        '/contact',
        filled(
          form,
          { name: 'Gabriel Example', email: 'gabriel.visitor@example.org', body: MESSAGE_BODY },
          REFUSED_TOKEN,
        ),
        { client },
      );

      expect(answer.status).toBe(400);
      expect(textOf(answer.html)).toContain(translator('en')('contact.botCheck'));
      expect(onlyForm(answer.html).values.get('name')).toBe('Gabriel Example');
      expect(await storedFrom('gabriel.visitor@example.org')).toEqual([]);
      expect(standIn.verifications.map((each) => each.response)).toEqual([REFUSED_TOKEN]);
    },
    LONG_TIMEOUT,
  );

  test(
    'the sixth post of a client within an hour answers 429 with Retry-After before any call to the vendor; another client is not refused',
    async () => {
      const client = '198.51.100.10';
      const forms: DrawnForm[] = [];
      for (let count = 0; count < 6; count += 1) {
        forms.push(onlyForm((await visit(site, '/about', client)).html));
      }
      await sleep(FILL_WAIT_MS);
      const fields = {
        name: 'Horia Example',
        email: 'horia.visitor@example.org',
        body: MESSAGE_BODY,
      };
      // Five posts reach the limit's step and take a token each; the vendor refuses them after it.
      for (const form of forms.slice(0, 5)) {
        const answer = await post(site, '/contact', filled(form, fields, REFUSED_TOKEN), {
          client,
        });
        expect(answer.status).toBe(400);
      }
      expect(standIn.verifications).toHaveLength(5);
      const sixth = forms[5];
      if (sixth === undefined) throw new Error('The sixth form is missing.');
      const limited = await post(site, '/contact', filled(sixth, fields), { client });

      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
      expect(textOf(limited.html)).toContain(translator('en')('contact.limit'));
      expect(onlyForm(limited.html).values.get('name')).toBe('Horia Example');
      expect(standIn.verifications).toHaveLength(5);
      expect(await storedFrom('horia.visitor@example.org')).toEqual([]);

      const otherClient = '198.51.100.11';
      const otherForm = onlyForm((await visit(site, '/about', otherClient)).html);
      await sleep(FILL_WAIT_MS);
      const other = await post(
        site,
        '/contact',
        filled(otherForm, { ...fields, email: 'horia.other@example.org' }),
        { client: otherClient },
      );
      expect(other.status).toBe(200);
      expect(await storedFrom('horia.other@example.org')).toHaveLength(1);
    },
    LONG_TIMEOUT,
  );

  test(
    'the vendor not answering within 5 seconds answers 503 with the form again and stores nothing',
    async () => {
      const client = '198.51.100.12';
      const form = onlyForm((await visit(site, '/about', client)).html);
      await sleep(FILL_WAIT_MS);
      const started = Date.now();
      const answer = await post(
        site,
        '/contact',
        filled(
          form,
          { name: 'Iulia Example', email: 'iulia.visitor@example.org', body: MESSAGE_BODY },
          SLOW_TOKEN,
        ),
        { client },
      );

      expect(answer.status).toBe(503);
      expect(Date.now() - started).toBeLessThan(SLOW_ANSWER_MS);
      expect(onlyForm(answer.html).values.get('name')).toBe('Iulia Example');
      expect(await storedFrom('iulia.visitor@example.org')).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    '22: a post without a matching Origin is refused 403, a PUT 405, and nothing is stored',
    async () => {
      const client = '198.51.100.13';
      const form = onlyForm((await visit(site, '/about', client)).html);
      await sleep(FILL_WAIT_MS);
      const body = filled(form, {
        name: 'Julia Example',
        email: 'julia.visitor@example.org',
        body: MESSAGE_BODY,
      });

      for (const path of ['/contact', '/contact/location']) {
        const foreign = await post(site, path, body, {
          client,
          origin: 'https://elsewhere.example.org',
        });
        expect([path, foreign.status]).toEqual([path, 403]);
        const none = await post(site, path, body, { client, origin: null });
        expect([path, none.status]).toEqual([path, 403]);
        const put = await post(site, path, body, { client, method: 'PUT' });
        expect([path, put.status]).toEqual([path, 405]);
        // HEAD goes wherever GET does (P1-05, PUB-13), so the frame names it beside the form's POST.
        expect(put.headers.get('allow')).toBe('GET, HEAD, POST');
      }
      expect(await storedFrom('julia.visitor@example.org')).toEqual([]);
      expect(standIn.verifications).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a body of another type answers 415, and one of 131,073 bytes 413, storing nothing',
    async () => {
      const client = '198.51.100.14';
      const form = onlyForm((await visit(site, '/about', client)).html);
      await sleep(FILL_WAIT_MS);
      const body = filled(form, {
        name: 'Kira Example',
        email: 'kira.visitor@example.org',
        body: MESSAGE_BODY,
      });

      const plain = await post(site, '/contact', body.toString(), {
        client,
        contentType: 'text/plain',
      });
      expect(plain.status).toBe(415);
      const json = await post(site, '/contact', JSON.stringify(Object.fromEntries(body)), {
        client,
        contentType: 'application/json',
      });
      expect(json.status).toBe(415);

      const padded = `${body.toString()}&padding=`;
      const large = padded + 'a'.repeat(131_073 - Buffer.byteLength(padded));
      expect(Buffer.byteLength(large)).toBe(131_073);
      const tooLarge = await post(site, '/contact', large, { client });
      expect(tooLarge.status).toBe(413);

      // A body the site could not read draws a sentence of its own, which does not say that what was
      // typed is still there: nothing of it was read (ruling 19 after the review).
      const t = translator('en');
      for (const answer of [plain, json, tooLarge]) {
        const text = textOf(answer.html);
        expect(text).toContain(t('contact.unreadable'));
        expect(text).not.toContain(t('contact.resend'));
        expect(text).not.toContain(t('contact.failed'));
        const again = onlyForm(answer.html);
        expect(again.values.get('name') ?? '').toBe('');
        expect(again.values.get('body') ?? '').toBe('');
      }

      expect(await storedFrom('kira.visitor@example.org')).toEqual([]);
      expect(standIn.verifications).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The site with a database and no form settings (acceptance test 23, "As built: part 1" 10).
// ---------------------------------------------------------------------------------------------------------

describe('23: the site with a database and without the form settings', () => {
  let site: RunningSite;

  beforeAll(async () => {
    site = await startSite(await freePort(), { DATABASE_WEB_URL: database.urls.web });
    await visit(site, '/about', '198.51.100.250');
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await site.stop();
    vi.unstubAllEnvs();
  }, LONG_TIMEOUT);

  test(
    'About us shows the people beside the sentence that the form is not available, and no form that posts',
    async () => {
      const page = await visit(site, '/about', '198.51.100.20');
      expect(page.status).toBe(200);
      const text = textOf(page.html);
      for (const name of CARD_NAMES) expect(text).toContain(name);
      expect(text).toContain(translator('en')('contact.unavailable'));
      expect(postForms(page.html)).toEqual([]);
      expect(page.html).not.toContain('mailto:');
      expect(page.html).not.toContain('tel:');
    },
    LONG_TIMEOUT,
  );

  test(
    '/contact and /contact/location lead on to that page, with what they were asked for',
    async () => {
      for (const [path, target] of [
        ['/contact?to=general&lang=ro', '/about?lang=ro&to=general#write'],
        ['/contact/location', '/about?subject=place#write'],
      ] as const) {
        const page = await visit(site, path, '198.51.100.21');
        expect([path, page.status]).toEqual([path, 301]);
        expect(page.headers.get('location')).toBe(`${site.origin}${target}`);
        expect(page.headers.get('set-cookie')).toBeNull();
        expect(page.html).toBe('');
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a post to either page answers 503 with that sentence and stores nothing',
    async () => {
      const before = await messageCount();
      const body = new URLSearchParams({
        name: 'Lia Example',
        email: 'lia.visitor@example.org',
        body: 'Bună ziua! Aș vrea să ajut la misiunea din vara viitoare.',
        website: '',
      });
      for (const path of ['/contact', '/contact/location']) {
        const answer = await post(site, path, body, { client: '198.51.100.22' });
        expect([path, answer.status]).toEqual([path, 503]);
        expect(textOf(answer.html)).toContain(translator('en')('contact.unavailable'));
      }
      expect(await messageCount()).toBe(before);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// The start of the site when its port is taken.
// ---------------------------------------------------------------------------------------------------------

describe('startSite on a port another process holds', () => {
  test(
    'binds a new free port and names it as the origin and WEB_ORIGIN',
    async () => {
      // Another process's listener on the port `freePort` gave, as when the port is taken before the start.
      const holder = createNetServer();
      await new Promise<void>((resolve) => holder.listen(0, '127.0.0.1', resolve));
      const held = holder.address();
      if (held === null || typeof held === 'string') throw new Error('The holder has no port');
      const heldOrigin = `http://127.0.0.1:${String(held.port)}`;
      let site: RunningSite | undefined;
      try {
        site = await startSite(held.port, {});
        expect(site.origin).not.toBe(heldOrigin);
        expect(process.env['WEB_ORIGIN']).toBe(site.origin);
        // The bundler's own client script, which the site's development server serves at its origin.
        const answer = await fetch(new URL('/@vite/client', site.origin));
        expect(answer.status).toBe(200);
      } finally {
        await site?.stop();
        vi.unstubAllEnvs();
        await new Promise<void>((resolve) =>
          holder.close(() => {
            resolve();
          }),
        );
      }
    },
    LONG_TIMEOUT,
  );
});
