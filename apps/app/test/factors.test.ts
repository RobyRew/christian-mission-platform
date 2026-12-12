/**
 * The second factor of a session (docs/slices/P0-02c.md, decision 21; acceptance 32 to 35): the reader of
 * the provider's Management API, against a stand-in of that API written here, and the cache of its answers
 * per account; and the second factor of an account found by its email (docs/slices/P1-02.md, part 2, ruling
 * 17), whose other rules roles.render.test.ts tests. The helper's testing module answers nothing of second
 * factors, so the stand-in is this file's own. Every value is invented.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  factorCache,
  findAccountByEmail,
  managementFactors,
  ProviderUnavailable,
} from '../src/factors.ts';
import type { Session } from '../src/guard.ts';

const READER_ID = 'reader-id-example';
const READER_SECRET = 'reader-secret-0f3c9a7e5d1b';
const RESOURCE = 'https://default.logto.app/api';
const BODY_MARKER = 'body-marker-7d2e41';

interface Entry {
  id: string;
  type: string;
  createdAt: string;
}

/**
 * What an endpoint does. `status` is the token endpoint's alone: a token in form under a status other
 * than 200, kept among the tokens the list takes.
 */
type Mode = 'ok' | 'refuse' | 'fail' | 'shape' | 'hang' | 'status';

interface Seen {
  method: string;
  /** The path as it arrived, before any decoding. */
  rawPath: string;
  authorization: string | undefined;
  body: string;
}

interface StandIn {
  origin: string;
  seen: Seen[];
  /** The access tokens the stand-in gave. */
  tokens: string[];
  /** The entries of each account the stand-in knows; an account not in the map answers 404. */
  accounts: Map<string, Entry[]>;
  /** The account each primary email names, for the search of `/api/users`. */
  emails: Map<string, string>;
  /** What each endpoint does, and how long it waits before it answers. */
  token: { mode: Mode; expiresIn: number; delayMs: number };
  list: { mode: Mode; delayMs: number };
  close(): Promise<void>;
}

const servers: Server[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => {
            resolve();
          });
        }),
    ),
  );
});

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', reject);
  });
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
}

/** The client's id and secret, from HTTP Basic or from the form. */
function credentials(
  request: IncomingMessage,
  form: URLSearchParams,
): [string, string] | undefined {
  const header = request.headers.authorization ?? '';
  if (header.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    if (colon === -1) return undefined;
    return [
      decodeURIComponent(decoded.slice(0, colon)),
      decodeURIComponent(decoded.slice(colon + 1)),
    ];
  }
  const id = form.get('client_id');
  const secret = form.get('client_secret');
  return id === null || secret === null ? undefined : [id, secret];
}

/** A stand-in of the provider's token endpoint and of the factor list of its Management API. */
async function startStandIn(): Promise<StandIn> {
  const state: Omit<StandIn, 'origin' | 'close'> = {
    seen: [],
    tokens: [],
    accounts: new Map(),
    emails: new Map(),
    token: { mode: 'ok', expiresIn: 3600, delayMs: 0 },
    list: { mode: 'ok', delayMs: 0 },
  };
  const server = createServer((request, response) => {
    void (async () => {
      const rawPath = request.url ?? '/';
      const body = await readBody(request);
      state.seen.push({
        method: request.method ?? 'GET',
        rawPath,
        authorization: request.headers.authorization,
        body,
      });
      if (request.method === 'POST' && rawPath === '/oidc/token') {
        await pause(state.token.delayMs);
        const mode = state.token.mode;
        if (mode === 'hang') return;
        if (mode === 'refuse') {
          json(response, 401, { code: 'oidc.invalid_client', message: BODY_MARKER });
          return;
        }
        if (mode === 'fail') {
          json(response, 500, { message: BODY_MARKER });
          return;
        }
        if (mode === 'status') {
          const token = `access-token-${String(state.tokens.length + 1)}-a91f`;
          state.tokens.push(token);
          json(response, 400, { access_token: token, expires_in: state.token.expiresIn });
          return;
        }
        const form = new URLSearchParams(body);
        const pair = credentials(request, form);
        if (
          form.get('grant_type') !== 'client_credentials' ||
          pair?.[0] !== READER_ID ||
          pair[1] !== READER_SECRET ||
          form.get('resource') !== RESOURCE
        ) {
          json(response, 401, { code: 'oidc.invalid_client', message: BODY_MARKER });
          return;
        }
        const token = `access-token-${String(state.tokens.length + 1)}-a91f`;
        state.tokens.push(token);
        json(response, 200, {
          access_token: token,
          expires_in: state.token.expiresIn,
          token_type: 'Bearer',
          scope: 'all',
        });
        return;
      }
      const match = /^\/api\/users\/([^/]+)\/mfa-verifications$/.exec(rawPath);
      if (request.method === 'GET' && match?.[1] !== undefined) {
        await pause(state.list.delayMs);
        const mode = state.list.mode;
        if (mode === 'hang') return;
        const bearer = (request.headers.authorization ?? '').replace(/^Bearer /, '');
        if (mode === 'refuse' || !state.tokens.includes(bearer)) {
          json(response, 401, { code: 'auth.unauthorized', message: BODY_MARKER });
          return;
        }
        if (mode === 'fail') {
          json(response, 500, { message: BODY_MARKER });
          return;
        }
        if (mode === 'shape') {
          json(response, 200, { verifications: BODY_MARKER });
          return;
        }
        const entries = state.accounts.get(decodeURIComponent(match[1]));
        if (entries === undefined) {
          json(response, 404, { code: 'entity.not_exists_with_id', message: BODY_MARKER });
          return;
        }
        json(response, 200, entries);
        return;
      }
      const address = new URL(rawPath, 'http://stand-in.invalid');
      if (request.method === 'GET' && address.pathname === '/api/users') {
        const email = address.searchParams.get('search.primaryEmail') ?? '';
        const account = state.emails.get(email);
        json(response, 200, account === undefined ? [] : [{ id: account, primaryEmail: email }]);
        return;
      }
      json(response, 404, { code: 'not_found' });
    })();
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    ...state,
    origin: `http://127.0.0.1:${String(port)}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

function readerOf(standIn: StandIn, timeoutMs?: number) {
  return managementFactors({
    endpoint: standIn.origin,
    appId: READER_ID,
    appSecret: READER_SECRET,
    resource: RESOURCE,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
}

const iso = (ms: number): string => new Date(ms).toISOString();
const T0 = Date.parse('2026-12-01T09:00:00.000Z');

function tokenRequests(standIn: StandIn): Seen[] {
  return standIn.seen.filter((seen) => seen.rawPath === '/oidc/token');
}

function listRequests(standIn: StandIn): Seen[] {
  return standIn.seen.filter((seen) => seen.rawPath.startsWith('/api/users/'));
}

/** The client's id and secret a token request carried, from HTTP Basic or from the form. */
function sentCredentials(seen: Seen): [string, string] | undefined {
  const form = new URLSearchParams(seen.body);
  const header = seen.authorization ?? '';
  if (header.startsWith('Basic ')) {
    const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    return [
      decodeURIComponent(decoded.slice(0, colon)),
      decodeURIComponent(decoded.slice(colon + 1)),
    ];
  }
  const id = form.get('client_id');
  const secret = form.get('client_secret');
  return id === null || secret === null ? undefined : [id, secret];
}

describe('the reader of the factor list (acceptance 32)', () => {
  test('32: asks for a token with the reader id, secret and resource, once until it expires', async () => {
    const standIn = await startStandIn();
    standIn.accounts.set('acct-one', []);
    const reader = readerOf(standIn);

    await reader.enrolledSince('acct-one');
    await reader.enrolledSince('acct-one');

    const tokens = tokenRequests(standIn);
    expect(tokens).toHaveLength(1);
    const [first] = tokens;
    expect(first).toBeDefined();
    if (first === undefined) return;
    expect(first.method).toBe('POST');
    expect(sentCredentials(first)).toEqual([READER_ID, READER_SECRET]);
    const form = new URLSearchParams(first.body);
    expect(form.get('grant_type')).toBe('client_credentials');
    expect(form.get('resource')).toBe(RESOURCE);
    const lists = listRequests(standIn);
    expect(lists).toHaveLength(2);
    for (const list of lists) expect(list.authorization).toBe(`Bearer ${standIn.tokens[0] ?? ''}`);
  });

  test('32: a token within 30 seconds of its expiry is not used again; another is asked', async () => {
    const standIn = await startStandIn();
    standIn.accounts.set('acct-one', []);
    standIn.token.expiresIn = 30;
    const reader = readerOf(standIn);

    await reader.enrolledSince('acct-one');
    await reader.enrolledSince('acct-one');

    expect(tokenRequests(standIn)).toHaveLength(2);
  });

  test("32: the account's id is one encoded path segment", async () => {
    const standIn = await startStandIn();
    const id = 'acct/../with space?and#more';
    standIn.accounts.set(id, []);
    const reader = readerOf(standIn);

    await reader.enrolledSince(id);

    const [list] = listRequests(standIn);
    expect(list?.method).toBe('GET');
    expect(list?.rawPath).toBe(`/api/users/${encodeURIComponent(id)}/mfa-verifications`);
  });

  test('32: a TOTP or a passkey entry gives the earliest creation time among them', async () => {
    const standIn = await startStandIn();
    standIn.accounts.set('acct-totp', [{ id: 'f1', type: 'Totp', createdAt: iso(T0 + 5_000) }]);
    standIn.accounts.set('acct-passkey', [
      { id: 'f2', type: 'WebAuthn', createdAt: iso(T0 + 9_000) },
    ]);
    standIn.accounts.set('acct-both', [
      { id: 'f3', type: 'BackupCode', createdAt: iso(T0 - 60_000) },
      { id: 'f4', type: 'WebAuthn', createdAt: iso(T0 + 7_000) },
      { id: 'f5', type: 'Totp', createdAt: iso(T0 + 3_000) },
    ]);
    const reader = readerOf(standIn);

    await expect(reader.enrolledSince('acct-totp')).resolves.toBe(T0 + 5_000);
    await expect(reader.enrolledSince('acct-passkey')).resolves.toBe(T0 + 9_000);
    // The backup codes are older than both, and do not count.
    await expect(reader.enrolledSince('acct-both')).resolves.toBe(T0 + 3_000);
  });

  test('32: backup codes alone give none; no entry gives none', async () => {
    const standIn = await startStandIn();
    standIn.accounts.set('acct-codes', [{ id: 'f1', type: 'BackupCode', createdAt: iso(T0) }]);
    standIn.accounts.set('acct-none', []);
    const reader = readerOf(standIn);

    await expect(reader.enrolledSince('acct-codes')).resolves.toBeNull();
    await expect(reader.enrolledSince('acct-none')).resolves.toBeNull();
  });

  test('32: an account the provider does not know (404) has none', async () => {
    const standIn = await startStandIn();
    const reader = readerOf(standIn);

    await expect(reader.enrolledSince('acct-gone')).resolves.toBeNull();
    expect(listRequests(standIn)).toHaveLength(1);
  });
});

// docs/slices/P1-02.md, part 2, ruling 17 with decision 6: what the account found by its email holds
// decides whether a role granted to it waits. Backup codes back up a factor and are none, as for the guard.
describe('the second factor of an account found by its email (P1-02, ruling 17)', () => {
  test.each<[string, string[], boolean]>([
    ['a backup code alone', ['BackupCode'], false],
    ['no entry', [], false],
    ['a TOTP beside a backup code', ['BackupCode', 'Totp'], true],
    ['a passkey', ['WebAuthn'], true],
  ])('17: an account with %s', async (_name, types, secondFactor) => {
    const standIn = await startStandIn();
    standIn.emails.set('nora@example.org', 'acct-nora');
    standIn.accounts.set(
      'acct-nora',
      types.map((type, index) => ({ id: `f${String(index)}`, type, createdAt: iso(T0) })),
    );

    const found = await findAccountByEmail(
      {
        endpoint: standIn.origin,
        appId: READER_ID,
        appSecret: READER_SECRET,
        resource: RESOURCE,
      },
      'nora@example.org',
    );

    expect(found).toEqual({ sub: 'acct-nora', secondFactor });
    expect(listRequests(standIn)).toHaveLength(1);
  });
});

describe('the reader when the provider fails (acceptance 33)', () => {
  /** Runs one read that has to fail, and gives what it threw. */
  async function failure(standIn: StandIn, timeoutMs?: number): Promise<unknown> {
    standIn.accounts.set('acct-one', [{ id: 'f1', type: 'Totp', createdAt: iso(T0) }]);
    const reader = readerOf(standIn, timeoutMs);
    try {
      await reader.enrolledSince('acct-one');
    } catch (error) {
      return error;
    }
    throw new Error('The read did not fail.');
  }

  function expectClean(error: unknown, standIn: StandIn): void {
    expect(error).toBeInstanceOf(ProviderUnavailable);
    const message = error instanceof Error ? error.message : '';
    expect(message).not.toContain(BODY_MARKER);
    expect(message).not.toContain(READER_SECRET);
    for (const token of standIn.tokens) expect(message).not.toContain(token);
    expect(error instanceof Error ? error.cause : undefined).toBeUndefined();
  }

  test('33: a 401 of the token endpoint throws ProviderUnavailable without body or secret', async () => {
    const standIn = await startStandIn();
    standIn.token.mode = 'refuse';
    expectClean(await failure(standIn), standIn);
  });

  test('33: a 401 of the factor list throws ProviderUnavailable without body or secret', async () => {
    const standIn = await startStandIn();
    standIn.list.mode = 'refuse';
    expectClean(await failure(standIn), standIn);
    expect(standIn.tokens).toHaveLength(1);
  });

  test('33: a 500 throws ProviderUnavailable without body or secret', async () => {
    const standIn = await startStandIn();
    standIn.list.mode = 'fail';
    expectClean(await failure(standIn), standIn);
  });

  test('33: a 500 of the token endpoint throws ProviderUnavailable', async () => {
    const standIn = await startStandIn();
    standIn.token.mode = 'fail';
    expectClean(await failure(standIn), standIn);
  });

  test('33: a body of another shape throws ProviderUnavailable without the body', async () => {
    const standIn = await startStandIn();
    standIn.list.mode = 'shape';
    expectClean(await failure(standIn), standIn);
  });

  test('33: an entry without a readable creation time throws ProviderUnavailable', async () => {
    const standIn = await startStandIn();
    const reader = readerOf(standIn);
    standIn.accounts.set('acct-odd', [{ id: 'f1', type: 'Totp', createdAt: BODY_MARKER }]);

    await expect(reader.enrolledSince('acct-odd')).rejects.toBeInstanceOf(ProviderUnavailable);
  });

  test('33: no answer within the timeout throws ProviderUnavailable', async () => {
    const standIn = await startStandIn();
    standIn.list.mode = 'hang';
    const started = Date.now();
    expectClean(await failure(standIn, 200), standIn);
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  test('33: a token endpoint that does not answer within the timeout throws ProviderUnavailable', async () => {
    const standIn = await startStandIn();
    standIn.token.mode = 'hang';
    const started = Date.now();
    expectClean(await failure(standIn, 200), standIn);
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  test('33: a token endpoint answering a token under a status other than 200 throws ProviderUnavailable', async () => {
    const standIn = await startStandIn();
    standIn.token.mode = 'status';

    const error = await failure(standIn);

    expectClean(error, standIn);
    expect(error).toMatchObject({ method: 'POST', path: '/oidc/token', status: 400 });
    // The token of that answer is never sent to the list.
    expect(listRequests(standIn)).toHaveLength(0);
  });

  test("33: a refusal of the factor list names its path as a pattern, never the account's id", async () => {
    const standIn = await startStandIn();
    const id = 'acct-marker-5e1d';
    standIn.accounts.set(id, []);
    const reader = readerOf(standIn);

    for (const mode of ['fail', 'refuse'] as const) {
      standIn.list.mode = mode;
      const error: unknown = await reader.enrolledSince(id).then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(ProviderUnavailable);
      expect(error).toMatchObject({ method: 'GET', path: '/api/users/{id}/mfa-verifications' });
      expect(error instanceof Error ? error.message : '').not.toContain(id);
    }
  });

  test('33: a caller that joins a running token request is held to its own timeout', async () => {
    const standIn = await startStandIn();
    standIn.accounts.set('acct-one', []);
    standIn.token.mode = 'hang';
    // One reader gives every call the same timeout, so a caller that joins later has the later deadline.
    // Each call's deadline is given here instead, so that the joiner's ends while the first call's runs.
    const first = new AbortController();
    const joiner = new AbortController();
    const deadlines = [first.signal, joiner.signal];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(
      () => deadlines.shift() ?? new AbortController().signal,
    );
    const reader = readerOf(standIn, 60_000);

    const started = reader.enrolledSince('acct-one');
    const joined = reader.enrolledSince('acct-one');
    while (tokenRequests(standIn).length === 0) await pause(5);
    joiner.abort();
    const settled: unknown = await Promise.race([
      joined.then(
        () => 'answered',
        (thrown: unknown) => thrown,
      ),
      pause(1_000).then(() => 'still waiting'),
    ]);

    expect(settled).toBeInstanceOf(ProviderUnavailable);
    expect(settled).toMatchObject({ method: 'POST', path: '/oidc/token' });
    // The two calls shared one request, which the first call still waits for.
    expect(tokenRequests(standIn)).toHaveLength(1);
    first.abort();
    await expect(started).rejects.toBeInstanceOf(ProviderUnavailable);
  });

  test('33: an endpoint where nothing listens throws ProviderUnavailable', async () => {
    const standIn = await startStandIn();
    const origin = standIn.origin;
    await standIn.close();
    const reader = managementFactors({
      endpoint: origin,
      appId: READER_ID,
      appSecret: READER_SECRET,
      resource: RESOURCE,
      timeoutMs: 1_000,
    });

    await expect(reader.enrolledSince('acct-one')).rejects.toBeInstanceOf(ProviderUnavailable);
  });
});

/** A ProviderUnavailable as the reader throws it, drawn from a stand-in that answers 500. */
async function unavailable(): Promise<unknown> {
  const standIn = await startStandIn();
  standIn.list.mode = 'fail';
  try {
    await readerOf(standIn).enrolledSince('acct-one');
  } catch (error) {
    return error;
  }
  throw new Error('The stand-in did not fail.');
}

/** A reader whose answers a test sets, counting what it was asked. */
function scriptedReader() {
  const answers = new Map<string, number | null>();
  const asked: string[] = [];
  let failure: Error | undefined = undefined;
  return {
    answers,
    asked,
    failWith(error: unknown) {
      failure = error instanceof Error ? error : new Error('Not an error.');
    },
    reader: {
      enrolledSince(sub: string): Promise<number | null> {
        asked.push(sub);
        if (failure !== undefined) return Promise.reject(failure);
        return Promise.resolve(answers.get(sub) ?? null);
      },
    },
  };
}

function sessionOf(sub: string, signedInAt: number): Session {
  return { sub, signedInAt, handle: 'example_handle', verifiedEmail: undefined };
}

describe("a session's second factor (acceptance 34)", () => {
  test('34: an entry created before the sign-in gives a second factor', async () => {
    const script = scriptedReader();
    script.answers.set('acct-one', T0 - 1_000);
    const cache = factorCache({ reader: script.reader, now: () => T0 });

    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0))).resolves.toBe(true);
  });

  test('34: an entry created at the moment of the sign-in gives a second factor', async () => {
    const script = scriptedReader();
    script.answers.set('acct-one', T0);
    const cache = factorCache({ reader: script.reader, now: () => T0 });

    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0))).resolves.toBe(true);
  });

  test('34: an entry created only after the sign-in gives none', async () => {
    const script = scriptedReader();
    script.answers.set('acct-one', T0 + 1);
    const cache = factorCache({ reader: script.reader, now: () => T0 + 10 });

    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0))).resolves.toBe(false);
  });

  test('34: an account with no entry gives none', async () => {
    const script = scriptedReader();
    const cache = factorCache({ reader: script.reader, now: () => T0 });

    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0))).resolves.toBe(false);
    expect(script.asked).toEqual(['acct-one']);
  });
});

describe('the answers kept per account (acceptance 35)', () => {
  test('35: an answer is used for five minutes and asked again after', async () => {
    const script = scriptedReader();
    script.answers.set('acct-one', T0 - 1_000);
    let clock = T0;
    const cache = factorCache({ reader: script.reader, now: () => clock });
    const session = sessionOf('acct-one', T0);

    await expect(cache.hasSecondFactor(session)).resolves.toBe(true);
    clock = T0 + 299_000;
    await expect(cache.hasSecondFactor(session)).resolves.toBe(true);
    expect(script.asked).toHaveLength(1);

    clock = T0 + 301_000;
    await expect(cache.hasSecondFactor(session)).resolves.toBe(true);
    expect(script.asked).toHaveLength(2);
  });

  test('35: a factor removed takes the mark at the next answer after five minutes', async () => {
    const script = scriptedReader();
    script.answers.set('acct-one', T0 - 1_000);
    let clock = T0;
    const cache = factorCache({ reader: script.reader, now: () => clock });
    const session = sessionOf('acct-one', T0);

    await expect(cache.hasSecondFactor(session)).resolves.toBe(true);
    script.answers.set('acct-one', null);
    clock = T0 + 301_000;
    await expect(cache.hasSecondFactor(session)).resolves.toBe(false);
  });

  test("35: an answer of none given before the session's sign-in is asked again", async () => {
    const script = scriptedReader();
    let clock = T0;
    const cache = factorCache({ reader: script.reader, now: () => clock });

    // The account had no factor when it was asked, for a session of before that moment.
    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0 - 60_000))).resolves.toBe(false);
    expect(script.asked).toHaveLength(1);

    // A session signed in after that answer: the factor may have been enrolled at its sign-in.
    script.answers.set('acct-one', T0 + 30_000);
    clock = T0 + 60_000;
    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0 + 40_000))).resolves.toBe(true);
    expect(script.asked).toHaveLength(2);
  });

  test('35: an answer of none given after the sign-in is used and not asked again', async () => {
    const script = scriptedReader();
    let clock = T0;
    const cache = factorCache({ reader: script.reader, now: () => clock });
    const session = sessionOf('acct-one', T0 - 60_000);

    await expect(cache.hasSecondFactor(session)).resolves.toBe(false);
    clock = T0 + 60_000;
    await expect(cache.hasSecondFactor(session)).resolves.toBe(false);
    expect(script.asked).toHaveLength(1);
  });

  test('35: an answer of none given at the moment of the sign-in is used and not asked again', async () => {
    const script = scriptedReader();
    let clock = T0;
    const cache = factorCache({ reader: script.reader, now: () => clock });
    const session = sessionOf('acct-one', T0);

    await expect(cache.hasSecondFactor(session)).resolves.toBe(false);
    clock = T0 + 60_000;
    await expect(cache.hasSecondFactor(session)).resolves.toBe(false);
    expect(script.asked).toHaveLength(1);
  });

  test('35: forget makes the next call ask', async () => {
    const script = scriptedReader();
    script.answers.set('acct-one', T0 - 1_000);
    script.answers.set('acct-two', T0 - 1_000);
    const cache = factorCache({ reader: script.reader, now: () => T0 });

    await cache.hasSecondFactor(sessionOf('acct-one', T0));
    await cache.hasSecondFactor(sessionOf('acct-two', T0));
    cache.forget('acct-one');
    await cache.hasSecondFactor(sessionOf('acct-one', T0));
    await cache.hasSecondFactor(sessionOf('acct-two', T0));

    expect(script.asked).toEqual(['acct-one', 'acct-two', 'acct-one']);
  });

  test('35: with the provider unreachable, a kept answer stands', async () => {
    const script = scriptedReader();
    script.answers.set('acct-one', T0 - 1_000);
    let clock = T0;
    const cache = factorCache({ reader: script.reader, now: () => clock });
    const session = sessionOf('acct-one', T0);

    await expect(cache.hasSecondFactor(session)).resolves.toBe(true);
    script.failWith(await unavailable());
    clock = T0 + 301_000;
    await expect(cache.hasSecondFactor(session)).resolves.toBe(true);
    expect(script.asked).toHaveLength(2);
  });

  test('35: with the provider unreachable and no kept answer, the answer is unknown', async () => {
    const script = scriptedReader();
    script.failWith(await unavailable());
    const cache = factorCache({ reader: script.reader, now: () => T0 });

    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0))).resolves.toBe('unknown');
  });

  test('35: after forget, with the provider unreachable, the answer is unknown', async () => {
    const script = scriptedReader();
    script.answers.set('acct-one', T0 - 1_000);
    const cache = factorCache({ reader: script.reader, now: () => T0 });
    const session = sessionOf('acct-one', T0);

    await expect(cache.hasSecondFactor(session)).resolves.toBe(true);
    cache.forget('acct-one');
    script.failWith(await unavailable());
    await expect(cache.hasSecondFactor(session)).resolves.toBe('unknown');
  });

  test('35: past 10,000 accounts the oldest answer goes first', async () => {
    const script = scriptedReader();
    let clock = T0;
    const cache = factorCache({ reader: script.reader, now: () => clock });
    const name = (index: number): string => `acct-${String(index)}`;

    for (let index = 0; index <= 10_000; index += 1) {
      clock = T0 + index;
      await cache.hasSecondFactor(sessionOf(name(index), T0 - 60_000));
    }
    expect(script.asked).toHaveLength(10_001);

    clock = T0 + 20_000;
    // The second oldest and the newest are kept; the oldest is asked again.
    await cache.hasSecondFactor(sessionOf(name(1), T0 - 60_000));
    await cache.hasSecondFactor(sessionOf(name(10_000), T0 - 60_000));
    expect(script.asked).toHaveLength(10_001);
    await cache.hasSecondFactor(sessionOf(name(0), T0 - 60_000));
    expect(script.asked).toHaveLength(10_002);
    expect(script.asked.at(-1)).toBe(name(0));
  });
});

describe('the reader after the review (rulings 10 and 13)', () => {
  test("10: the bound covers the whole read, the token's request included", async () => {
    const standIn = await startStandIn();
    standIn.accounts.set('acct-one', [{ id: 'f1', type: 'Totp', createdAt: iso(T0) }]);
    // Each request alone ends within the bound; the two together do not.
    standIn.token.delayMs = 175;
    standIn.list.delayMs = 175;

    await expect(readerOf(standIn, 250).enrolledSince('acct-one')).rejects.toBeInstanceOf(
      ProviderUnavailable,
    );
    // The same stand-in within a wider bound answers, so the refusal above is the bound's.
    await expect(readerOf(standIn, 2_000).enrolledSince('acct-one')).resolves.toBe(T0);
  });

  test('13: the default bound is 5,000 milliseconds', async () => {
    const standIn = await startStandIn();
    standIn.accounts.set('acct-one', []);
    const timeout = vi.spyOn(AbortSignal, 'timeout');

    await readerOf(standIn).enrolledSince('acct-one');

    expect(timeout).toHaveBeenCalled();
    for (const call of timeout.mock.calls) expect(call).toEqual([5_000]);
  });

  test('13: the token is used until 30 seconds before its expiry, and not from then on', async () => {
    const standIn = await startStandIn();
    standIn.accounts.set('acct-one', []);
    standIn.token.expiresIn = 3_600;
    let clock = T0;
    const reader = managementFactors({
      endpoint: standIn.origin,
      appId: READER_ID,
      appSecret: READER_SECRET,
      resource: RESOURCE,
      now: () => clock,
    });

    await reader.enrolledSince('acct-one');
    clock = T0 + 3_570_000 - 1;
    await reader.enrolledSince('acct-one');
    expect(tokenRequests(standIn)).toHaveLength(1);

    clock = T0 + 3_570_000;
    await reader.enrolledSince('acct-one');
    expect(tokenRequests(standIn)).toHaveLength(2);
  });
});

/** A reader whose questions stay open until a test answers them. */
function heldReader() {
  const pending: {
    sub: string;
    answer(since: number | null): void;
    fail(error: Error): void;
  }[] = [];
  return {
    pending,
    reader: {
      enrolledSince(sub: string): Promise<number | null> {
        return new Promise((resolve, reject) => {
          pending.push({ sub, answer: resolve, fail: reject });
        });
      },
    },
  };
}

describe('the answers kept per account after the review (rulings 10 and 13)', () => {
  test("10: unreachable, a kept answer of none given before the session's sign-in gives unknown", async () => {
    const script = scriptedReader();
    let clock = T0;
    const cache = factorCache({ reader: script.reader, now: () => clock });

    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0 - 60_000))).resolves.toBe(false);
    script.failWith(await unavailable());
    clock = T0 + 60_000;

    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0 + 40_000))).resolves.toBe(
      'unknown',
    );
    expect(script.asked).toHaveLength(2);
  });

  test('10: unreachable, a kept answer of none given after the sign-in stands, however old', async () => {
    const script = scriptedReader();
    let clock = T0;
    const cache = factorCache({ reader: script.reader, now: () => clock });
    const session = sessionOf('acct-one', T0 - 60_000);

    await expect(cache.hasSecondFactor(session)).resolves.toBe(false);
    script.failWith(await unavailable());
    clock = T0 + 301_000;

    await expect(cache.hasSecondFactor(session)).resolves.toBe(false);
    expect(script.asked).toHaveLength(2);
  });

  test('10: a session that signed in after a running question began asks again', async () => {
    const held = heldReader();
    let clock = T0;
    const cache = factorCache({ reader: held.reader, now: () => clock });

    const first = cache.hasSecondFactor(sessionOf('acct-one', T0 - 60_000));
    // Signed in before the question began: it takes that question's answer.
    const before = cache.hasSecondFactor(sessionOf('acct-one', T0 - 30_000));
    expect(held.pending).toHaveLength(1);

    // Signed in after it began, with a factor the running question may not have seen.
    clock = T0 + 10_000;
    const after = cache.hasSecondFactor(sessionOf('acct-one', T0 + 5_000));
    expect(held.pending).toHaveLength(2);

    held.pending[0]?.answer(null);
    held.pending[1]?.answer(T0 + 4_000);

    await expect(first).resolves.toBe(false);
    await expect(before).resolves.toBe(false);
    await expect(after).resolves.toBe(true);

    // The later question's answer is the one kept.
    clock = T0 + 20_000;
    await expect(cache.hasSecondFactor(sessionOf('acct-one', T0 + 5_000))).resolves.toBe(true);
    expect(held.pending).toHaveLength(2);
  });

  test('13: forget during a running question drops the answer it would give', async () => {
    const held = heldReader();
    const cache = factorCache({ reader: held.reader, now: () => T0 });
    const session = sessionOf('acct-one', T0 - 1_000);

    const running = cache.hasSecondFactor(session);
    cache.forget('acct-one');
    held.pending[0]?.answer(T0 - 5_000);
    await running;

    // The answer was not kept: the next call asks.
    const next = cache.hasSecondFactor(session);
    expect(held.pending).toHaveLength(2);
    held.pending[1]?.answer(null);
    await expect(next).resolves.toBe(false);
  });

  test('13: a call after forget does not join the question that was running', async () => {
    const held = heldReader();
    const cache = factorCache({ reader: held.reader, now: () => T0 });
    const session = sessionOf('acct-one', T0 - 1_000);

    const running = cache.hasSecondFactor(session);
    cache.forget('acct-one');
    const after = cache.hasSecondFactor(session);
    expect(held.pending).toHaveLength(2);

    // The question begun before the event saw a factor; the one after it, none.
    held.pending[0]?.answer(T0 - 5_000);
    held.pending[1]?.answer(null);
    await running;
    await expect(after).resolves.toBe(false);

    // The answer kept is the later question's.
    await expect(cache.hasSecondFactor(session)).resolves.toBe(false);
    expect(held.pending).toHaveLength(2);
  });
});
