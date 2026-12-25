/**
 * Acceptance tests 21 to 23 of docs/slices/P1-15.md (decision 12, decision 21): the redirects from old
 * addresses, over HTTP against the built public site, so that the whole middleware sequence answers.
 *
 * The integration settings compile no `.astro` file, so the file starts the build of `apps/web` (`node .`,
 * which runs `dist/server.mjs`) as apps/app/test/guardian.integration.test.ts starts the build of `app`.
 * The build must be current: run `npm run build -w @platform/web` before this file.
 *
 * Two databases, each migrated and seeded:
 * - `mapped`: the seed's five redirects and three more, written as the superuser before any instance
 *   starts: `/about` to `/mission` and `/` to `/mission`, so that the map holds sources the step passes
 *   over (ruling 9 of "After the review: part 1"), and `LEGACY_LANG` to a target the table takes and
 *   `isRedirectTarget` refuses, as it names `lang` twice (ruling 12).
 * - `bare`: the same seed with every redirect deleted, so that an unknown address is answered by the same
 *   build with an empty map.
 *
 * Five instances of the service:
 * - `main`: `mapped` through `web_ro`.
 * - `plain`: `bare` through `web_ro`.
 * - `counted`: `mapped` through a listener of the test that passes every byte on to the database and keeps
 *   what the service sends, so that the reads of the view `redirect_public` are counted.
 * - `refused`: `mapped` with a wrong password for `web_ro`: every read is refused (28P01).
 * - `none`: no `DATABASE_WEB_URL`.
 *
 * Every value is invented.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { redirectSource } from '../../../packages/core/src/redirects.ts';
import { withClient } from '../../../packages/db/src/client.ts';
import { SEED_REDIRECTS } from '../../../packages/db/src/seed/data.ts';
import { seed } from '../../../packages/db/src/seed/seed.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';
import { translator } from '../../../packages/i18n/src/index.ts';

const LONG_TIMEOUT = 180_000;

/** The public origin of every instance: what a redirect's `Location` begins with. */
const ORIGIN = 'https://www.example.org';

/** The language the browser asks for. */
const BROWSER_LANGUAGE = 'en-GB,en;q=0.9';

/** A request id sent with the requests whose answers are compared byte for byte. */
const REQUEST_ID = 'redirects-test-0001';

/** The view the service reads the map from: the only object of the map `web_ro` may read. */
const VIEW = 'redirect_public';

/** A wrong password for `web_ro`: no line of a log may carry it. */
const WRONG_PASSWORD = 'wrong-password-of-the-redirects-test';

/** An address no redirect names and no route answers. */
const UNKNOWN = '/no-such-old-address-anywhere';

/**
 * An address the redirects step leaves before it reads the map: at 501 code points it is longer than
 * `REDIRECT_SOURCE_MAX`, so `redirectSource` gives `null`. (An escaped `?` would do as well for the step,
 * but the server answers such a path with a 400, not the not-found page.)
 */
const PASSED_OVER = `/${'a'.repeat(500)}`;

/**
 * The headers of the not-found answer of a read by name, as the build gives them with an empty map: all but
 * the date and the connection's own (`connection`, `keep-alive`, `transfer-encoding`), which node:http
 * writes for every answer.
 */
const NOT_FOUND_HEADERS: readonly string[] = [
  'content-language',
  'content-security-policy',
  'content-type',
  'cross-origin-opener-policy',
  'permissions-policy',
  'referrer-policy',
  'strict-transport-security',
  'vary',
  'x-content-type-options',
  'x-request-id',
];

/** The headers node:http writes for the connection, whatever the service answers. */
const CONNECTION_HEADERS: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
]);

/** A source whose row leads to a target the table takes and the middleware refuses (ruling 12). */
const LEGACY_LANG = '/legacy-lang-example';

/** That row's target: `lang` named twice. */
const TWICE_NAMED = '/about?lang=ro&lang=es';

const NOT_FOUND_TITLE = translator('en')('error.notFound.title');

const WEB_DIRECTORY = fileURLToPath(new URL('..', import.meta.url));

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

/**
 * Starts the built service with `settings` and waits for its probe. The runner's database addresses are set
 * empty first, so that the instance inherits none of them.
 */
async function startWeb(settings: Record<string, string>): Promise<Instance> {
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
    WEB_ORIGIN: ORIGIN,
    APP_ORIGIN: 'https://app.example.org',
    ORG_NAME: 'Example Mission',
    WEB_ROBOTS: 'index',
    ...settings,
    HOST: '127.0.0.1',
    PORT: String(port),
  };
  const child = spawn(process.execPath, ['.'], {
    cwd: WEB_DIRECTORY,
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
      throw new Error(`web stopped at its start:\n${instance.output()}`);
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
  throw new Error(`web did not answer its probe within 60 seconds:\n${instance.output()}`);
}

async function stopWeb(instance: Instance | undefined): Promise<void> {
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
  method?: 'GET' | 'HEAD' | 'POST';
  path: string;
  headers?: Record<string, string>;
}

/** One request through node:http, which sends the path as given; redirects are not followed. */
function send(instance: Instance, sent: Sent): Promise<Answer> {
  const url = new URL(sent.path, instance.origin);
  return new Promise<Answer>((resolve, reject) => {
    const outgoing = httpRequest(
      url,
      {
        method: sent.method ?? 'GET',
        headers: { 'accept-language': BROWSER_LANGUAGE, ...sent.headers },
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
    outgoing.end();
  });
}

function get(instance: Instance | undefined, path: string): Promise<Answer> {
  return send(running(instance), { path, headers: { 'x-request-id': REQUEST_ID } });
}

function headerOf(answer: Answer, name: string): string | undefined {
  const value = answer.headers[name.toLowerCase()];
  return Array.isArray(value) ? value.join(', ') : value;
}

/** The headers of an answer that are the same for the same request: all but the date. */
function stableHeaders(answer: Answer): Record<string, string | string[] | undefined> {
  return Object.fromEntries(Object.entries(answer.headers).filter(([name]) => name !== 'date'));
}

/** The `<title>` of a page. */
function titleOf(html: string): string | undefined {
  return /<title>([^<]*)<\/title>/i.exec(html)?.[1];
}

interface Line {
  level?: string;
  msg?: string;
  error?: unknown;
  code?: unknown;
}

/** The lines of a log that are JSON objects. */
function linesOf(output: string): Line[] {
  const lines: Line[] = [];
  for (const text of output.split('\n')) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === 'object' && parsed !== null) lines.push(parsed);
    } catch {
      // Not a line of the logger.
    }
  }
  return lines;
}

/** The lines of a log about the redirects. */
function redirectLines(output: string): Line[] {
  return linesOf(output).filter((line) => /redirect/i.test(line.msg ?? ''));
}

// ---------------------------------------------------------------------------------------------------------
// A listener that passes the service's connections on to the database and keeps what the service sends
// ---------------------------------------------------------------------------------------------------------

interface Relay {
  server: Server;
  port: number;
  /** How many times the service has sent the text `text` to the database, over every connection. */
  count: (text: string) => number;
}

async function relayTo(host: string, port: number): Promise<Relay> {
  const streams: Buffer[][] = [];
  const sockets = new Set<Socket>();
  const server = createServer((client: Socket) => {
    const sent: Buffer[] = [];
    streams.push(sent);
    const upstream = connect(port, host);
    sockets.add(client);
    sockets.add(upstream);
    client.on('data', (chunk: Buffer) => {
      sent.push(chunk);
      upstream.write(chunk);
    });
    upstream.on('data', (chunk: Buffer) => client.write(chunk));
    const close = (): void => {
      client.destroy();
      upstream.destroy();
    };
    client.on('close', close);
    upstream.on('close', close);
    client.on('error', close);
    upstream.on('error', close);
  });
  server.on('close', () => {
    for (const socket of sockets) socket.destroy();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no relay');
  return {
    server,
    port: address.port,
    count: (text) =>
      streams.reduce(
        (total, chunks) => total + Buffer.concat(chunks).toString('latin1').split(text).length - 1,
        0,
      ),
  };
}

// ---------------------------------------------------------------------------------------------------------
// The databases and the instances
// ---------------------------------------------------------------------------------------------------------

let mapped: MigratedDatabase | undefined;
let bare: MigratedDatabase | undefined;
let relay: Relay | undefined;
let main: Instance | undefined;
let plain: Instance | undefined;
let counted: Instance | undefined;
let refused: Instance | undefined;
let none: Instance | undefined;

/** The running instance; fails the test when it did not start. */
function running(instance: Instance | undefined): Instance {
  if (instance === undefined) throw new Error('the instance did not start');
  return instance;
}

function database(value: MigratedDatabase | undefined): MigratedDatabase {
  if (value === undefined) throw new Error('the database was not made');
  return value;
}

beforeAll(async () => {
  if (!existsSync(new URL('../dist/server.mjs', import.meta.url))) {
    throw new Error('apps/web is not built: run npm run build -w @platform/web before this file');
  }
  [mapped, bare] = await Promise.all([
    migratedDatabase({ environment: 'ci' }),
    migratedDatabase({ environment: 'ci' }),
  ]);
  const withMap = mapped;
  const without = bare;
  await Promise.all([
    seed({ adminUrl: withMap.urls.admin }),
    seed({ adminUrl: without.urls.admin }),
  ]);
  await withClient(withMap.urls.admin, async (client) => {
    await client.query(
      `insert into redirect (source, target) values ($1, $2), ($3, $4), ($5, $6)`,
      ['/about', '/mission', '/', '/mission', LEGACY_LANG, TWICE_NAMED],
    );
  });
  await withClient(without.urls.admin, async (client) => {
    await client.query('delete from redirect');
  });

  const web = new URL(withMap.urls.web);
  relay = await relayTo(web.hostname, Number(web.port === '' ? '5432' : web.port));
  const relayed = new URL(withMap.urls.web);
  relayed.hostname = '127.0.0.1';
  relayed.port = String(relay.port);
  const wrong = new URL(withMap.urls.web);
  wrong.password = WRONG_PASSWORD;

  [main, plain, counted, refused, none] = await Promise.all([
    startWeb({ DATABASE_WEB_URL: withMap.urls.web }),
    startWeb({ DATABASE_WEB_URL: without.urls.web }),
    startWeb({ DATABASE_WEB_URL: relayed.href }),
    startWeb({ DATABASE_WEB_URL: wrong.href }),
    startWeb({}),
  ]);
}, LONG_TIMEOUT);

afterAll(async () => {
  await Promise.all([
    stopWeb(main),
    stopWeb(plain),
    stopWeb(counted),
    stopWeb(refused),
    stopWeb(none),
  ]);
  const open = relay?.server;
  if (open !== undefined) {
    await new Promise<void>((resolve) => {
      open.close(() => {
        resolve();
      });
    });
  }
  await Promise.all([mapped?.drop(), bare?.drop()]);
}, LONG_TIMEOUT);

// ---------------------------------------------------------------------------------------------------------
// Acceptance 21
// ---------------------------------------------------------------------------------------------------------

/** What every hit answers: 301 to `target` on the public origin, cached a day, nothing else. */
function expectMoved(answer: Answer, target: string): void {
  expect(answer.status).toBe(301);
  expect(headerOf(answer, 'location')).toBe(`${ORIGIN}${target}`);
  expect(headerOf(answer, 'cache-control')).toBe('public, max-age=86400');
  expect(answer.body).toBe('');
  expect(headerOf(answer, 'set-cookie')).toBeUndefined();
  expect(headerOf(answer, 'content-language')).toBeUndefined();
}

describe('acceptance 21: the seed redirects', () => {
  test('21: the seed holds the five redirects of decision 21', () => {
    expect(SEED_REDIRECTS.map((row) => [row.source, row.target])).toEqual([
      ['/old-about-us', '/about'],
      ['/ro/despre-noi', '/about?lang=ro'],
      ['/?page_id=12', '/mission'],
      ['/2019-mission-trip', '/mission'],
      ['/gone', '/no-such-page'],
    ]);
  });

  test('21: GET /old-about-us/ answers 301 to the About page, a day cached, with no body, cookie or language', async () => {
    expectMoved(await get(main, '/old-about-us/'), '/about');
  });

  test('21: the old address in capitals and without its slash gives the same answer', async () => {
    expectMoved(await get(main, '/Old-About-Us'), '/about');
    expectMoved(await get(main, '/old-about-us'), '/about');
  });

  test('21: HEAD /old-about-us/ answers the same', async () => {
    const answer = await send(running(main), { method: 'HEAD', path: '/old-about-us/' });
    expectMoved(answer, '/about');
  });

  test('21: POST /old-about-us/ answers 405 as an unknown address does', async () => {
    const posted = await send(running(main), {
      method: 'POST',
      path: '/old-about-us/',
      headers: { origin: ORIGIN },
    });
    const unknown = await send(running(main), {
      method: 'POST',
      path: `${UNKNOWN}/`,
      headers: { origin: ORIGIN },
    });
    expect(posted.status).toBe(405);
    expect(headerOf(posted, 'location')).toBeUndefined();
    expect(posted.status).toBe(unknown.status);
    expect(headerOf(posted, 'allow')).toBe(headerOf(unknown, 'allow'));
  });

  test('21: /ro/despre-noi leads to /about?lang=ro', async () => {
    expectMoved(await get(main, '/ro/despre-noi'), '/about?lang=ro');
    expectMoved(await get(main, '/ro/despre-noi/'), '/about?lang=ro');
  });

  // The mission is a part of the home page (docs/slices/P1-22.md, "Every old address of the site"): a target that has
  // gone elsewhere itself is passed over, so the old address is answered with one step.
  test('21: /2019-mission-trip leads to the mission on the home page in one step', async () => {
    expectMoved(await get(main, '/2019-mission-trip/'), '/#mission');
  });

  test('21: /?page_id=12 leads there too, other parameters beside it ignored', async () => {
    expectMoved(await get(main, '/?page_id=12'), '/#mission');
    expectMoved(await get(main, '/?page_id=12&utm_source=example'), '/#mission');
  });

  test('21: an address of the site that has gone elsewhere answers the same, whatever the map holds', async () => {
    for (const instance of [main, plain]) {
      expectMoved(await get(instance, '/mission'), '/#mission');
      expectMoved(await get(instance, '/calendar?month=2027-08'), '/rules?month=2027-08');
      expectMoved(
        await get(instance, '/contact/location?lang=ro'),
        '/about?lang=ro&subject=place#write',
      );
    }
  });

  test('21: /?page_id=13 answers the home page', async () => {
    const home = await get(main, '/');
    const answer = await get(main, '/?page_id=13');
    expect(home.status).toBe(200);
    expect(answer.status).toBe(200);
    expect(headerOf(answer, 'location')).toBeUndefined();
    expect(titleOf(answer.body)).toBeDefined();
    expect(titleOf(answer.body)).toBe(titleOf(home.body));
  });

  test('21: /gone, whose target is no page, answers the not-found page', async () => {
    const answer = await get(main, '/gone');
    const unknown = await get(main, UNKNOWN);
    expect(answer.status).toBe(404);
    expect(headerOf(answer, 'location')).toBeUndefined();
    expect(answer.body).toContain(NOT_FOUND_TITLE);
    expect(answer.body).toBe(unknown.body);
  });

  test('21: an unknown address is answered as an address the step passes over before it reads the map', async () => {
    const miss = await get(main, UNKNOWN);
    expect(miss.status).toBe(404);
    expect(miss.body).toContain(NOT_FOUND_TITLE);
    expect(headerOf(miss, 'location')).toBeUndefined();
    expect(headerOf(miss, 'set-cookie')).toBeUndefined();

    // Ruling 11 of "After the review: part 1": a miss is compared with answers the step's miss path does
    // not make. A fixed list of the not-found answer's headers fails when anything on the miss path adds,
    // drops or changes a header, which an answer of the same build that also passes through the step would
    // not show. The body is compared with the answer of `PASSED_OVER`, which the step leaves before it
    // reads the map, and with the answer of the instance whose map is empty: it fails when the miss path
    // answers with another page or status.
    const names = Object.keys(stableHeaders(miss)).filter((name) => !CONNECTION_HEADERS.has(name));
    expect(names.sort()).toEqual(NOT_FOUND_HEADERS);
    expect(headerOf(miss, 'content-type')).toBe('text/html');
    expect(headerOf(miss, 'content-language')).toBe('en');
    expect(headerOf(miss, 'vary')).toBe('Accept-Language, Cookie');
    expect(headerOf(miss, 'x-request-id')).toBe(REQUEST_ID);

    const passedOver = await get(main, PASSED_OVER);
    const withoutMap = await get(plain, UNKNOWN);
    for (const other of [passedOver, withoutMap]) {
      expect(other.status).toBe(miss.status);
      expect(other.body).toBe(miss.body);
      expect(stableHeaders(other)).toEqual(stableHeaders(miss));
    }
  });

  test('21: the seed sources answer the not-found page on the instance whose map is empty', async () => {
    const answer = await get(plain, '/old-about-us/');
    expect(answer.status).toBe(404);
    expect(headerOf(answer, 'location')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------------------------------------
// Rulings 9 and 12 of "After the review: part 1"
// ---------------------------------------------------------------------------------------------------------

describe('ruling 9: a source that is a path of the site never answers', () => {
  test('9: /about is never redirected, though the map holds it', async () => {
    const answer = await get(main, '/about');
    expect(answer.status).toBe(200);
    expect(headerOf(answer, 'location')).toBeUndefined();
    expect(answer.body).not.toContain(NOT_FOUND_TITLE);
  });

  test('9: /About, which the router does not match, answers the not-found page, not the map', async () => {
    const unknown = await get(main, UNKNOWN);
    for (const path of ['/About', '/ABOUT/', '/About/']) {
      const answer = await get(main, path);
      expect(answer.status).toBe(404);
      expect(headerOf(answer, 'location')).toBeUndefined();
      expect(answer.body).toBe(unknown.body);
    }
  });

  test('9: an address on the root read as the root answers the home page, though the map holds /', async () => {
    const home = await get(main, '/');
    expect(home.status).toBe(200);
    expect(headerOf(home, 'location')).toBeUndefined();
    for (const path of ['/?page_id=x', '/?page_id=12&p=3', '/?p=']) {
      const answer = await get(main, path);
      expect(answer.status).toBe(200);
      expect(headerOf(answer, 'location')).toBeUndefined();
      expect(titleOf(answer.body)).toBe(titleOf(home.body));
    }
  });
});

describe('ruling 12: a target the table takes and the middleware refuses', () => {
  test('12: the row is in the table, and its source answers the not-found page', async () => {
    const stored = await withClient(database(mapped).urls.admin, (client) =>
      client.query<{ target: string }>('select target from redirect where source = $1', [
        LEGACY_LANG,
      ]),
    );
    expect(stored.rows.map((row) => row.target)).toEqual([TWICE_NAMED]);

    const unknown = await get(main, UNKNOWN);
    const answer = await get(main, LEGACY_LANG);
    expect(answer.status).toBe(404);
    expect(headerOf(answer, 'location')).toBeUndefined();
    expect(answer.body).toBe(unknown.body);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Acceptance 22
// ---------------------------------------------------------------------------------------------------------

describe('acceptance 22: reading the map', () => {
  test('22: the map is read once however many requests miss, and later rows wait for the next read', async () => {
    const instance = running(counted);
    const counter = relay;
    if (counter === undefined) throw new Error('no relay');
    expect(counter.count(VIEW)).toBe(0);

    const misses = Array.from({ length: 12 }, (_, index) =>
      send(instance, { path: `${UNKNOWN}-${String(index)}` }),
    );
    for (const answer of await Promise.all(misses)) expect(answer.status).toBe(404);
    for (let index = 0; index < 5; index += 1) {
      expect((await send(instance, { path: `${UNKNOWN}-again-${String(index)}` })).status).toBe(
        404,
      );
    }
    expectMoved(await send(instance, { path: '/old-about-us/' }), '/about');
    expect(counter.count(VIEW)).toBe(1);

    // A row written after the read is not seen until the map is read again, 300 seconds later.
    await withClient(database(mapped).urls.admin, async (client) => {
      await client.query(`insert into redirect (source, target) values ($1, $2)`, [
        '/late-old-address',
        '/about',
      ]);
    });
    const late = await send(instance, { path: '/late-old-address' });
    expect(late.status).toBe(404);
    expect(counter.count(VIEW)).toBe(1);
  });

  test('22: a refused read is logged by name and code, without the driver message, and the request answers the not-found page', async () => {
    const instance = running(refused);
    const answer = await send(instance, { path: '/old-about-us/' });
    expect(answer.status).toBe(404);
    expect(headerOf(answer, 'location')).toBeUndefined();
    expect(answer.body).toContain(NOT_FOUND_TITLE);

    // The log reaches the test through a pipe, which may deliver the line after the answer.
    const deadline = Date.now() + 5_000;
    let failed = redirectLines(instance.output()).filter((line) => line.code === '28P01');
    while (failed.length === 0 && Date.now() < deadline) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 50);
      });
      failed = redirectLines(instance.output()).filter((line) => line.code === '28P01');
    }
    expect(failed.length).toBeGreaterThan(0);
    for (const line of failed) {
      expect(line.level).toBe('error');
      expect(typeof line.error).toBe('string');
      expect(line.error).not.toBe('');
    }
    const output = instance.output();
    expect(output).not.toMatch(/password authentication failed/i);
    expect(output).not.toContain(WRONG_PASSWORD);
    expect(output).not.toContain('web_ro');
  });

  test('22: without DATABASE_WEB_URL no read is made and every old address is unknown', async () => {
    const instance = running(none);
    for (const source of ['/old-about-us/', '/ro/despre-noi', '/?page_id=12']) {
      const answer = await send(instance, { path: source });
      expect(headerOf(answer, 'location')).toBeUndefined();
      expect(answer.status).toBe(source.startsWith('/?') ? 200 : 404);
    }
    expect(redirectLines(instance.output())).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Acceptance 23
// ---------------------------------------------------------------------------------------------------------

describe('acceptance 23: the sitemap', () => {
  test('23: the sitemap lists no source the map answers', async () => {
    const answer = await get(main, '/sitemap.xml');
    expect(answer.status).toBe(200);
    const locations = [...answer.body.matchAll(/<loc>([^<]*)<\/loc>/g)].map(
      (match) => match[1] ?? '',
    );
    expect(locations).toContain(`${ORIGIN}/about`);

    // Every address the sitemap lists is answered by its page, never by the map; the map holds two of
    // them (`/about` and `/`), so the step's passing over a path of the site is what this reads.
    const stored = await withClient(database(mapped).urls.admin, (client) =>
      client.query<{ source: string }>('select source from redirect'),
    );
    const sources = new Set(stored.rows.map((row) => row.source));
    let listedSources = 0;
    for (const location of locations) {
      const url = new URL(location.replaceAll('&amp;', '&'));
      expect(url.origin).toBe(ORIGIN);
      const listed = await get(main, `${url.pathname}${url.search}`);
      expect(listed.status, `${url.pathname}${url.search}`).toBe(200);
      expect(headerOf(listed, 'location')).toBeUndefined();
      const source = redirectSource(url.pathname, url.searchParams);
      if (source !== null && sources.has(source)) listedSources += 1;
      expect(location).not.toMatch(/page_id|[?&]p=/);
    }
    expect(listedSources).toBeGreaterThan(0);
    for (const word of ['old-about-us', 'despre-noi', '2019-mission-trip', '/gone']) {
      expect(answer.body).not.toContain(word);
    }
  });
});
