/**
 * The one word the public site is told (docs/slices/P1-23.md, section 2, "How the site knows"). The site keeps no
 * session and asks the app nothing: for the domain both share, when the deployment names it (`SITE_COOKIE_DOMAIN`,
 * ./site-domain.ts), the app sets a second cookie with `yes` for whoever is signed in and `edit` for whoever may also
 * open the pages' editor. No name, no id and nothing that opens anything: no guard reads it, and a forged one changes a
 * word in the site's header.
 *
 * It is set by the first page a session opens, which is the one the sign-in leads to, and asked again at `/`, where a
 * role that came or went since is seen. It ends with the session: at the sign-out, when a page finds none, and by
 * itself at the moment the session's own cookie does.
 */
import type { AstroCookies } from 'astro';

import type { Session } from './guard.ts';
import type { AppSettings } from './settings.ts';

export const SITE_WORD_COOKIE = 'signed-in';

export type SiteWord = 'yes' | 'edit';

/** How long a session lasts from the sign-in, given to the session helper (./session.ts) and counted here. */
export const SESSION_LIFE_MS = 14 * 86_400_000;

/** The page of the pages' editor, whose guard says who may edit. */
export const EDITOR_PAGE = '/admin/pages';

type Cookies = Pick<AstroCookies, 'get' | 'set' | 'delete'>;
type Settings = Pick<AppSettings, 'secure' | 'siteCookieDomain'>;

/** The word a cookie holds; nothing for any other text. */
export function siteWordOf(value: string | undefined): SiteWord | undefined {
  return value === 'yes' || value === 'edit' ? value : undefined;
}

/** Takes the word away. Without the setting there is none, and nothing is written. */
export function dropSiteWord(cookies: Cookies, settings: Settings): void {
  if (settings.siteCookieDomain === undefined || !cookies.get(SITE_WORD_COOKIE)) return;
  cookies.delete(SITE_WORD_COOKIE, {
    path: '/',
    domain: settings.siteCookieDomain,
    httpOnly: true,
    sameSite: 'lax',
    secure: settings.secure,
  });
}

/**
 * Brings the word in line with the session a page was opened with. `edits` is asked when the browser holds no word,
 * and with `again`.
 */
export async function keepSiteWord(a: {
  cookies: Cookies;
  settings: Settings;
  session: Pick<Session, 'signedInAt'> | undefined;
  edits: () => Promise<boolean>;
  again: boolean;
  now?: number;
}): Promise<void> {
  const { cookies, settings, session, edits, again, now = Date.now() } = a;
  const domain = settings.siteCookieDomain;
  if (domain === undefined) return;
  if (session === undefined) {
    dropSiteWord(cookies, settings);
    return;
  }
  const held = siteWordOf(cookies.get(SITE_WORD_COOKIE)?.value);
  if (held !== undefined && !again) return;
  const word: SiteWord = (await edits()) ? 'edit' : 'yes';
  const left = Math.floor((session.signedInAt + SESSION_LIFE_MS - now) / 1000);
  if (word === held || left <= 0) return;
  cookies.set(SITE_WORD_COOKIE, word, {
    path: '/',
    domain,
    httpOnly: true,
    sameSite: 'lax',
    secure: settings.secure,
    maxAge: left,
  });
}
