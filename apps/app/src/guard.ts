/**
 * The guard every request to this service passes (docs/slices/P0-02c.md, docs/plan/02-architecture.md §3).
 * It is chosen by the route the request reached, reads the session, the person and the person's roles
 * through the loaders it is given, and asks `authorize`: nothing else decides access.
 */
import {
  type Actor,
  type Alternative,
  authorize,
  authorizeAnywhere,
  type Decision,
} from '@platform/core/access/authorize';
import { isId, type Target } from '@platform/core/access/scopes';
import type { OriginAnswer } from '@platform/core/http/origin-check';
import { IDENTITY_PATHS } from '@platform/core/identity';
import { allowedMethods, isMethod, type Method, METHODS } from '@platform/core/routes';

import type { Guard, Params, RouteEntry } from './routes.ts';
import { isRecentSignIn } from './step-up.ts';

/**
 * A signed-in account (docs/slices/P0-02c.md, decision 19). Access is decided by `sub` alone; the handle
 * and the email are shown or used by what names them, never read by a guard.
 */
export interface Session {
  /** The identity provider's id of the account. */
  sub: string;
  /** When the callback made the session, in milliseconds; a refresh of the session does not move it. */
  signedInAt: number;
  /** The account's handle as the shared rule shows it, or the fallback made from its id. */
  handle: string;
  /** The account's email, only when the provider says it is verified. */
  verifiedEmail: string | undefined;
  /**
   * When the person last authenticated at the provider (the ID token's `auth_time`), its class and its
   * methods (docs/slices/P1-02.md, part 2, ruling 14); absent or null when the provider gave none.
   */
  authenticatedAt?: number | null | undefined;
  acr?: string | null | undefined;
  amr?: readonly string[] | null | undefined;
}

/**
 * What a route is handed once its guard passed. A `public` or a `webhook` route gets nothing; a `session`
 * route the session and the person linked to its account, if any; an `applicant` route those and the person of
 * an applicant's pass; a `permission` route all but the pass.
 */
export interface Access {
  session: Session | undefined;
  person: string | undefined;
  /**
   * The person of the live pass the browser holds (docs/slices/P1-19.md, rule 7), on an `applicant` route
   * alone. `person` is this one when there is no session: someone signed in acts as their own account's
   * person or as nobody yet, never as whoever proved an address in this browser before them.
   */
  pass?: string | undefined;
  /** The person's actor, with the second factor of the session. */
  actor: Actor | undefined;
  /** The ways the actor holds the route's permission for its target, under conditions the route holds. */
  decision: Extract<Decision, { allowed: true }> | undefined;
}

/** What the guard reads with. A guard that needs none of them calls none. */
export interface Loaders {
  session(): Promise<Session | undefined>;
  /** The person an account is linked to, or nothing. */
  person(sub: string): Promise<string | undefined>;
  /**
   * The person of the applicant's pass the browser holds, or nothing (docs/slices/P1-19.md, rule 7). Asked by
   * the guard of an `applicant` route and by no other.
   */
  pass(): Promise<string | undefined>;
  /** The person's actor as without a second factor, or nothing for a person that is not there. */
  actor(person: string): Promise<Actor | undefined>;
  /** Whether the session has a second factor; `unknown` when it could not be learnt. */
  secondFactor(session: Session): Promise<boolean | 'unknown'>;
}

/** The word of a refusal. It names no permission, role, person or scope. */
export type Refusal =
  | 'not-found'
  | 'method-not-allowed'
  | 'origin'
  | 'unauthenticated'
  | 'forbidden'
  | 'second-factor'
  /** A route that requires a recent sign-in with a second factor (docs/slices/P1-02.md, ruling 15). */
  | 'recent-sign-in'
  | 'identity-provider-unavailable';

export type Outcome =
  | { pass: true; access: Access }
  /** A page read without a session: where the browser is sent to sign in. */
  | { pass: false; redirect: string }
  | {
      pass: false;
      status: 401 | 403 | 404 | 405 | 503;
      error: Refusal;
      /** With a 405: the methods the route answers. */
      allow?: string;
    };

const NOTHING: Access = {
  session: undefined,
  person: undefined,
  actor: undefined,
  decision: undefined,
};

function refuse(status: 401 | 403 | 404 | 503, error: Refusal): Outcome {
  return { pass: false, status, error };
}

/** The methods an entry names itself. */
function namedMethods(entry: RouteEntry): Method[] {
  return METHODS.filter((method) => Object.hasOwn(entry.methods, method));
}

/** The guard a method of an entry passes: its own, or for `HEAD` that of `GET`. */
function guardOf(entry: RouteEntry, method: string): Guard | undefined {
  if (!isMethod(method)) return undefined;
  if (Object.hasOwn(entry.methods, method)) return entry.methods[method];
  if (method === 'HEAD' && Object.hasOwn(entry.methods, 'GET')) return entry.methods.GET;
  return undefined;
}

/** Where an applicant without a pass or a session proves their address. */
const APPLICATIONS = '/applications';

/**
 * Where a page's reader is sent to sign in, with the address to come back to: the path and query of the
 * request. A path that begins with two slashes, or a slash and a backslash, would be read by a browser as
 * another host; such a request is sent to the sign-in with no address to come back to.
 */
function signInAddress(url: URL): string {
  const back = url.pathname + url.search;
  if (!/^\/(?![/\\])/.test(back)) return IDENTITY_PATHS.signIn;
  return `${IDENTITY_PATHS.signIn}?returnTo=${encodeURIComponent(back)}`;
}

/**
 * Whether every scope a target names is an id as ids are compared: `seasonTarget` gives no other, and a
 * target function a route writes itself is held to the same.
 */
function namesOnlyIds(target: Target): boolean {
  return [target.season, target.region, target.team].every(
    (scope) => scope === undefined || isId(scope),
  );
}

/** The ways the actor holds the permission, for the target or in any place, under conditions the route holds. */
function heldWays(
  actor: Actor,
  guard: Extract<Guard, { kind: 'permission' }>,
  target: Target | 'anywhere',
): Alternative[] {
  const decision =
    target === 'anywhere'
      ? authorizeAnywhere(actor, guard.permission)
      : authorize(actor, guard.permission, target);
  if (!decision.allowed) return [];
  const holds: readonly string[] = guard.holds ?? [];
  return decision.alternatives.filter((way) =>
    way.conditions.every((condition) => holds.includes(condition)),
  );
}

/**
 * Whether a read of a route would pass for `actor` in a session with a second factor. Asked of the actor a
 * refused reader would be once their waiting roles are active, for the words of the refusal; it lets nobody in.
 */
export function wouldOpen(entry: RouteEntry | undefined, params: Params, actor: Actor): boolean {
  const taken = entry?.methods.GET;
  if (taken?.kind === 'staff') return actor.assignments.some((assignment) => assignment.staff);
  if (taken?.kind !== 'permission') return false;
  const target = taken.anywhere === true ? 'anywhere' : taken.target(params);
  if (target === undefined || (target !== 'anywhere' && !namesOnlyIds(target))) return false;
  return heldWays({ ...actor, secondFactor: true }, taken, target).length > 0;
}

/**
 * Whether a request passes the guard of the route it reached, and what its route is handed.
 *
 * A request that changes something has to come from a page of this service: `origin` is the answer of the
 * origin check for it (docs/slices/P0-10.md, decision 5), which is `pass` for every read. It is asked once
 * the route and the method are known and before a session is read. A `webhook` route is exempt: no browser
 * calls it, and it checks its sender's signature itself.
 *
 * A request without a session learns nothing of what the route takes: the session is read before the
 * target. The second factor is asked only when the actor holds a staff role, since nothing else could
 * change the answer. An applicant's pass is read on the routes of the kind `applicant` and on no other, and
 * gives a person without an actor: no role and no permission of theirs is loaded, whoever they are
 * (docs/slices/P1-19.md, rule 7). When it cannot be learnt the guard decides as without one: what then passes stands,
 * and only where a second factor would have opened a way is the request told that the identity provider
 * is not there.
 */
export async function guard(input: {
  /** The entry of the route the router matched; nothing for a route that is not listed. */
  entry: RouteEntry | undefined;
  method: string;
  params: Params;
  url: URL;
  /** What the origin check says of the request: `checkOrigin` of `@platform/core/http/origin-check`. */
  origin: OriginAnswer;
  loaders: Loaders;
  /** The moment the request is judged at, in milliseconds; the clock's when absent. */
  now?: number;
}): Promise<Outcome> {
  const { entry, method, params, url, origin, loaders } = input;
  if (entry === undefined) return refuse(404, 'not-found');
  const taken = guardOf(entry, method);
  if (taken === undefined) {
    return {
      pass: false,
      status: 405,
      error: 'method-not-allowed',
      allow: allowedMethods(namedMethods(entry)).join(', '),
    };
  }
  if (taken.kind !== 'webhook' && origin !== 'pass') return refuse(403, 'origin');
  if (taken.kind === 'public' || taken.kind === 'webhook') return { pass: true, access: NOTHING };

  const session = await loaders.session();
  if (taken.kind === 'applicant') {
    const own = session === undefined ? undefined : await loaders.person(session.sub);
    const pass = await loaders.pass();
    if (session === undefined && pass === undefined && taken.open !== true) {
      const reads = method === 'GET' || method === 'HEAD';
      if (entry.page === true && reads) return { pass: false, redirect: APPLICATIONS };
      return refuse(401, 'unauthenticated');
    }
    return {
      pass: true,
      access: {
        session,
        person: session === undefined ? pass : own,
        pass,
        actor: undefined,
        decision: undefined,
      },
    };
  }
  if (session === undefined) {
    const reads = method === 'GET' || method === 'HEAD';
    if (entry.page === true && reads) return { pass: false, redirect: signInAddress(url) };
    return refuse(401, 'unauthenticated');
  }
  if (taken.kind === 'session') {
    const person = await loaders.person(session.sub);
    return { pass: true, access: { session, person, actor: undefined, decision: undefined } };
  }

  if (taken.kind === 'staff') {
    // The control panel's own pages: a person who holds a staff role, in a session with a second factor.
    const person = await loaders.person(session.sub);
    if (person === undefined) return refuse(403, 'forbidden');
    const loaded = await loaders.actor(person);
    if (!loaded?.assignments.some((assignment) => assignment.staff)) {
      return refuse(403, 'forbidden');
    }
    const factor = await loaders.secondFactor(session);
    if (factor !== true) {
      return factor === 'unknown'
        ? refuse(503, 'identity-provider-unavailable')
        : refuse(403, 'second-factor');
    }
    return {
      pass: true,
      access: { session, person, actor: { ...loaded, secondFactor: true }, decision: undefined },
    };
  }

  const target = taken.anywhere === true ? 'anywhere' : taken.target(params);
  if (target === undefined || (target !== 'anywhere' && !namesOnlyIds(target))) {
    return refuse(404, 'not-found');
  }
  // An account linked to no person is a session without an actor: it holds no permission.
  const person = await loaders.person(session.sub);
  if (person === undefined) return refuse(403, 'forbidden');
  const loaded = await loaders.actor(person);
  if (loaded === undefined) return refuse(403, 'forbidden');

  const factor = loaded.assignments.some((assignment) => assignment.staff)
    ? await loaders.secondFactor(session)
    : false;
  const actor: Actor = { ...loaded, secondFactor: factor === true };
  const ways = heldWays(actor, taken, target);
  if (ways.length > 0) {
    // A route that changes roles asks for a recent sign-in with a second factor after every other check
    // (docs/slices/P1-02.md, part 2, ruling 15): a session that may act, but not now, is told to step up.
    if (taken.recent === true && !isRecentSignIn(session, input.now ?? Date.now())) {
      return refuse(403, 'recent-sign-in');
    }
    return {
      pass: true,
      access: { session, person, actor, decision: { allowed: true, alternatives: ways } },
    };
  }
  // Refused. Whether a second factor is all that is missing: with one, a way the route holds would be open.
  if (factor !== true && heldWays({ ...loaded, secondFactor: true }, taken, target).length > 0) {
    return factor === 'unknown'
      ? refuse(503, 'identity-provider-unavailable')
      : refuse(403, 'second-factor');
  }
  return refuse(403, 'forbidden');
}

/** The answer of a request that did not pass: a redirect to the sign-in, or one word and its status. */
export function refusal(outcome: Exclude<Outcome, { pass: true }>): Response {
  if ('redirect' in outcome) {
    return new Response(null, {
      status: 303,
      headers: { location: outcome.redirect, 'cache-control': 'no-store' },
    });
  }
  const headers = new Headers({ 'cache-control': 'no-store' });
  if (outcome.allow !== undefined) headers.set('allow', outcome.allow);
  return Response.json({ error: outcome.error }, { status: outcome.status, headers });
}
