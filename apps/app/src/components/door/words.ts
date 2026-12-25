/** The addresses the cards of the door lead to, and the address an email went to as the card shows it. */
import { IDENTITY_PATHS } from '@platform/core/identity';
import { LANGUAGE_COOKIE, type Locale, resolveLocale } from '@platform/i18n';
import type { AstroGlobal } from 'astro';

import {
  RETURN_PARAMETER,
  returnOf,
  SECOND_FACTOR_PATH,
  stepUpAddress,
} from '../second-factor/words.ts';
import { languageOf, withQuery } from '../staff/paths.ts';

import { DOOR_PATH } from './paths.ts';

/** The language of the door: the address's, that of the page to come back to, the browser's cookie, the browser. */
export function doorLocale(astro: Pick<AstroGlobal, 'url' | 'cookies' | 'request'>): Locale {
  const back = returnOf(astro.url);
  const asked =
    languageOf(astro.url) ??
    (back === undefined ? undefined : languageOf(new URL(back, astro.url.origin)));
  return resolveLocale({
    parameter: asked ?? null,
    cookie: astro.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: astro.request.headers.get('accept-language'),
  });
}

/**
 * The sign-in with the page to come back to: the one the address names, else the door in the language of the address.
 * Without either it is the sign-in alone, which comes back to the door by itself.
 */
export function signInAddress(url: URL): string {
  const back = returnOf(url) ?? withQuery(DOOR_PATH, url);
  return back === DOOR_PATH
    ? IDENTITY_PATHS.signIn
    : `${IDENTITY_PATHS.signIn}?${RETURN_PARAMETER}=${encodeURIComponent(back)}`;
}

/**
 * The second step, begun at once: it comes back to the page of the step, which makes a waiting role active and leads
 * on to the door.
 */
export function protectAddress(url: URL): string {
  const page = new URL(withQuery(SECOND_FACTOR_PATH, url, { [RETURN_PARAMETER]: DOOR_PATH }), url);
  return stepUpAddress(page);
}
