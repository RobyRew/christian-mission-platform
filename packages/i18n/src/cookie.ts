/**
 * The language cookie: the one cookie the public site sets (docs/plan/02-architecture.md §3). It holds a
 * locale and nothing else. The language switch is a link with `?lang=`; the server sets the cookie when it
 * answers that link, so no script reads or writes it.
 */
export const LANGUAGE_COOKIE = 'lang';

/** The name of the address parameter that names a language. */
export const LANGUAGE_PARAMETER = 'lang';

const ONE_YEAR = 60 * 60 * 24 * 365;

export interface LanguageCookieOptions {
  path: '/';
  maxAge: number;
  sameSite: 'lax';
  httpOnly: true;
  secure: boolean;
}

/** The cookie's attributes. `secure` is whether the site is served over HTTPS. */
export function languageCookieOptions(secure: boolean): LanguageCookieOptions {
  return { path: '/', maxAge: ONE_YEAR, sameSite: 'lax', httpOnly: true, secure };
}
