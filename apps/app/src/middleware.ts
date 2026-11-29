/**
 * What every request to this service passes through (docs/slices/P0-02c.md, docs/slices/P0-10.md): a
 * request id, the content policy header, and the guard of the route it reached. A route that is not in the
 * manifest is refused here, before any of its code runs.
 */
import { answerPolicy, type PolicyOptions } from '@platform/core/http/headers';
import { checkOrigin } from '@platform/core/http/origin-check';
import { requestId } from '@platform/core/http/request-id';
import { defineMiddleware, sequence } from 'astro:middleware';

import { guard, type Loaders, refusal } from './guard.ts';
import { routeOf } from './routes.ts';
import { loadSettings } from './settings.ts';

// Read once, when the server takes its first request. A setting at fault fails every request, the health
// probe included, so a deployment with a wrong environment is not put into service.
const settings = loadSettings(process.env);

/** What the policy of an answer is made from: the same for every answer of this process. */
const POLICY_OPTIONS: PolicyOptions = {
  service: 'app',
  ...(settings.identityOrigin === undefined ? {} : { identityOrigin: settings.identityOrigin }),
  ...(settings.chatOrigin === undefined ? {} : { chatOrigin: settings.chatOrigin }),
};

/**
 * The policy an answer leaves with, from the one it came back with, its content type, its status and
 * whether it has a body; `null` leaves the answer's header as it is.
 */
const policyOf = answerPolicy(POLICY_OPTIONS);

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

/** The proxy's id of the request when it is in form, a new one otherwise; sent back with the answer. */
const requestIds = defineMiddleware(async (context, next) => {
  const id = requestId(context.request.headers.get('x-request-id'));
  context.locals.requestId = id;
  const response = await next();
  response.headers.set('X-Request-Id', id);
  return response;
});

/**
 * The policy of each answer (docs/slices/P0-10.md, decision 4). A page comes back with the policy the
 * framework wrote for it, its scripts and styles by their hashes, and leaves with that policy completed.
 * An answer without a policy leaves with the directives that need no page. An answer that is not a page and
 * has a policy of its own, such as a published file, keeps it and leaves with those directives beside it.
 *
 * A 404 or a 500 without a body keeps the header it came back with (docs/slices/P1-04.md, ruling 21): the
 * framework answers such an answer of a page with the site's error page and keeps the first answer's
 * headers over the page's, so a policy set here would replace the error page's completed one. An
 * endpoint's bodyless 404 then leaves with the policy the server sets on every answer (ruling 20).
 */
const policy = defineMiddleware(async (_context, next) => {
  const response = await next();
  const decided = policyOf({
    policy: response.headers.get('Content-Security-Policy'),
    contentType: response.headers.get('Content-Type'),
    status: response.status,
    bodyless: response.body === null,
  });
  if (decided !== null) response.headers.set('Content-Security-Policy', decided);
  return response;
});

const guarded = defineMiddleware(async (context, next) => {
  context.locals.settings = settings;
  const outcome = await guard({
    // A route is named by the pattern the router matched, not by the address as written: the router
    // decodes an address before it matches it.
    entry: routeOf(context.routePattern),
    method: context.request.method,
    params: context.params,
    url: context.url,
    origin: checkOrigin(context.request, settings.origin),
    loaders: LOADERS,
  });
  if (!outcome.pass) return refusal(outcome);
  context.locals.access = outcome.access;
  return next();
});

export const onRequest = sequence(requestIds, policy, guarded);
