/**
 * The bot check of the public forms (docs/slices/P1-09.md, decision 10; docs/slices/P1-19.md, rule 4, which
 * moved it here from `web`, since `app` asks it too): the vendor's invisible widget
 * puts a token in the form, and the server asks the vendor whether that token passes.
 *
 * The vendor's origin is written here once, as the default of the setting `TURNSTILE_ORIGIN` (P-49 wrote
 * the payment provider's the same way); a deployment or a browser test names another with the setting.
 *
 * The visitor's network address (`remoteip`) is not sent: the vendor sees the address of the browser that
 * ran its widget. No secret, token or address is logged; a refusal is logged by its reason and the
 * vendor's error codes, a failure to reach the vendor by the error's name and code.
 */
import type { Logger } from '../log.ts';

/** The vendor's origin: the widget's script and the verification are served there. */
export const TURNSTILE_DEFAULT_ORIGIN = 'https://challenges.cloudflare.com';

/** The path of the widget's script under the vendor's origin. */
export const TURNSTILE_SCRIPT_PATH = '/turnstile/v0/api.js';

/** The path the server posts a token to under the vendor's origin. */
export const TURNSTILE_VERIFY_PATH = '/turnstile/v0/siteverify';

/** How long the server waits for the vendor's answer before it gives `unavailable` (decision 8, step 8). */
export const VERIFY_TIMEOUT_MS = 5_000;

/** The longest token passed to the vendor; a longer one is refused without a call. */
export const MAX_CHALLENGE_LENGTH = 2_048;

/**
 * The vendor's published test secrets: the first passes every token, the second fails every token, the
 * third answers that the token was spent. A deployment runs on them until it has its own keys (I-24).
 */
const TEST_SECRETS: ReadonlySet<string> = new Set(
  ['1', '2', '3'].map((first) => `${first}x${'0'.repeat(31)}AA`),
);

/** A vendor's error code as it may be logged: lower-case words joined by hyphens, nothing else. */
const ERROR_CODE = /^[a-z0-9-]{1,64}$/;

/** Whether `secret` is one of the vendor's published test secrets, under which no action or host is held. */
export function isTestSecret(secret: string): boolean {
  return TEST_SECRETS.has(secret);
}

/** What one verification needs besides the token. */
export interface ChallengeCall {
  /** The deployment's secret key. */
  secret: string;
  /** The vendor's origin, `TURNSTILE_ORIGIN` or its default. */
  origin: string;
  /** The action the widget was drawn with: `contact`, `location` or `apply`. */
  action: string;
  /** The host of the service's own origin, which the vendor names as the page the widget ran on. */
  hostname: string;
  /** The submission id of the form token, so that the vendor answers a repeated call as the first. */
  idempotencyKey: string;
  /** Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Defaults to `VERIFY_TIMEOUT_MS`. */
  timeoutMs?: number;
  /** Where a refusal or a failure is logged; nothing is logged without it. */
  log?: Logger;
}

export type ChallengeResult = 'pass' | 'fail' | 'unavailable';

/** The vendor's answer, as far as it is read. */
interface VerifyAnswer {
  success?: unknown;
  action?: unknown;
  hostname?: unknown;
  'error-codes'?: unknown;
}

/** The vendor's error codes in a form that may be logged, joined by commas; `null` when there are none. */
function errorCodes(answer: VerifyAnswer): string | null {
  const codes = answer['error-codes'];
  if (!Array.isArray(codes)) return null;
  const kept = codes.filter(
    (code): code is string => typeof code === 'string' && ERROR_CODE.test(code),
  );
  return kept.length === 0 ? null : kept.slice(0, 8).join(',');
}

/** The name and the code of a failure to reach the vendor; never its message, which can name the host. */
function failure(error: unknown): { error: string; code: string | null } {
  const name = error instanceof Error ? error.name : typeof error;
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : null;
  return { error: name, code };
}

/** Marks the end of the wait for the vendor. */
const TIMED_OUT = Symbol('timed out');

/**
 * Posts `token` to the vendor's verification and reads the answer. `pass` only on `success: true` and,
 * where the secret is not a test secret, the action and the host the widget ran under. `fail` on any other
 * answer, an answer that is not JSON, an empty token or one longer than `MAX_CHALLENGE_LENGTH` (no call is
 * made for these two). `unavailable` when the vendor does not answer within the timeout, the call fails
 * on the network, or the vendor answers with a status of 500 or above.
 */
export async function verifyChallenge(
  token: string,
  call: ChallengeCall,
): Promise<ChallengeResult> {
  const log = call.log;
  if (token === '' || token.length > MAX_CHALLENGE_LENGTH) {
    log?.info('bot check refused', { reason: token === '' ? 'no_token' : 'too_long' });
    return 'fail';
  }

  const body = new URLSearchParams({
    secret: call.secret,
    response: token,
    idempotency_key: call.idempotencyKey,
  });
  const send = call.fetch ?? fetch;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The wait is held by a timer of its own as well as the signal, so that a call that ignores the signal
  // still ends at the timeout.
  const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(TIMED_OUT);
    }, call.timeoutMs ?? VERIFY_TIMEOUT_MS);
  });

  /** The status of the vendor's answer and its body read as JSON, or `undefined` when it is not JSON. */
  const exchange = async (): Promise<{ status: number; answer: unknown }> => {
    const response = await send(new URL(TURNSTILE_VERIFY_PATH, call.origin).href, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
      redirect: 'error',
    });
    if (response.status >= 500) return { status: response.status, answer: undefined };
    try {
      return { status: response.status, answer: await response.json() };
    } catch {
      // A body that does not parse as JSON is an answer the server cannot read: a refusal.
      return { status: response.status, answer: undefined };
    }
  };

  let outcome: { status: number; answer: unknown } | typeof TIMED_OUT;
  try {
    outcome = await Promise.race([exchange(), timeout]);
  } catch (error) {
    log?.warn('bot check unavailable', failure(error));
    return 'unavailable';
  } finally {
    clearTimeout(timer);
  }

  if (outcome === TIMED_OUT) {
    log?.warn('bot check unavailable', { error: 'timeout', code: null });
    return 'unavailable';
  }
  if (outcome.status >= 500) {
    log?.warn('bot check unavailable', { error: 'status', code: String(outcome.status) });
    return 'unavailable';
  }
  const answer = outcome.answer;
  if (typeof answer !== 'object' || answer === null || Array.isArray(answer)) {
    log?.info('bot check refused', { reason: 'not_json', codes: null });
    return 'fail';
  }
  const read = answer as VerifyAnswer;
  if (read.success !== true) {
    log?.info('bot check refused', { reason: 'success', codes: errorCodes(read) });
    return 'fail';
  }
  if (!isTestSecret(call.secret)) {
    if (read.action !== call.action) {
      log?.info('bot check refused', { reason: 'action', codes: null });
      return 'fail';
    }
    if (read.hostname !== call.hostname) {
      log?.info('bot check refused', { reason: 'hostname', codes: null });
      return 'fail';
    }
  }
  return 'pass';
}
