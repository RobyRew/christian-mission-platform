/**
 * The language cookie, one of the two the public site sets (docs/plan/02-architecture.md §3; the other holds light or
 * dark, packages/ui/src/appearance.ts). It holds a locale and nothing else. The language switch is a link with `?lang=`; the server sets the cookie when it
 * answers that link, so no script reads or writes it.
 */
import type { Locale } from './locales.ts';

export const LANGUAGE_COOKIE = 'lang';

/** The name of the address parameter that names a language. */
export const LANGUAGE_PARAMETER = 'lang';

const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * The `Set-Cookie` header that remembers a language for a year, for the whole site, out of reach of
 * scripts and of other sites. `secure` is whether the site is served over HTTPS.
 */
export function languageCookie(locale: Locale, secure: boolean): string {
  const attributes = [
    `${LANGUAGE_COOKIE}=${locale}`,
    `Max-Age=${String(ONE_YEAR)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}
