/**
 * The headers every answer carries and the content policy of an answer (docs/slices/P0-10.md, decisions 3
 * and 4).
 *
 * Every host in a policy comes from the caller's settings (docs/plan/02-architecture.md §11), but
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
  /** `web`: the origin a page loads the statistics script from, and the script sends its counts to. */
  statisticsOrigin?: string;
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
 * Where a form may post and what may frame or be framed, with the two directives that close what no page
 * uses: the part of a policy that is the same for a page and for any other answer. An option that belongs
 * to the other service is checked as an origin and left out.
 */
function fixedDirectives(options: PolicyOptions): string[] {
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
  ];
}

/** The statistics origin as a source: of `web` alone, and checked as an origin for either service. */
function statisticsSource(options: PolicyOptions): string | undefined {
  const statistics = source('statisticsOrigin', options.statisticsOrigin);
  return options.service === 'web' ? statistics : undefined;
}

/**
 * The `Content-Security-Policy` of an answer that is not a page the framework rendered: a probe, a file
 * written by a route, a refusal, a redirect. It says where a form may post and what may frame or be
 * framed, and holds no directive of what a document loads.
 *
 * The same text is the policy of a page while the framework writes none of its own, which is the case
 * under its development server: a `default-src` here would then refuse what that server puts in a page.
 */
export function policyHeader(options: PolicyOptions): string {
  statisticsSource(options);
  return fixedDirectives(options).join('; ');
}

/**
 * The directives `pagePolicy` writes itself. One of these names in the framework's policy is left out, so
 * that no directive is written twice: a browser reads the first of a name and ignores the others.
 */
const OWN_DIRECTIVES: ReadonlySet<string> = new Set([
  'default-src',
  'img-src',
  'font-src',
  'connect-src',
  'base-uri',
  'object-src',
  'frame-ancestors',
  'form-action',
  'frame-src',
]);

/** The directives a `<script>` element is allowed by: the statistics script is one. */
const SCRIPT_ELEMENT_DIRECTIVES: ReadonlySet<string> = new Set(['script-src', 'script-src-elem']);

/**
 * The `Content-Security-Policy` of a page: one policy, made of the policy the framework wrote for it and
 * of what this repository adds.
 *
 * The framework's part is the scripts and styles the page may run, each by its hash, and the refusal of a
 * `style` attribute (`security.csp` in the service's configuration). On a page rendered on demand the
 * framework writes that policy as a header of its own answer, and `framework` is that header as read.
 * Added here: everything else loads from the service itself (`default-src`, images, fonts, connections);
 * the statistics origin, known only at run time, may serve a script and receive a connection; and the
 * directives of `policyHeader`.
 *
 * One policy and not two beside each other, because a browser enforces each policy of an answer apart: a
 * `default-src` in a second policy refuses the inline scripts the first allows by their hashes, and a
 * frame or a script from another origin has to be named in both.
 *
 * `framework` has to be one policy. A text holding a comma is a list of policies, which means something
 * else wrote one too; that is refused, since adding to a list would widen only one of its policies. The
 * result holds each directive once.
 */
export function pagePolicy(framework: string, options: PolicyOptions): string {
  if (framework.includes(',')) throw new TypeError('The policy of a page is a list of policies');
  const statistics = statisticsSource(options);

  const kept: string[] = [];
  const seen = new Set<string>();
  for (const part of framework.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name === undefined || name === '') continue;
    const lower = name.toLowerCase();
    // The first of a name is the one a browser reads; a second is left out, not joined to it.
    if (OWN_DIRECTIVES.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    kept.push(
      directive(lower, SCRIPT_ELEMENT_DIRECTIVES.has(lower) ? [...values, statistics] : values),
    );
  }

  return [
    directive('default-src', ["'self'"]),
    ...kept,
    directive('img-src', ["'self'"]),
    directive('font-src', ["'self'"]),
    directive('connect-src', ["'self'", statistics]),
    ...fixedDirectives(options),
  ].join('; ');
}
