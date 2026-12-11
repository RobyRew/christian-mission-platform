/**
 * The second factor of a session (docs/slices/P0-02c.md, part 2, decision 21).
 *
 * A session has a second factor when its account had one enrolled at the moment the session signed in:
 * the earliest creation time among the account's present TOTP and passkey entries is at or before the
 * session's `signedInAt`. The entries are the identity provider's, read through its Management API with a
 * machine-to-machine application of `app`'s own (the reader). Backup codes alone do not count: they back
 * up a factor and are not one.
 *
 * Nothing here writes an account's id, a token, a secret or a body of the provider into an error or a log
 * line (decision 28).
 */
import { createLogger, type Logger } from '@platform/core/log';
import { z } from 'zod';

/** Reads when the account's second factor was first enrolled. */
export interface FactorReader {
  /**
   * The earliest creation time, in milliseconds, of the account's TOTP and passkey entries, or null when it
   * has none or the provider does not know the account. Throws `ProviderUnavailable` when the provider
   * refuses, does not answer in time, or answers another shape.
   */
  enrolledSince(sub: string): Promise<number | null>;
}

/**
 * A request to the provider that ended without a usable answer. It names the method, the path as a
 * pattern (never the account's id) and the status when one arrived; never a body or a secret.
 */
export class ProviderUnavailable extends Error {
  readonly method: string;
  readonly path: string;
  /** The HTTP status, or undefined when no answer arrived. */
  readonly status: number | undefined;

  constructor(method: string, path: string, status?: number) {
    super(
      `The identity provider gave no usable answer to ${method} ${path}` +
        (status === undefined ? ' (no answer)' : ` (status ${status})`),
    );
    this.name = 'ProviderUnavailable';
    this.method = method;
    this.path = path;
    this.status = status;
  }
}

const TOKEN_PATH = '/oidc/token';
/** The path of the entries as an error names it: the account's id stays out of every message. */
const ENTRIES_PATTERN = '/api/users/{id}/mfa-verifications';
/** A token is used until this long before its expiry, so that none expires on the way. */
const TOKEN_MARGIN_MS = 30_000;
/** The entry types that are a second factor. Backup codes are left out on purpose. */
const FACTOR_TYPES: ReadonlySet<string> = new Set(['totp', 'webauthn', 'passkey']);

const tokenAnswer = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().optional(),
});

const entriesAnswer = z.array(
  z.looseObject({
    type: z.string(),
    createdAt: z.union([z.number(), z.string()]),
  }),
);

export interface ManagementFactorsOptions {
  /** The origin of the provider's Management API and of its token endpoint. */
  endpoint: string;
  /** The reader's machine-to-machine application. */
  appId: string;
  appSecret: string;
  /** The Management API's resource indicator. */
  resource: string;
  /**
   * Milliseconds before a read is given up: the whole of `enrolledSince`, the token's request included.
   * Defaults to 5 seconds.
   */
  timeoutMs?: number;
  /** The clock the token's expiry is read with. */
  now?: () => number;
}

/** The time of an entry in milliseconds, or NaN when it is no time. */
function timeOf(value: number | string): number {
  return typeof value === 'number' ? value : Date.parse(value);
}

/**
 * Settles as `promise` does, or throws `ProviderUnavailable` for `method` and `pattern` when `signal` is
 * aborted first. A caller that joins a token request another caller began is held to its own bound.
 */
function within<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  method: string,
  pattern: string,
): Promise<T> {
  if (signal.aborted) return Promise.reject(new ProviderUnavailable(method, pattern));
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => {
      reject(new ProviderUnavailable(method, pattern));
    };
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error instanceof Error ? error : new ProviderUnavailable(method, pattern));
      },
    );
  });
}

/**
 * The reader of decision 21: a `client_credentials` token, kept until shortly before it expires. One
 * deadline of `timeoutMs` bounds each read, the token's request and the list's together (the lead's ruling
 * 10 after the review): a slow token endpoint leaves the list less time, not another `timeoutMs`.
 */
export function managementFactors(options: ManagementFactorsOptions): FactorReader {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const now = options.now ?? Date.now;
  let kept: { token: string; until: number } | undefined;
  let asking: Promise<string> | undefined;

  /** Sends one request; a request that fails or does not end in time is `ProviderUnavailable`. */
  async function send(
    method: string,
    pattern: string,
    url: URL,
    init: { headers: Record<string, string>; body?: string },
    signal: AbortSignal,
  ): Promise<{ status: number; body: unknown }> {
    try {
      const response = await fetch(url, { method, ...init, redirect: 'error', signal });
      const raw = await response.text();
      if (raw === '') return { status: response.status, body: null };
      try {
        return { status: response.status, body: JSON.parse(raw) as unknown };
      } catch {
        return { status: response.status, body: undefined };
      }
    } catch {
      throw new ProviderUnavailable(method, pattern);
    }
  }

  async function fetchToken(signal: AbortSignal): Promise<string> {
    const basic = Buffer.from(
      `${encodeURIComponent(options.appId)}:${encodeURIComponent(options.appSecret)}`,
    ).toString('base64');
    const asked = now();
    const { status, body } = await send(
      'POST',
      TOKEN_PATH,
      new URL(TOKEN_PATH, options.endpoint),
      {
        headers: {
          authorization: `Basic ${basic}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          resource: options.resource,
          scope: 'all',
        }).toString(),
      },
      signal,
    );
    const parsed = tokenAnswer.safeParse(body);
    if (status !== 200 || !parsed.success)
      throw new ProviderUnavailable('POST', TOKEN_PATH, status);
    const lifetimeMs = (parsed.data.expires_in ?? 0) * 1000;
    kept = { token: parsed.data.access_token, until: asked + lifetimeMs - TOKEN_MARGIN_MS };
    return parsed.data.access_token;
  }

  /**
   * The kept token while it is good, else a new one; concurrent callers share one request, which runs
   * under the deadline of the caller that began it, and each caller waits for it within its own.
   */
  function token(signal: AbortSignal): Promise<string> {
    if (kept !== undefined && now() < kept.until) return Promise.resolve(kept.token);
    asking ??= fetchToken(signal).finally(() => {
      asking = undefined;
    });
    return within(asking, signal, 'POST', TOKEN_PATH);
  }

  return {
    async enrolledSince(sub) {
      const signal = AbortSignal.timeout(timeoutMs);
      const bearer = await token(signal);
      const url = new URL(
        `/api/users/${encodeURIComponent(sub)}/mfa-verifications`,
        options.endpoint,
      );
      const { status, body } = await send(
        'GET',
        ENTRIES_PATTERN,
        url,
        { headers: { authorization: `Bearer ${bearer}` } },
        signal,
      );
      // The provider no longer knows the account: it has no factor.
      if (status === 404) return null;
      if (status === 401) kept = undefined;
      if (status !== 200) throw new ProviderUnavailable('GET', ENTRIES_PATTERN, status);
      const parsed = entriesAnswer.safeParse(body);
      if (!parsed.success) throw new ProviderUnavailable('GET', ENTRIES_PATTERN, status);
      let earliest: number | null = null;
      for (const entry of parsed.data) {
        if (!FACTOR_TYPES.has(entry.type.toLowerCase())) continue;
        const created = timeOf(entry.createdAt);
        if (!Number.isFinite(created))
          throw new ProviderUnavailable('GET', ENTRIES_PATTERN, status);
        if (earliest === null || created < earliest) earliest = created;
      }
      return earliest;
    },
  };
}

/** What the cache needs of a session: its account and the moment it signed in. */
export interface FactorSession {
  sub: string;
  signedInAt: number;
}

export interface FactorCache {
  /** Whether the session has a second factor; `unknown` when it cannot be learnt and nothing kept serves. */
  hasSecondFactor(session: FactorSession): Promise<boolean | 'unknown'>;
  /** Drops the kept answer of an account, so that the next question asks the provider. */
  forget(sub: string): void;
}

export interface FactorCacheOptions {
  reader: FactorReader;
  /** How long an answer is used. Defaults to five minutes. */
  maxAgeMs?: number;
  /** How many accounts' answers are kept; the oldest answer goes first. Defaults to 10,000. */
  maxAccounts?: number;
  now?: () => number;
}

interface Answer {
  /** The earliest creation time of a factor, or null for none. */
  since: number | null;
  /** When the provider gave it. */
  at: number;
}

/** A question to the provider about one account, and when it began. */
interface Question {
  answer: Promise<number | null>;
  at: number;
}

/**
 * The answers of decision 21, kept in the process per account. An answer is used for `maxAgeMs`; an answer
 * of none given before the session signed in is asked again, since a factor enrolled between the two
 * counts. When the provider cannot be asked, a kept answer stands, however old, except an answer of none
 * given before the session signed in, which says nothing of that session: the answer is then `unknown`, as
 * it is without a kept answer (the lead's ruling 10 after the review).
 *
 * One question per account runs at a time, and a session that signed in before it began takes its answer.
 * A session that signed in after it began asks again, since the running question may have read the list
 * before a factor enrolled at that sign-in; the later question's answer is the one kept.
 */
export function factorCache(options: FactorCacheOptions): FactorCache {
  const maxAgeMs = options.maxAgeMs ?? 300_000;
  const maxAccounts = options.maxAccounts ?? 10_000;
  const now = options.now ?? Date.now;
  // Insertion order is the order of the answers' arrival: the first key is the oldest answer.
  const answers = new Map<string, Answer>();
  // The running question of each account. An answer whose question was forgotten or replaced while it ran
  // is not kept.
  const asking = new Map<string, Question>();

  function keep(sub: string, answer: Answer): void {
    answers.delete(sub);
    answers.set(sub, answer);
    while (answers.size > maxAccounts) {
      const oldest = answers.keys().next();
      if (oldest.done === true) break;
      answers.delete(oldest.value);
    }
  }

  /** Whether a kept answer speaks of the session: a factor's time does; none, only from its sign-in on. */
  function speaksOf(answer: Answer, session: FactorSession): boolean {
    return answer.since !== null || answer.at >= session.signedInAt;
  }

  function ask(session: FactorSession): Promise<number | null> {
    const sub = session.sub;
    const running = asking.get(sub);
    if (running !== undefined && running.at >= session.signedInAt) return running.answer;
    const at = now();
    const question: Question = { answer: options.reader.enrolledSince(sub), at };
    asking.set(sub, question);
    return question.answer.then(
      (since) => {
        if (asking.get(sub) === question) {
          asking.delete(sub);
          keep(sub, { since, at });
        }
        return since;
      },
      (error: unknown) => {
        if (asking.get(sub) === question) asking.delete(sub);
        throw error;
      },
    );
  }

  function holds(since: number | null, session: FactorSession): boolean {
    return since !== null && since <= session.signedInAt;
  }

  return {
    async hasSecondFactor(session) {
      const kept = answers.get(session.sub);
      if (kept !== undefined && now() - kept.at < maxAgeMs && speaksOf(kept, session))
        return holds(kept.since, session);
      try {
        return holds(await ask(session), session);
      } catch {
        // The provider refused, did not answer in time or answered another shape.
        const standing = answers.get(session.sub);
        return standing === undefined || !speaksOf(standing, session)
          ? 'unknown'
          : holds(standing.since, session);
      }
    },
    forget(sub) {
      answers.delete(sub);
      asking.delete(sub);
    },
  };
}

/** An account found by its email (docs/slices/P1-02.md, decision 9 and part 2, ruling 17). */
export interface FoundAccount {
  /** The identity provider's id of the account. */
  sub: string;
  /** Whether the account has a TOTP or passkey entry now; backup codes alone are none. */
  secondFactor: boolean;
}

export interface AccountLookupOptions extends ManagementFactorsOptions {
  /** Where the count of a lookup that found other than one account is written; never the email. */
  logger?: Logger;
}

/** The path of the search as an error names it: the email stays out of every message. */
const USERS_PATTERN = '/api/users?search.primaryEmail={email}';

const usersAnswer = z.array(
  z.looseObject({
    id: z.string().min(1),
    primaryEmail: z.string().nullable().optional(),
  }),
);

/**
 * The account whose primary email is exactly `email`, compared without case, and whether it has a second
 * factor: through the reader's machine-to-machine application, a `client_credentials` token, the provider's
 * search by exact email, then the account's factor list. More than one account, or none, is `null`, and
 * the count is logged, never the email. One deadline of `timeoutMs` bounds the three requests together.
 * Throws `ProviderUnavailable` when the token's request or the search is refused, does not answer in time,
 * or answers another shape.
 *
 * Once the account is found, its factor list decides only whether a role granted to it waits (decision 6:
 * anything but a clear yes is `false`). A list that is refused, does not answer within what is left of the
 * deadline, or cannot be read is `secondFactor: false`, and that is logged by the status alone: the grant
 * is then stored waiting, not refused (the lead's ruling 30 after the review of part 2).
 *
 * It asks for its own token rather than the one `managementFactors` keeps: that one is held inside the
 * reader's closure. A granter's lookups are limited (30 in ten minutes), so the token request is rare.
 */
export async function findAccountByEmail(
  options: AccountLookupOptions,
  email: string,
): Promise<FoundAccount | null> {
  const logger = options.logger ?? createLogger({ service: 'app' });
  const address = email.trim();
  if (address === '') return null;
  const signal = AbortSignal.timeout(options.timeoutMs ?? 5_000);

  async function send(
    method: string,
    pattern: string,
    url: URL,
    init: { headers: Record<string, string>; body?: string },
  ): Promise<{ status: number; body: unknown }> {
    try {
      const response = await fetch(url, { method, ...init, redirect: 'error', signal });
      const raw = await response.text();
      if (raw === '') return { status: response.status, body: null };
      try {
        return { status: response.status, body: JSON.parse(raw) as unknown };
      } catch {
        return { status: response.status, body: undefined };
      }
    } catch {
      throw new ProviderUnavailable(method, pattern);
    }
  }

  const basic = Buffer.from(
    `${encodeURIComponent(options.appId)}:${encodeURIComponent(options.appSecret)}`,
  ).toString('base64');
  const granted = await send('POST', TOKEN_PATH, new URL(TOKEN_PATH, options.endpoint), {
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
  const token = tokenAnswer.safeParse(granted.body);
  if (granted.status !== 200 || !token.success) {
    throw new ProviderUnavailable('POST', TOKEN_PATH, granted.status);
  }
  const headers = { authorization: `Bearer ${token.data.access_token}` };

  const search = new URL('/api/users', options.endpoint);
  search.searchParams.set('search.primaryEmail', address);
  search.searchParams.set('mode.primaryEmail', 'exact');
  const users = await send('GET', USERS_PATTERN, search, { headers });
  const listed = usersAnswer.safeParse(users.body);
  if (users.status !== 200 || !listed.success) {
    throw new ProviderUnavailable('GET', USERS_PATTERN, users.status);
  }
  // The search is asked to be exact; an answer is held to it again, without case, so that a provider that
  // matched a part of an address finds nobody here.
  const wanted = address.toLowerCase();
  const found = listed.data.filter((user) => user.primaryEmail?.toLowerCase() === wanted);
  const [account] = found;
  if (found.length !== 1 || account === undefined) {
    logger.info('account lookup found other than one account', { count: found.length });
    return null;
  }

  let entries: { status: number; body: unknown };
  try {
    entries = await send(
      'GET',
      ENTRIES_PATTERN,
      new URL(`/api/users/${encodeURIComponent(account.id)}/mfa-verifications`, options.endpoint),
      { headers },
    );
  } catch {
    // No answer within the deadline, or none at all: no clear yes, so no second factor (decision 6).
    logger.warn('account lookup read no factor list', { status: null });
    return { sub: account.id, secondFactor: false };
  }
  // The account went between the two requests: it is not found.
  if (entries.status === 404) {
    logger.info('account lookup found other than one account', { count: 0 });
    return null;
  }
  const factors = entriesAnswer.safeParse(entries.body);
  if (entries.status !== 200 || !factors.success) {
    // A refusal or an answer of another shape: no clear yes either.
    logger.warn('account lookup read no factor list', { status: entries.status });
    return { sub: account.id, secondFactor: false };
  }
  return {
    sub: account.id,
    secondFactor: factors.data.some((entry) => FACTOR_TYPES.has(entry.type.toLowerCase())),
  };
}
