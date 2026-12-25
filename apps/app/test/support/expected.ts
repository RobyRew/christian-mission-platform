/**
 * The outcome the plan gives for a request, computed from the kind of the route's guard, the page mark,
 * the conditions the route holds and `expectedAccess` of the access harness (docs/slices/P0-02c.md,
 * decisions 3, 5, 7 and 8). It imports nothing of the code that decides access in production: a test that
 * compares the guard with it compares two readings of the plan.
 */
import { ROLES } from '@platform/core/access/catalogue';
import {
  expectedAccess,
  expectedAnywhere,
  type Expectation,
  type Persona,
} from '@platform/core/access/harness';
import { type Target } from '@platform/core/access/scopes';

import { type Outcome } from '../../src/guard.ts';
import { type Guard, type Params, type RouteEntry } from '../../src/routes.ts';

/** An outcome reduced to what a caller sees: a pass, a redirect, or a status with its word. */
export type Expected = { pass: true } | { redirect: string } | { status: number; error: string };

/** The parameters of a request to a target: the season it names, under the name the routes use for it. */
export function paramsOf(target: Target): Params {
  return { season: target.season };
}

/** The address of a request to a route of this pattern for a target. */
export function urlFor(pattern: string, target: Target): URL {
  const path = pattern.replace('[season]', target.season ?? 'none');
  return new URL(`https://app.example.org${path}?from=matrix`);
}

/** The guard's outcome in the shape of `Expected`; a redirect is made absolute against the request. */
export function reduce(outcome: Outcome, url: URL): Expected {
  if (outcome.pass) return { pass: true };
  if ('redirect' in outcome) return { redirect: new URL(outcome.redirect, url).href };
  return { status: outcome.status, error: outcome.error };
}

function guardFor(entry: RouteEntry, method: string): Guard | undefined {
  const named = (entry.methods as Record<string, Guard | undefined>)[method];
  if (named !== undefined) return named;
  return method === 'HEAD' ? entry.methods.GET : undefined;
}

/** The card of the door (docs/slices/P1-23.md, section 2), with the address to come back to. */
function doorRedirect(url: URL): Expected {
  const target = new URL('/', url);
  target.searchParams.set('returnTo', `${url.pathname}${url.search}`);
  return { redirect: target.href };
}

export function expectedOutcome(
  entry: RouteEntry,
  method: string,
  who: Persona,
  target: Target,
  url: URL,
): Expected {
  const guard = guardFor(entry, method);
  if (guard === undefined) return { status: 405, error: 'method-not-allowed' };
  if (guard.kind === 'public' || guard.kind === 'webhook') return { pass: true };
  // The pages of an application (docs/slices/P1-19.md, rule 7): the form, its posts and the page that asks for
  // a code are anyone's; the rest is for a session or a pass, and leads to the page that asks for a code.
  if (guard.kind === 'applicant') {
    if (guard.open === true || who.person !== undefined) return { pass: true };
    return entry.page === true && (method === 'GET' || method === 'HEAD')
      ? { redirect: new URL('/applications', url).href }
      : { status: 401, error: 'unauthenticated' };
  }
  if (who.person === undefined) {
    if (entry.page === true && (method === 'GET' || method === 'HEAD')) return doorRedirect(url);
    return { status: 401, error: 'unauthenticated' };
  }
  if (guard.kind === 'session') return { pass: true };
  // The control panel's own pages (docs/slices/P1-18.md): a staff role, and the session's second factor.
  if (guard.kind === 'staff') {
    if (!isStaff(who)) return { status: 403, error: 'forbidden' };
    return who.secondFactor ? { pass: true } : { status: 403, error: 'second-factor' };
  }

  const aimed = guard.target(paramsOf(target));
  if (aimed === undefined) return { status: 404, error: 'not-found' };
  const held = guard.holds ?? [];
  // A guard that asks for the permission anywhere is read in the persona's own scope (P1-13, decision 3).
  const expected = (persona: Persona): Expectation =>
    guard.anywhere === true
      ? expectedAnywhere(persona, guard.permission)
      : expectedAccess(persona, guard.permission, aimed);
  const access = expected(who);
  if (access.allowed) {
    if (!access.conditions.every((condition) => held.includes(condition))) {
      return { status: 403, error: 'forbidden' };
    }
    // The matrix's sessions come from no step-up: a route that asks for a recent sign-in with a second
    // factor (docs/slices/P1-02.md, part 2, ruling 15) refuses every persona the permission lets through.
    return guard.recent === true ? { status: 403, error: 'recent-sign-in' } : { pass: true };
  }
  // A staff persona without a second factor is told so exactly where the same persona with one would
  // pass. A way that stays closed with the factor, because the route does not hold its conditions, is a
  // plain refusal: enrolling a factor would change nothing.
  if (isStaff(who) && !who.secondFactor) {
    const withFactor = expected({ ...who, secondFactor: true });
    if (
      withFactor.allowed &&
      withFactor.conditions.every((condition) => held.includes(condition))
    ) {
      return { status: 403, error: 'second-factor' };
    }
  }
  return { status: 403, error: 'forbidden' };
}

function isStaff(who: Persona): boolean {
  return who.role !== undefined && ROLES[who.role].staff;
}
