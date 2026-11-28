/**
 * What every request to this service passes through (docs/slices/P0-02c.md): the guard of the route it
 * reached. A route that is not in the manifest is refused here, before any of its code runs.
 */
import { defineMiddleware } from 'astro:middleware';

import { guard, type Loaders, refusal } from './guard.ts';
import { routeOf } from './routes.ts';

function unreached(): Promise<never> {
  return Promise.reject(new Error('No session exists in this build, so nothing leads here'));
}

/**
 * The loaders of this build. The session comes with the release of the session helper
 * (docs/slices/P0-02c.md, part 2): until then every request is signed out, so a route of the kinds
 * `session` and `permission` answers as to a visitor, and nothing reads a person, an actor or a second
 * factor.
 */
const LOADERS: Loaders = {
  session: () => Promise.resolve(undefined),
  person: unreached,
  actor: unreached,
  secondFactor: unreached,
};

export const onRequest = defineMiddleware(async (context, next) => {
  const outcome = await guard({
    // A route is named by the pattern the router matched, not by the address as written: the router
    // decodes an address before it matches it.
    entry: routeOf(context.routePattern),
    method: context.request.method,
    params: context.params,
    url: context.url,
    loaders: LOADERS,
  });
  if (!outcome.pass) return refusal(outcome);
  context.locals.access = outcome.access;
  return next();
});
