/**
 * Addresses the identity provider and the services must agree on (docs/slices/P0-05.md).
 *
 * The provisioning script registers them with the provider, and the services serve them. Both read them
 * from here, so a path changed in this file changes on both sides at once.
 */

/** Paths served by the `app` service. */
export const IDENTITY_PATHS = {
  /** Where a sign-in starts. The guard sends a page's reader here when there is no session. */
  signIn: '/auth/sign-in',
  /** Where the provider sends the browser back after a sign-in. */
  callback: '/auth/callback',
  /** Where a sign-out is posted. */
  signOut: '/auth/sign-out',
  /** Where the provider sends the browser after a sign-out. */
  afterSignOut: '/',
  /** Where the provider posts user events: deleted, suspended, data updated. */
  webhook: '/hooks/idp',
} as const;

/** Paths served by the `web` service that the provider's sign-in pages link to. */
export const LEGAL_PATHS = {
  terms: '/terms',
  privacy: '/privacy',
} as const;

/**
 * The form of a season's slug, as migration 0004_base_tables.sql checks it and `@platform/season` reads
 * it: lower-case words of letters and digits joined by `-`, at most 60 characters.
 */
const SEASON_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEASON_SLUG_MAX = 60;

/**
 * The path of `app` where a visitor applies to the season `slug` (docs/slices/P1-06.md, decision 6):
 * `/apply/<slug>`. Seasons overlap, so the path names the season; a slug does not change once a season has
 * left draft. A slug out of that form is refused with a `RangeError` that does not quote it, so no text of
 * a request or a row becomes part of an address.
 */
export function applyPath(slug: string): string {
  if (slug.length > SEASON_SLUG_MAX || !SEASON_SLUG.test(slug)) {
    throw new RangeError('A season slug is out of form');
  }
  return `/apply/${slug}`;
}

/** Joins an origin such as `https://app.example.org` and a path that starts with `/`. */
export function urlAt(origin: string, path: string): string {
  return new URL(path, origin).href;
}
