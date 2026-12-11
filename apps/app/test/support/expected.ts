/**
 * The outcome the plan gives for a request, computed from the kind of the route's guard, the page mark,
 * the conditions the route holds and `expectedAccess` of the access harness (docs/slices/P0-02c.md,
 * decisions 3, 5, 7 and 8). It imports nothing of the code that decides access in production: a test that
 * compares the guard with it compares two readings of the plan.
 */
import { IDENTITY_PATHS } from '@platform/core/identity';
import { ROLES } from '@platform/core/access/catalogue';
import { expectedAccess, type Persona } from '@platform/core/access/harness';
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

function signInRedirect(url: URL): Expected {
  const target = new URL(IDENTITY_PATHS.signIn, url);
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
  if (who.person === undefined) {
    if (entry.page === true && (method === 'GET' || method === 'HEAD')) return signInRedirect(url);
    return { status: 401, error: 'unauthenticated' };
  }
  if (guard.kind === 'session') return { pass: true };

  const aimed = guard.target(paramsOf(target));
  if (aimed === undefined) return { status: 404, error: 'not-found' };
  const held = guard.holds ?? [];
  const access = expectedAccess(who, guard.permission, aimed);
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
    const withFactor = expectedAccess({ ...who, secondFactor: true }, guard.permission, aimed);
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
