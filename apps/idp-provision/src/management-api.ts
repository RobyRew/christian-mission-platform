import type { z } from 'zod';

/**
 * A request to the provider that did not end in a usable answer.
 *
 * It names the request, the HTTP status and the provider's error code. It never carries a request or
 * response body: either can hold a secret.
 */
export class ProviderError extends Error {
  readonly method: string;
  readonly path: string;
  /** The HTTP status, or null when no answer arrived. */
  readonly status: number | null;
  /** The provider's error code, such as `request.invalid_input`, when it sent one. */
  readonly code: string | null;

  constructor(method: string, path: string, status: number | null, code: string | null) {
    const outcome = status === null ? 'no answer' : `status ${status}`;
    super(`${method} ${path}: ${outcome}${code === null ? '' : ` (${code})`}`);
    this.name = 'ProviderError';
    this.method = method;
    this.path = path;
    this.status = status;
    this.code = code;
  }
}

export interface ManagementApi {
  /** The parsed answer of a GET. Throws a `ProviderError` on any status but 2xx. */
  get(path: string): Promise<unknown>;
  /** As `get`, but null when the provider answers 404. */
  find(path: string): Promise<unknown>;
  /** Every item of a paged collection. `path` may carry a query; the paging parameters are added. */
  list(path: string): Promise<unknown[]>;
  post(path: string, body: unknown): Promise<unknown>;
  patch(path: string, body: unknown): Promise<unknown>;
  put(path: string, body: unknown): Promise<unknown>;
  /** How many POST, PATCH and PUT requests were sent to the Management API. */
  readonly writes: number;
}

export interface ManagementApiOptions {
  /** Origin of the provider. */
  endpoint: string;
  appId: string;
  appSecret: string;
  /** Resource indicator of the Management API. */
  resource: string;
  /** Milliseconds before a request is given up. Defaults to 15 seconds. */
  timeoutMs?: number;
}

const PAGE_SIZE = 100;
/** A collection longer than this is not one this script manages; stopping beats looping. */
const MAX_PAGES = 50;

/** What an error code looks like: `request.invalid_input`, `invalid_client`. */
const ERROR_CODE = /^[A-Za-z0-9_.-]{1,80}$/;

/**
 * The provider's error code, when its answer carries one of the expected form. Anything else the provider
 * wrote there is reduced to a fixed word, so that no text of the provider's choosing reaches a log line.
 */
function errorCode(body: unknown): string | null {
  if (typeof body !== 'object' || body === null) return null;
  const { code, error } = body as { code?: unknown; error?: unknown };
  const given = typeof code === 'string' ? code : typeof error === 'string' ? error : null;
  if (given === null) return null;
  return ERROR_CODE.test(given) ? given : 'unrecognised_code';
}

export function createManagementApi(options: ManagementApiOptions): ManagementApi {
  const timeoutMs = options.timeoutMs ?? 15_000;
  let token: Promise<string> | undefined;
  let writes = 0;

  /** Sends one request and returns its status and parsed JSON body (null when there is none). */
  async function send(
    method: string,
    path: string,
    init: { headers: Record<string, string>; body?: string },
  ): Promise<{ status: number; body: unknown }> {
    let response: Response;
    let raw: string;
    try {
      response = await fetch(new URL(path, options.endpoint), {
        method,
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      raw = await response.text();
    } catch {
      throw new ProviderError(method, path, null, null);
    }
    if (raw === '') return { status: response.status, body: null };
    try {
      return { status: response.status, body: JSON.parse(raw) as unknown };
    } catch {
      throw new ProviderError(method, path, response.status, 'unreadable_answer');
    }
  }

  async function fetchToken(): Promise<string> {
    const path = '/oidc/token';
    const basic = Buffer.from(
      `${encodeURIComponent(options.appId)}:${encodeURIComponent(options.appSecret)}`,
    ).toString('base64');
    const { status, body } = await send('POST', path, {
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        resource: options.resource,
        scope: 'all',
      }).toString(),
    });
    const accessToken = (body as { access_token?: unknown } | null)?.access_token;
    if (status !== 200 || typeof accessToken !== 'string') {
      throw new ProviderError('POST', path, status, errorCode(body));
    }
    return accessToken;
  }

  async function call(
    method: string,
    path: string,
    payload?: unknown,
  ): Promise<{ status: number; body: unknown }> {
    token ??= fetchToken();
    const headers: Record<string, string> = { authorization: `Bearer ${await token}` };
    if (payload === undefined) return send(method, path, { headers });
    writes += 1;
    return send(method, path, {
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  async function expectOk(method: string, path: string, payload?: unknown): Promise<unknown> {
    const { status, body } = await call(method, path, payload);
    if (status < 200 || status > 299)
      throw new ProviderError(method, path, status, errorCode(body));
    return body;
  }

  return {
    get: (path) => expectOk('GET', path),

    async find(path) {
      const { status, body } = await call('GET', path);
      if (status === 404) return null;
      if (status < 200 || status > 299)
        throw new ProviderError('GET', path, status, errorCode(body));
      return body;
    },

    async list(path) {
      const items: unknown[] = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const separator = path.includes('?') ? '&' : '?';
        const paged = `${path}${separator}page=${page}&page_size=${PAGE_SIZE}`;
        const body = await expectOk('GET', paged);
        if (!Array.isArray(body)) throw new ProviderError('GET', paged, 200, 'unexpected_answer');
        items.push(...(body as unknown[]));
        if (body.length < PAGE_SIZE) return items;
      }
      throw new ProviderError('GET', path, 200, 'too_many_pages');
    },

    post: (path, body) => expectOk('POST', path, body),
    patch: (path, body) => expectOk('PATCH', path, body),
    put: (path, body) => expectOk('PUT', path, body),

    get writes() {
      return writes;
    },
  };
}

/**
 * Checks an answer against the shape the script relies on.
 * A mismatch is reported as a `ProviderError` that names the request, not the answer.
 */
export function expectShape<Schema extends z.ZodType>(
  schema: Schema,
  answer: unknown,
  method: string,
  path: string,
): z.output<Schema> {
  const parsed = schema.safeParse(answer);
  if (!parsed.success) throw new ProviderError(method, path, 200, 'unexpected_answer');
  return parsed.data;
}
