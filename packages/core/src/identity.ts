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

/** Joins an origin such as `https://app.example.org` and a path that starts with `/`. */
export function urlAt(origin: string, path: string): string {
  return new URL(path, origin).href;
}
