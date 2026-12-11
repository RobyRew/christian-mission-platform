/**
 * The stand-in of the identity provider's list of an account's second factors (docs/slices/P0-02c.md,
 * part 2, decision 29 and "Browser tests' support and CI"). The session helper's stand-in answers nothing
 * of second factors, so `app` is started with `FACTORS_ORIGIN` as `IDP_MANAGEMENT_ENDPOINT` and asks here.
 * fake-idp.ts starts it beside the helper's stand-in; it exists for tests only.
 *
 * It answers three paths of the provider's, as `app`'s reader asks them (apps/app/src/factors.ts):
 *
 * - `POST /oidc/token`: a `client_credentials` grant for the reader's id and secret only, for the resource
 *   `app` is started with; it answers a token of its own, valid for an hour.
 * - `GET /api/users/{id}/mfa-verifications`: with a token it issued only, the entries a test set for the
 *   account, `[]` when it set none.
 * - `GET /api/users?search.primaryEmail=…&mode.primaryEmail=exact`: with a token it issued only, the
 *   accounts it was started with whose primary email is the one asked, compared without case, as the
 *   provider compares an exact search (docs/slices/P1-02.md, part 2, ruling 11); without `exact`, those
 *   whose email holds the text asked, so that a reader that forgot the mode would find more than one.
 *
 * And three of its own under `/test/`, which a test calls through the functions at the end of this file:
 *
 * - `PUT /test/entries/{id}`: sets an account's entries (a JSON array of `{ type, createdAt }`).
 * - `GET /test/requests`: the requests received on the provider's three paths, in order.
 * - `POST /test/reset`: forgets every entry and every request.
 *
 * A request it refuses is answered as the provider answers one, with a code and no detail.
 */
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import type { APIRequestContext } from '@playwright/test';

/** One entry of an account's second factors, in the provider's form. */
export interface FactorEntry {
  /** `Totp`, `WebAuthn` or `BackupCode`, as the provider writes them. */
  type: string;
  /** When the entry was created, as an ISO 8601 text. */
  createdAt: string;
}

/** One request the stand-in received on the provider's paths. */
export interface FactorRequest {
  method: string;
  /** The path as it arrived, the account's id encoded as one segment. */
  path: string;
  /** The account the request asked about; undefined for the token's and the search's. */
  account: string | undefined;
}

/** An account the search by email can find, in the fields the provider answers of it. */
export interface SearchAccount {
  id: string;
  username: string | null;
  name: string | null;
  primaryEmail: string | null;
}

export interface FakeFactorsOptions {
  port: number;
  /** The reader's machine-to-machine application: the only one given a token. */
  reader: { appId: string; appSecret: string };
  /** The resource indicator the reader has to ask for. */
  resource: string;
  /** The accounts the search by email reads; none when absent. */
  accounts?: readonly SearchAccount[];
}

/** The largest body read: a form with a grant, a resource and a scope, or a test's list of entries. */
const BODY_MAX = 16_384;

/** How long a token is valid, in seconds. */
const TOKEN_TTL_SEC = 3_600;

const ENTRIES_PATH = /^\/api\/users\/([^/]+)\/mfa-verifications$/;
const USERS_PATH = '/api/users';
const TEST_ENTRIES_PATH = /^\/test\/entries\/([^/]+)$/;

/** The body of a request, or null when it is longer than `BODY_MAX`. */
async function readBody(request: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += part.length;
    if (size > BODY_MAX) return null;
    chunks.push(part);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

/** The id and secret of a `Basic` authorisation, each decoded as the reader encodes it. */
function basicCredentials(header: string | undefined): { id: string; secret: string } | undefined {
  if (header?.startsWith('Basic ') !== true) return undefined;
  const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 1) return undefined;
  try {
    return {
      id: decodeURIComponent(decoded.slice(0, colon)),
      secret: decodeURIComponent(decoded.slice(colon + 1)),
    };
  } catch {
    return undefined;
  }
}

/** An account's id from one encoded path segment, or undefined when it does not decode. */
function segment(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

/** Whether a value is a list of entries in the provider's form. */
function isEntries(value: unknown): value is FactorEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry: unknown) =>
        typeof entry === 'object' &&
        entry !== null &&
        'type' in entry &&
        typeof entry.type === 'string' &&
        'createdAt' in entry &&
        typeof entry.createdAt === 'string' &&
        Number.isFinite(Date.parse(entry.createdAt)),
    )
  );
}

/** Starts the stand-in; resolves once it listens, with the function that closes it. */
export async function startFakeFactors(
  options: FakeFactorsOptions,
): Promise<{ close: () => Promise<void> }> {
  const entries = new Map<string, FactorEntry[]>();
  const requests: FactorRequest[] = [];
  const tokens = new Set<string>();

  async function token(request: IncomingMessage, response: ServerResponse): Promise<void> {
    requests.push({ method: 'POST', path: '/oidc/token', account: undefined });
    const body = await readBody(request);
    const form = new URLSearchParams(body ?? '');
    const client = basicCredentials(request.headers.authorization);
    if (client?.id !== options.reader.appId || client.secret !== options.reader.appSecret) {
      send(response, 401, {
        code: 'oidc.invalid_client',
        message: 'Client authentication failed.',
      });
      return;
    }
    if (
      form.get('grant_type') !== 'client_credentials' ||
      form.get('resource') !== options.resource
    ) {
      send(response, 400, { code: 'oidc.invalid_grant', message: 'Grant request is invalid.' });
      return;
    }
    const issued = randomBytes(24).toString('base64url');
    tokens.add(issued);
    send(response, 200, {
      access_token: issued,
      expires_in: TOKEN_TTL_SEC,
      token_type: 'Bearer',
      scope: 'all',
    });
  }

  function list(
    request: IncomingMessage,
    response: ServerResponse,
    path: string,
    id: string,
  ): void {
    const account = segment(id);
    requests.push({ method: 'GET', path, account });
    const bearer = request.headers.authorization ?? '';
    if (!bearer.startsWith('Bearer ') || !tokens.has(bearer.slice('Bearer '.length))) {
      send(response, 401, { code: 'auth.unauthorized', message: 'Unauthorized.' });
      return;
    }
    if (account === undefined) {
      send(response, 400, { code: 'guard.invalid_input', message: 'Invalid input.' });
      return;
    }
    send(response, 200, entries.get(account) ?? []);
  }

  /** The search of accounts by primary email; a request without a search answers no account. */
  function search(request: IncomingMessage, response: ServerResponse, url: URL): void {
    requests.push({ method: 'GET', path: USERS_PATH, account: undefined });
    const bearer = request.headers.authorization ?? '';
    if (!bearer.startsWith('Bearer ') || !tokens.has(bearer.slice('Bearer '.length))) {
      send(response, 401, { code: 'auth.unauthorized', message: 'Unauthorized.' });
      return;
    }
    const asked = (url.searchParams.get('search.primaryEmail') ?? '').toLowerCase();
    const exact = url.searchParams.get('mode.primaryEmail') === 'exact';
    const found =
      asked === ''
        ? []
        : (options.accounts ?? []).filter((account) => {
            const email = account.primaryEmail?.toLowerCase();
            if (email === undefined) return false;
            return exact ? email === asked : email.includes(asked);
          });
    send(
      response,
      200,
      found.map(({ id, username, name, primaryEmail }) => ({ id, username, name, primaryEmail })),
    );
  }

  async function setEntries(
    request: IncomingMessage,
    response: ServerResponse,
    id: string,
  ): Promise<void> {
    const account = segment(id);
    const body = await readBody(request);
    let parsed: unknown;
    try {
      parsed = JSON.parse(body ?? '');
    } catch {
      parsed = undefined;
    }
    if (account === undefined || !isEntries(parsed)) {
      send(response, 400, { code: 'invalid_entries' });
      return;
    }
    entries.set(account, parsed);
    send(response, 200, { ok: true });
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://stand-in.invalid');
    const path = url.pathname;
    const method = request.method ?? 'GET';
    const answered = (async () => {
      if (method === 'POST' && path === '/oidc/token') return token(request, response);
      if (method === 'GET' && path === USERS_PATH) {
        search(request, response, url);
        return;
      }
      const asked = ENTRIES_PATH.exec(path);
      if (method === 'GET' && asked?.[1] !== undefined) {
        list(request, response, path, asked[1]);
        return;
      }
      const set = TEST_ENTRIES_PATH.exec(path);
      if (method === 'PUT' && set?.[1] !== undefined) return setEntries(request, response, set[1]);
      if (method === 'GET' && path === '/test/requests') {
        send(response, 200, requests);
        return;
      }
      if (method === 'POST' && path === '/test/reset') {
        entries.clear();
        requests.length = 0;
        send(response, 200, { ok: true });
        return;
      }
      send(response, 404, { code: 'guard.not_found', message: 'Not found.' });
    })();
    answered.catch(() => {
      if (!response.headersSent) send(response, 500, { code: 'stand_in_error' });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(options.port, '127.0.0.1', resolve);
  });
  return {
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        });
      }),
  };
}

// ---------------------------------------------------------------------------------------------------------
// What a test calls
// ---------------------------------------------------------------------------------------------------------

/** Sets the entries the stand-in answers for an account. */
export async function setFactorEntries(
  request: APIRequestContext,
  origin: string,
  account: string,
  list: readonly FactorEntry[],
): Promise<void> {
  const response = await request.put(`${origin}/test/entries/${encodeURIComponent(account)}`, {
    data: list,
  });
  if (!response.ok()) throw new Error('The stand-in of the factor list refused the entries');
}

/** The requests the stand-in received on the provider's paths since the last reset. */
export async function factorRequests(
  request: APIRequestContext,
  origin: string,
): Promise<FactorRequest[]> {
  const response = await request.get(`${origin}/test/requests`);
  if (!response.ok()) throw new Error('The stand-in of the factor list gave no requests');
  return (await response.json()) as FactorRequest[];
}

/** Forgets every entry and every request the stand-in holds. */
export async function resetFactors(request: APIRequestContext, origin: string): Promise<void> {
  const response = await request.post(`${origin}/test/reset`);
  if (!response.ok()) throw new Error('The stand-in of the factor list was not reset');
}
