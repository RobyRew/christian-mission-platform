/**
 * The headers every answer carries and the content policy header (docs/slices/P0-10.md, decisions 3 and
 * 4).
 *
 * Every host in the policy comes from the caller's settings (docs/plan/02-architecture.md §11), but
 * PayPal's, which the donate action posts to (P-49).
 */

import { isOrigin } from '../origin.ts';

export type Service = 'web' | 'app';

/** The host the donate form posts to (P-49). */
export const PAYPAL_ORIGIN = 'https://www.paypal.com';

/**
 * The headers of decision 3. `app` sends no referrer to another origin, because its addresses carry the
 * state of a list. HSTS is sent only over HTTPS, without `includeSubDomains` or `preload`, so that it
 * binds this host alone and can be withdrawn.
 */
export function baseHeaders(service: Service, secure: boolean): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': service === 'app' ? 'same-origin' : 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  };
  if (secure) headers['Strict-Transport-Security'] = 'max-age=31536000';
  return Object.freeze(headers);
}

export interface PolicyOptions {
  service: Service;
  /** `web`: the donate setting is present, so the donate form may post to PayPal. */
  donate?: boolean;
  /** `app`: the chat origin, which `app` shows in a frame. */
  chatOrigin?: string;
  /** `app`: the identity provider's origin, which the sign-in form posts to. */
  identityOrigin?: string;
}

/**
 * An origin of a setting as a policy source: scheme, host and port only. `isOrigin` accepts a trailing
 * slash, which in a policy would limit the source to the path `/`, so the serialised origin is written.
 */
function source(name: string, value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (!isOrigin(value)) throw new TypeError(`${name} is not an origin`);
  return new URL(value).origin;
}

/** One directive, each value once, in the order given. */
function directive(name: string, values: readonly (string | undefined)[]): string {
  const kept = new Set<string>();
  for (const value of values) if (value !== undefined) kept.add(value);
  return [name, ...kept].join(' ');
}

/**
 * The `Content-Security-Policy` header of decision 4: the directives a meta policy cannot carry, and where
 * a form may post and what may be framed. An option that belongs to the other service is checked as an
 * origin and left out.
 *
 * It holds no `default-src` and no directive of what a page loads (scripts, styles, images, fonts,
 * connections): those are the framework's policy's, which allows scripts and styles by their hashes. A
 * browser enforces every policy an answer carries, so a `default-src` here would refuse what that policy
 * allows.
 */
export function policyHeader(options: PolicyOptions): string {
  const chat = source('chatOrigin', options.chatOrigin);
  const identity = source('identityOrigin', options.identityOrigin);
  const web = options.service === 'web';

  const formAction = web
    ? ["'self'", options.donate === true ? PAYPAL_ORIGIN : undefined]
    : ["'self'", identity];
  const frameSrc = !web && chat !== undefined ? [chat] : ["'none'"];

  return [
    directive('base-uri', ["'none'"]),
    directive('object-src', ["'none'"]),
    directive('frame-ancestors', ["'none'"]),
    directive('form-action', formAction),
    directive('frame-src', frameSrc),
  ].join('; ');
}
