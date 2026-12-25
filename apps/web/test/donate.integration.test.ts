/**
 * The donate action over HTTP against the built public site (docs/slices/P1-10.md, "Part 2: the contract", 1
 * to 5 and 7): the form of a page posts to `/donate`, the route counts the click beside the answer and passes
 * the visitor on to the provider with the same method and body, whatever the count does.
 *
 * The file starts the build of `apps/web` (`node .`, which runs `dist/server.mjs`), as
 * redirects.integration.test.ts does. The build must be current: run `npm run build -w @platform/web` before
 * this file. Each group starts the instance it asks and stops it, so that few run at once:
 * - a site behind a trusted proxy, which names the country in a header of its own;
 * - the same settings without a trusted proxy, and with one of another network than the visitor's;
 * - a trusted proxy and no setting for the country;
 * - no donate button;
 * - no database; one that takes connections and never answers; one that refuses the password.
 *
 * Nothing is sent to the provider: an answer of 307 is read and not followed. Every value is invented; the
 * addresses of the visitors are of the ranges kept for examples.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { withClient } from '../../../packages/db/src/client.ts';
import {
  type MigratedDatabase,
  migratedDatabase,
} from '../../../packages/db/test/support/database.ts';

const LONG_TIMEOUT = 120_000;
const WAIT = { timeout: 15_000, interval: 50 };

const ORIGIN = 'https://www.example.org';
const BUTTON = 'TESTBUTTON0001';
const PROVIDER = 'https://www.paypal.com/cgi-bin/webscr';
const BODY = `cmd=_s-xclick&hosted_button_id=${BUTTON}`;
const COUNTRY_HEADER = 'X-Example-Country';
const PROXIES = '127.0.0.1,::1';

/** A wrong password for `web_ro`: no line of a log may carry it. */
const WRONG_PASSWORD = 'wrong-password-of-the-donate-test';

/** The clicks of one address that are counted in an hour. */
const COUNTED_PER_HOUR = 20;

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
  const child = spawn(process.execPath, ['.'], {
    cwd: WEB_DIRECTORY,
    env: {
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
      DONATE_PAYPAL_BUTTON_ID: '',
      WEB_TRUSTED_PROXIES: '',
      WEB_COUNTRY_HEADER: '',
      ...settings,
      HOST: '127.0.0.1',
      PORT: String(port),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const chunks: string[] = [];
  child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
  child.stderr.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
  const instance: Instance = {
    origin: `http://127.0.0.1:${String(port)}`,
    child,
    output: () => chunks.join(''),
  };

  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`web stopped at its start:\n${instance.output()}`);
    }
    try {
      if ((await send(instance, { path: '/healthz' })).status === 200) return instance;
    } catch {
      // Not listening yet.
    }
    await sleep(100);
  }
  child.kill('SIGKILL');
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
  instance.child.kill('SIGKILL');
  await exited;
}

interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

interface Sent {
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}

/** One request through node:http, which sends the host and the path as given; no redirect is followed. */
function send(instance: Instance, sent: Sent): Promise<Answer> {
  return new Promise<Answer>((resolve, reject) => {
    const outgoing = httpRequest(
      instance.origin,
      {
        method: sent.method ?? 'GET',
        path: sent.path,
        headers: { host: new URL(ORIGIN).host, ...sent.headers },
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
    outgoing.end(sent.body);
  });
}

interface Click {
  /** The visitor's address, as the proxy names it. */
  client: string;
  /** The host the form's address carries. */
  from?: string;
  country?: string;
  /** Headers over those a browser sends from a page of the site; an empty one is left out. */
  headers?: Record<string, string>;
}

/** Presses the donate action as a browser posts its form from a page of the site. */
function donate(instance: Instance, click: Click): Promise<Answer> {
  const headers = Object.entries({
    origin: ORIGIN,
    referer: `${ORIGIN}/get-involved`,
    'content-type': 'application/x-www-form-urlencoded',
    'x-forwarded-for': click.client,
    [COUNTRY_HEADER]: click.country ?? '',
    ...click.headers,
  }).filter(([, value]) => value !== '');
  return send(instance, {
    method: 'POST',
    path: click.from === undefined ? '/donate' : `/donate?from=${encodeURIComponent(click.from)}`,
    headers: Object.fromEntries(headers),
    body: BODY,
  });
}

/** Expects an answer to pass the visitor on to the provider with the method and the body they sent. */
function expectPassedOn(answer: Answer): void {
  // 307 keeps the method and the body; a 302 or a 303 would reach the provider as a read of nothing.
  expect(answer.status).toBe(307);
  expect(answer.headers['location']).toBe(PROVIDER);
  expect(answer.headers['set-cookie']).toBeUndefined();
  expectNotKept(answer);
}

/** Expects an answer no cache keeps, so that the next click reaches the site and is counted. */
function expectNotKept(answer: Answer): void {
  expect(answer.headers['cache-control']).toBe('no-store');
}

interface Line {
  level?: string;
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

// ---------------------------------------------------------------------------------------------------------
// The database
// ---------------------------------------------------------------------------------------------------------

let database: MigratedDatabase;

beforeAll(async () => {
  if (!existsSync(new URL('../dist/server.mjs', import.meta.url))) {
    throw new Error('apps/web is not built: run npm run build -w @platform/web before this file');
  }
  database = await migratedDatabase({ environment: 'ci' });
}, LONG_TIMEOUT);

afterAll(async () => {
  await database.drop();
}, LONG_TIMEOUT);

/** The names in the `Vary` header of an answer, in the order it has them. */
function varyOf(answer: Answer): string[] {
  const value = answer.headers['vary'];
  return (typeof value === 'string' ? value : '').split(',').map((name) => name.trim());
}

interface Row {
  today: boolean;
  kind: string;
  country: string;
  referrer: string;
  count: number;
}

async function rows(): Promise<Row[]> {
  return withClient(database.urls.admin, async (client) => {
    const found = await client.query<Row>(
      `select day = (now() at time zone 'UTC')::date as today, kind, country, referrer,
              count::int as count
         from stat_counter order by country, referrer`,
    );
    return found.rows;
  });
}

/** The row of today that holds `count` clicks. */
function row(country: string, referrer: string, count = 1): Row {
  return { today: true, kind: 'donate', country, referrer, count };
}

async function untilRows(...expected: Row[]): Promise<void> {
  await vi.waitFor(async () => {
    expect(await rows()).toEqual(expected);
  }, WAIT);
}

/**
 * Waits until the clicks sent before this call are counted or passed over: one more click, of an address and
 * a host of its own, is sent and waited for, and its row is taken out. Any count still on its way is given a
 * moment more.
 */
let settles = 0;
async function settled(instance: Instance): Promise<void> {
  settles += 1;
  const mark = `mark-${String(settles)}.example`;
  await donate(instance, { client: `203.0.113.${String(settles)}`, from: mark });
  await vi.waitFor(async () => {
    expect((await rows()).map((counted) => counted.referrer)).toContain(mark);
  }, WAIT);
  await sleep(300);
  await withClient(database.urls.admin, (client) =>
    client.query('delete from stat_counter where referrer = $1', [mark]),
  );
}

beforeEach(async () => {
  await withClient(database.urls.admin, (client) => client.query('delete from stat_counter'));
});

// ---------------------------------------------------------------------------------------------------------
// Behind a trusted proxy that names the country
// ---------------------------------------------------------------------------------------------------------

describe('a site with the donate button, a database and a trusted proxy that names the country', () => {
  let site: Instance;

  beforeAll(async () => {
    site = await startWeb({
      DONATE_PAYPAL_BUTTON_ID: BUTTON,
      DATABASE_WEB_URL: database.urls.web,
      WEB_TRUSTED_PROXIES: PROXIES,
      WEB_COUNTRY_HEADER: COUNTRY_HEADER,
    });
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await stopWeb(site);
  }, LONG_TIMEOUT);

  test(
    'a click is passed on to the provider and counted once for the day, the country and the host',
    async () => {
      expectPassedOn(
        await donate(site, { client: '198.51.100.1', from: 'search.example', country: 'RO' }),
      );
      await untilRows(row('RO', 'search.example'));

      expectPassedOn(
        await donate(site, { client: '198.51.100.2', from: 'search.example', country: 'RO' }),
      );
      await untilRows(row('RO', 'search.example', 2));
    },
    LONG_TIMEOUT,
  );

  test(
    'a click without a host is counted with none: a page of the site is no host',
    async () => {
      expectPassedOn(await donate(site, { client: '198.51.100.3', country: 'ES' }));

      await untilRows(row('ES', ''));
    },
    LONG_TIMEOUT,
  );

  test(
    'what the header holds is a country only when it is the code of one',
    async () => {
      // `XX` and `T1` are what a proxy writes for unknown; `EU` and `UK` look like countries and are none.
      for (const country of ['XX', 'T1', 'EU', 'UK', 'ROU', 'R', 'Romania', '']) {
        expectPassedOn(
          await donate(site, { client: '198.51.100.4', from: 'no-country.example', country }),
        );
      }
      await donate(site, { client: '198.51.100.4', from: 'no-country.example', country: 'MD' });

      await untilRows(row('MD', 'no-country.example'), row('ZZ', 'no-country.example', 8));
    },
    LONG_TIMEOUT,
  );

  test(
    'a host out of form in the address is passed on, counted, and kept nowhere as it was written',
    async () => {
      const written = ['<b>secret-looking</b>', 'secret-looking.example/people', 's'.repeat(300)];
      for (const from of written) {
        expectPassedOn(await donate(site, { client: '198.51.100.5', from, country: 'RO' }));
      }

      await vi.waitFor(async () => {
        const counted = await rows();
        expect(counted.reduce((sum, one) => sum + one.count, 0)).toBe(written.length);
      }, WAIT);
      for (const from of written) {
        expect((await rows()).map((one) => one.referrer)).not.toContain(from);
        expect(site.output()).not.toContain(from);
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'the 21st click of an address in an hour is passed on and not counted; another address is',
    async () => {
      for (let number = 1; number <= COUNTED_PER_HOUR + 1; number += 1) {
        expectPassedOn(
          await donate(site, { client: '198.51.100.6', from: 'often.example', country: 'RO' }),
        );
      }
      await settled(site);
      expect(await rows()).toEqual([row('RO', 'often.example', COUNTED_PER_HOUR)]);

      await donate(site, { client: '198.51.100.7', from: 'often.example', country: 'RO' });
      await untilRows(row('RO', 'often.example', COUNTED_PER_HOUR + 1));
    },
    LONG_TIMEOUT,
  );

  test(
    'a post from another site, or one that says no origin, is refused and not counted',
    async () => {
      const refused = [
        { origin: 'https://other.example', referer: 'https://other.example/' },
        { origin: 'null', referer: '' },
        { origin: '', referer: 'https://other.example/' },
        { origin: '', referer: '' },
      ];
      for (const headers of refused) {
        const answer = await donate(site, { client: '198.51.100.8', country: 'RO', headers });
        expect([headers, answer.status]).toEqual([headers, 403]);
        expect(answer.headers['location']).toBeUndefined();
      }

      await settled(site);
      expect(await rows()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'a read of the address leads to the button on Donate, and is not counted',
    async () => {
      const answer = await send(site, { path: '/donate?from=search.example' });

      expect(answer.status).toBe(303);
      expectNotKept(answer);
      expect(new URL(String(answer.headers['location']), ORIGIN).href).toBe(
        `${ORIGIN}/get-involved#give`,
      );
      await settled(site);
      expect(await rows()).toEqual([]);
    },
    LONG_TIMEOUT,
  );

  test(
    'the button on Donate posts to the site and carries the other site the visitor came from',
    async () => {
      const drawn = async (referer: string): Promise<{ actions: string[]; page: Answer }> => {
        const page = await send(site, { path: '/get-involved', headers: { referer } });
        expect(page.status).toBe(200);
        const actions = [...page.body.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)]
          .filter(([, , inner = '']) => inner.includes(BUTTON))
          .map(([, attributes = '']) => /\saction="([^"]*)"/i.exec(attributes)?.[1] ?? '');
        expect(actions.length).toBeGreaterThan(0);
        return { actions: [...new Set(actions)], page };
      };

      const fromElsewhere = await drawn('https://search.example/results?q=secret-looking');
      expect(fromElsewhere.actions).toEqual(['/donate?from=search.example']);
      expect(fromElsewhere.page.body).not.toContain('secret-looking');
      // A browser asks the policy of the page at the post and again where the answer passes it on.
      const policy = String(fromElsewhere.page.headers['content-security-policy']);
      const formAction = policy.split(';').find((part) => part.trim().startsWith('form-action '));
      expect(formAction?.trim().split(/\s+/).slice(1).sort()).toEqual([
        "'self'",
        'https://www.paypal.com',
      ]);

      expect((await drawn(`${ORIGIN}/about`)).actions).toEqual(['/donate']);

      // The host goes on with a visitor who opened another page first: in the frame's link, then in the
      // address of the page it leads to, whose Referer is the site itself.
      const home = await send(site, {
        path: '/',
        headers: { referer: 'https://search.example/results' },
      });
      expect(home.body).toContain('href="/get-involved?from=search.example#give"');
      const second = await send(site, {
        path: '/get-involved?from=search.example',
        headers: { referer: `${ORIGIN}/` },
      });
      expect(second.body).toContain('action="/donate?from=search.example"');
    },
    LONG_TIMEOUT,
  );

  // Ruling 9: the form's address may name the host a visitor came from, so a shared cache must not give one
  // visitor's page to another. The error page has the frame of the site, and the action with it.
  test(
    'every page, the not-found page included, varies by the referrer; an answer that is no page does not',
    async () => {
      for (const path of ['/', '/get-involved', '/contact', '/an-address-without-a-page']) {
        const page = await send(site, { path });
        expect(page.headers['content-type']).toContain('text/html');
        // "Donate" of the frame leads to the head of that page, which alone holds the button.
        expect(page.body).toContain('href="/get-involved#give"');
        expect(page.body.includes(BUTTON), path).toBe(path === '/get-involved');
        expect([path, varyOf(page)]).toEqual([path, ['Accept-Language', 'Cookie', 'Referer']]);
      }
      expect((await send(site, { path: '/robots.txt' })).headers['vary']).toBeUndefined();
    },
    LONG_TIMEOUT,
  );

  test('the log names no visitor: neither an address nor the host they came from', () => {
    // The tests above sent every one of these.
    expect(site.output()).not.toMatch(/198\.51\.100\.|203\.0\.113\./);
    expect(site.output()).not.toContain('search.example');
    expect(site.output()).not.toContain('often.example');
  });
});

// ---------------------------------------------------------------------------------------------------------
// Other settings
// ---------------------------------------------------------------------------------------------------------

describe.each([
  ['a site that trusts no proxy', ''],
  ['a site whose trusted proxies are another network than the sender', '10.0.0.0/8'],
])('%s', (_name, proxies) => {
  let site: Instance;

  beforeAll(async () => {
    site = await startWeb({
      DONATE_PAYPAL_BUTTON_ID: BUTTON,
      DATABASE_WEB_URL: database.urls.web,
      WEB_TRUSTED_PROXIES: proxies,
      WEB_COUNTRY_HEADER: COUNTRY_HEADER,
    });
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await stopWeb(site);
  }, LONG_TIMEOUT);

  test(
    'takes neither a country nor an address from the headers of a visitor',
    async () => {
      // Each click says it is of another address; all come from one, whose twenty are counted.
      for (let number = 1; number <= COUNTED_PER_HOUR + 2; number += 1) {
        expectPassedOn(
          await donate(site, {
            client: `198.51.100.${String(number)}`,
            from: 'search.example',
            country: 'RO',
          }),
        );
      }

      await untilRows(row('ZZ', 'search.example', COUNTED_PER_HOUR));
      await sleep(500);
      expect(await rows()).toEqual([row('ZZ', 'search.example', COUNTED_PER_HOUR)]);
    },
    LONG_TIMEOUT,
  );
});

describe('a site without the setting of the country', () => {
  let site: Instance;

  beforeAll(async () => {
    site = await startWeb({
      DONATE_PAYPAL_BUTTON_ID: BUTTON,
      DATABASE_WEB_URL: database.urls.web,
      WEB_TRUSTED_PROXIES: PROXIES,
    });
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await stopWeb(site);
  }, LONG_TIMEOUT);

  test(
    'reads no country, whatever header a trusted proxy sends',
    async () => {
      await donate(site, {
        client: '198.51.100.1',
        country: 'RO',
        headers: { 'CF-IPCountry': 'RO' },
      });

      await untilRows(row('ZZ', ''));
    },
    LONG_TIMEOUT,
  );
});

describe('a site without a donate button', () => {
  let site: Instance;

  beforeAll(async () => {
    site = await startWeb({
      DATABASE_WEB_URL: database.urls.web,
      WEB_TRUSTED_PROXIES: PROXIES,
    });
  }, LONG_TIMEOUT);

  afterAll(async () => {
    await stopWeb(site);
  }, LONG_TIMEOUT);

  test(
    'draws no donate action, and its pages do not vary by the referrer',
    async () => {
      const page = await send(site, { path: '/' });

      expect(page.status).toBe(200);
      expect(page.body).not.toContain('action="/donate');
      expect(varyOf(page)).toEqual(['Accept-Language', 'Cookie']);
    },
    LONG_TIMEOUT,
  );

  test(
    'answers 404 at the address, to a post and to a read, and counts nothing',
    async () => {
      const posted = await donate(site, { client: '198.51.100.1', from: 'search.example' });
      expect(posted.status).toBe(404);
      expect(posted.headers['location']).toBeUndefined();
      expectNotKept(posted);
      const read = await send(site, { path: '/donate' });
      expect(read.status).toBe(404);
      expectNotKept(read);

      await sleep(500);
      expect(await rows()).toEqual([]);
    },
    LONG_TIMEOUT,
  );
});

// ---------------------------------------------------------------------------------------------------------
// Giving does not wait for counting
// ---------------------------------------------------------------------------------------------------------

describe('giving does not wait for counting', () => {
  const settings = { DONATE_PAYPAL_BUTTON_ID: BUTTON, WEB_TRUSTED_PROXIES: PROXIES };

  async function withSite(
    extra: Record<string, string>,
    work: (site: Instance) => Promise<void>,
  ): Promise<void> {
    const site = await startWeb({ ...settings, ...extra });
    try {
      await work(site);
    } finally {
      await stopWeb(site);
    }
  }

  test(
    'without a database the visitor is passed on, and nothing is said to have failed',
    async () => {
      await withSite({}, async (site) => {
        expectPassedOn(await donate(site, { client: '198.51.100.1', from: 'search.example' }));
        await sleep(300);
        expect(
          linesOf(site.output()).filter((line) => ['warn', 'error'].includes(line.level ?? '')),
        ).toEqual([]);
      });
    },
    LONG_TIMEOUT,
  );

  test(
    'a database that takes the connection and never answers holds no visitor up',
    async () => {
      const sockets = new Set<Socket>();
      const silent = createServer((socket) => {
        sockets.add(socket);
        socket.on('error', () => undefined);
      });
      await new Promise<void>((resolve) => {
        silent.listen(0, '127.0.0.1', resolve);
      });
      try {
        const address = silent.address();
        if (address === null || typeof address === 'string') throw new Error('no port');
        const url = new URL(database.urls.web);
        url.hostname = '127.0.0.1';
        url.port = String(address.port);
        await withSite({ DATABASE_WEB_URL: url.href }, async (site) => {
          // More clicks than the pool has connections, so that none waits for one either.
          const began = performance.now();
          const answers = await Promise.all(
            Array.from({ length: 8 }, (_, number) =>
              donate(site, { client: `198.51.100.${String(number + 1)}` }),
            ),
          );
          const took = performance.now() - began;

          for (const answer of answers) expectPassedOn(answer);
          // The pool gives a connection up after ten seconds: an answer that waited would come after them.
          expect(took).toBeLessThan(5_000);
          // The count was begun: the listener was reached.
          await vi.waitFor(() => {
            expect(sockets.size).toBeGreaterThan(0);
          }, WAIT);
        });
      } finally {
        for (const socket of sockets) socket.destroy();
        await new Promise<void>((resolve) => {
          silent.close(() => {
            resolve();
          });
        });
      }
    },
    LONG_TIMEOUT,
  );

  test(
    'a count that fails is logged by its name and code, and the visitor is passed on',
    async () => {
      const url = new URL(database.urls.web);
      url.password = WRONG_PASSWORD;
      await withSite({ DATABASE_WEB_URL: url.href }, async (site) => {
        expectPassedOn(await donate(site, { client: '198.51.100.1', from: 'search.example' }));

        await vi.waitFor(() => {
          const failures = linesOf(site.output()).filter((line) => line.code === '28P01');
          expect(failures).toHaveLength(1);
          expect(failures[0]?.error).toEqual(expect.any(String));
        }, WAIT);
        // Never the message of the failure, the password, the visitor or where they came from.
        expect(site.output()).not.toMatch(
          /password authentication|wrong-password|198\.51\.100\.|search\.example/,
        );
      });
    },
    LONG_TIMEOUT,
  );
});
