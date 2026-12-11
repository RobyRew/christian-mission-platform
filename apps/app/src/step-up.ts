/**
 * The step-up of a staff session (docs/slices/P1-02.md, part 2, rulings 13 to 15): a sign-in that asks the
 * identity provider for a new authentication with a second factor, and what a guard reads of a session made
 * by one.
 *
 * `signedInAt` is not read here: it moves at every callback, one that passed through the provider's own
 * session without asking for anything included. The time and the class of the authentication are the ID
 * token's (`authenticatedAt`, `acr`, `amr`), which the session helper (v0.4.0) gives.
 */
import { LOGTO_ACR } from '@robyrew/astro-logto';

import { isOwnPath } from './staff.ts';

/** The route of the step-up: the helper's sign-in with a new authentication and the class `mfa`. */
export const STEP_UP_PATH = '/auth/step-up';

/**
 * Where a sign-in or a step-up that did not complete lands (ruling 13): a public page that says so, and that
 * a step-up asks for a second factor, with a link to `/account/second-factor`.
 */
export const SIGN_IN_FAILED_PATH = '/auth/failed';

/** How long an authentication with a second factor counts as recent (ruling 15). */
export const RECENT_SIGN_IN_MS = 15 * 60_000;

/** What the step-up reads of a session. Each field is absent or null when the provider gave none. */
export interface Authentication {
  authenticatedAt?: number | null | undefined;
  acr?: string | null | undefined;
  amr?: readonly string[] | null | undefined;
}

/**
 * Whether the session's authentication was made with a second factor: the class `urn:logto:acr:mfa`, with
 * `mfa` among the methods (ruling 14).
 */
export function withSecondFactor(session: Authentication): boolean {
  return session.acr === LOGTO_ACR.mfa && (session.amr ?? []).includes('mfa');
}

/**
 * Whether the session's authentication is recent (ruling 15): made with a second factor, at most
 * `RECENT_SIGN_IN_MS` before `now`, and not after it.
 */
export function isRecentSignIn(session: Authentication, now: number): boolean {
  const at = session.authenticatedAt;
  if (typeof at !== 'number' || !Number.isFinite(at)) return false;
  return withSecondFactor(session) && at <= now && now - at <= RECENT_SIGN_IN_MS;
}

/**
 * Whether the session has a second factor, as the guard reads it (ruling 14, amended by ruling 31): a
 * session made by the step-up answers yes without asking while its authentication is recent
 * (`isRecentSignIn`); after that, as any other session, it is answered by `ask`, the factor list. A factor
 * removed at the provider then closes the staff permissions within the factor list's kept answer, not at
 * the end of the session.
 */
export function secondFactorOf(
  session: Authentication,
  now: number,
  ask: () => Promise<boolean | 'unknown'>,
): Promise<boolean | 'unknown'> {
  return isRecentSignIn(session, now) ? Promise.resolve(true) : ask();
}

/**
 * The address a sign-in route sends the browser to instead of starting, when its `?returnTo=` is not a
 * path of this service (`isOwnPath`): the same route and query without `returnTo`; nothing when the query
 * holds no `returnTo` or one that is. The session helper keeps a same-site path but takes control
 * characters, and `/<tab>/host` reaches a browser as `//host` (the review of P1-02 part 2), so the route
 * drops such a value before the helper reads it.
 */
export function withoutForeignReturnTo(url: URL): string | undefined {
  const values = url.searchParams.getAll('returnTo');
  if (values.length === 0) return undefined;
  if (values.length === 1 && isOwnPath(values[0] ?? '')) return undefined;
  const kept = new URLSearchParams(url.search);
  kept.delete('returnTo');
  const query = kept.toString();
  return query === '' ? url.pathname : `${url.pathname}?${query}`;
}
