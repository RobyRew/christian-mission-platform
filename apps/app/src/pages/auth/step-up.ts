import { LOGTO_ACR } from '@robyrew/astro-logto';
import type { APIRoute } from 'astro';

import { identityAnswer } from '../../session.ts';
import { withoutForeignReturnTo } from '../../step-up.ts';

export const prerender = false;

/**
 * Starts a step-up (docs/slices/P1-02.md, part 2, ruling 13): the session helper's sign-in asking the
 * identity provider for a new authentication (`prompt=login`, `max_age=0`) of the class
 * `urn:logto:acr:mfa`, which makes an account without a second factor bind one. The callback is the
 * sign-in's; a step-up whose ID token does not carry what it asked for is a failed callback. `?returnTo=`
 * names a path of this service to come back to. The middleware took a token of the sign-in bucket first.
 *
 * `GET` is the link of a page, `POST` the button of the question "Confirm it is you" (docs/slices/P1-22.md, 3.1;
 * components/step-up/SecondStep.astro): the same step, whose body is not read. What was typed in the form under the
 * question is held apart from it (src/held-form.ts), so nothing of it is in the address or goes to the provider.
 */
export const GET = ((context) => {
  // A `returnTo` that is not a path of this service is dropped before the helper reads it.
  const elsewhere = withoutForeignReturnTo(context.url);
  if (elsewhere !== undefined) return context.redirect(elsewhere, 303);
  return identityAnswer('step-up', () =>
    context.locals.services().auth.signIn(context, { fresh: true, acrValues: [LOGTO_ACR.mfa] }),
  );
}) satisfies APIRoute;

export const POST = GET;
