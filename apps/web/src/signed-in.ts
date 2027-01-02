/**
 * What the site knows of somebody who is signed in (docs/slices/P1-23.md, section 2, "How the site knows"): one word in
 * a cookie the app sets for the domain both share (`SITE_COOKIE_DOMAIN` there, apps/app/src/site-word.ts). `yes` for
 * whoever has a session, `edit` for whoever may also open the pages' editor. No name, no id and nothing that opens
 * anything: the word changes two links of the frame, and the app asks its own guard when one of them is followed.
 */
import { PAGE_KEYS } from '@platform/content/blocks';

export const SIGNED_IN_COOKIE = 'signed-in';

export type SignedIn = 'yes' | 'edit';

/** The word a cookie holds; nothing for any other text, which counts as nobody signed in. */
export function signedInOf(value: string | undefined): SignedIn | undefined {
  return value === 'yes' || value === 'edit' ? value : undefined;
}

/**
 * The address, in the app, of the editor of the site's page at `path`, in the place Website (docs/slices/P1-23.md,
 * section 4); nothing for a page that has none: the gallery, the testimonials, the newsletter, an error page. A page's
 * key is its path without the slash, and the home page's is `home`.
 */
export function editorPath(path: string): string | undefined {
  const key = path === '/' ? 'home' : path.slice(1);
  // `/home` is no page of the site.
  if (path === '/home' || !PAGE_KEYS.some((one) => one === key)) return undefined;
  return `/website/${key}`;
}
