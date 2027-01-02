/**
 * The headers every answer carries and the content policy of an answer (docs/slices/P0-10.md, decisions 3
 * and 4).
 *
 * Every host in a policy comes from the caller's settings (docs/plan/02-architecture.md §11), but
 * PayPal's, which the donate action posts to (P-49). The bot check's origin is a setting whose default is
 * written in `web` (docs/slices/P1-09.md, decision 10).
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
  /**
   * `app`: the public site's origin. The sign-out's post is followed by redirects to the provider, back to
   * `app`, then to the public site, and a browser may check `form-action` at each redirect a form's post
   * follows (docs/slices/P0-02c.md, part 2, decision 27).
   */
  webOrigin?: string;
  /** `web`: the origin a page loads the statistics script from, and the script sends its counts to. */
  statisticsOrigin?: string;
  /**
   * The bot check's origin, which a form page loads the widget's script from and shows the widget from in a
   * frame (docs/slices/P1-09.md, decision 10; `app`'s form of an application, docs/slices/P1-19.md, rule 4).
   * Given only for the policy of the form pages.
   */
  botCheckOrigin?: string;
  /** `app`: the page shows a page of this service in a frame (docs/slices/P1-23.md, section 4, Website). */
  framesOwn?: boolean;
  /**
   * `app`: the answer is the page that is shown there. This service alone may frame it; it runs no script, opens no
   * connection and posts no form (docs/hardening.md, "The page in our own frame").
   */
  framedByOwn?: boolean;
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
  const webSite = source('webOrigin', options.webOrigin);
  const botCheck = botCheckSource(options);
  const web = options.service === 'web';

  const formAction = web
    ? ["'self'", options.donate === true ? PAYPAL_ORIGIN : undefined]
    : ["'self'", identity, webSite];
  // The bot check's widget is drawn in a frame of the vendor's origin. It is named here and not only in
  // `pagePolicy`, since this text is a page's whole policy under the development server.
  const shown = framedByOwn(options);
  const framed = [
    !web && options.framesOwn === true ? "'self'" : undefined,
    web ? undefined : chat,
    botCheck,
  ].filter((origin) => origin !== undefined);
  const frameSrc = framed.length > 0 && !shown ? framed : ["'none'"];

  return [
    directive('base-uri', ["'none'"]),
    directive('object-src', ["'none'"]),
    directive('frame-ancestors', [shown ? "'self'" : "'none'"]),
    directive('form-action', shown ? ["'none'"] : formAction),
    directive('frame-src', frameSrc),
  ];
}

/** Whether the answer is the one page `app` shows in a frame of its own; `web` has none. */
function framedByOwn(options: PolicyOptions): boolean {
  return options.service === 'app' && options.framedByOwn === true;
}

/** The statistics origin as a source: of `web` alone, and checked as an origin for either service. */
function statisticsSource(options: PolicyOptions): string | undefined {
  const statistics = source('statisticsOrigin', options.statisticsOrigin);
  return options.service === 'web' ? statistics : undefined;
}

/** The bot check's origin as a source, checked as an origin, for the pages it is given for. */
function botCheckSource(options: PolicyOptions): string | undefined {
  return source('botCheckOrigin', options.botCheckOrigin);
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
  botCheckSource(options);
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
 * the statistics origin, known only at run time, may serve a script and receive a connection; the bot
 * check's origin, given for the form pages alone, may serve a script (and a frame, by `policyHeader`'s
 * `frame-src`); and the directives of `policyHeader`.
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
  const botCheck = botCheckSource(options);

  const shown = framedByOwn(options);

  const kept: string[] = shown ? [directive('script-src', ["'none'"])] : [];
  // What the framework allows its scripts by is left out of a page that runs none.
  const seen = new Set<string>(shown ? ['script-src', 'script-src-elem', 'script-src-attr'] : []);
  for (const part of framework.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name === undefined || name === '') continue;
    const lower = name.toLowerCase();
    // The first of a name is the one a browser reads; a second is left out, not joined to it.
    if (OWN_DIRECTIVES.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    kept.push(
      directive(
        lower,
        SCRIPT_ELEMENT_DIRECTIVES.has(lower) ? [...values, statistics, botCheck] : values,
      ),
    );
  }

  return [
    directive('default-src', ["'self'"]),
    ...kept,
    directive('img-src', ["'self'"]),
    directive('font-src', ["'self'"]),
    directive('connect-src', shown ? ["'none'"] : ["'self'", statistics]),
    ...fixedDirectives(options),
  ].join('; ');
}

/** Whether a content type is markup, what a browser lays out as a page: `text/html`, with or without parameters. */
function isMarkup(contentType: string | null): boolean {
  const [essence = ''] = (contentType ?? '').split(';');
  return essence.trim().toLowerCase() === 'text/html';
}

/** What `answerPolicy` reads of an answer as it leaves the handler of a route. */
export interface AnswerHead {
  /** The policy the answer came back with, `null` when it has none. */
  policy: string | null;
  /** Its `Content-Type`, `null` when it has none. */
  contentType: string | null;
  status: number;
  /** The answer has no body (`Response.body` is `null`). */
  bodyless: boolean;
}

/**
 * The statuses whose answer, when it has no body, the framework replaces with the site's error page: it
 * renders that page and keeps the first answer's headers over the page's own (docs/slices/P1-04.md,
 * ruling 21).
 */
const REPLACED_WHEN_BODYLESS: ReadonlySet<number> = new Set([404, 500]);

/**
 * How a service decides the `Content-Security-Policy` an answer leaves with (docs/slices/P0-10.md,
 * decision 4). The options are read once, here: an origin out of form is refused when the function is
 * made, not at the first answer. The function made takes what it reads of an answer (`AnswerHead`) and
 * gives the policy to set, or `null` when the answer's header is to be left as it is.
 *
 * A 404 or a 500 without a body gives `null` (docs/slices/P1-04.md, ruling 21). The framework replaces
 * such an answer of a page with the site's error page, whose completed policy a policy set here would
 * replace, since the first answer's headers win. An endpoint's bodyless 404, which the framework does not
 * replace, then leaves with the policy the server set on every answer (`serve`, ruling 20).
 *
 * Any other answer is decided by its policy and content type. An answer of markup is a page: the policy
 * written for it is the framework's and is completed (`pagePolicy`). Any answer without a policy gets
 * `policyHeader`. An answer that is not markup and has a policy of its own keeps it, with `policyHeader`
 * as one more policy of the list: a file a route serves under `default-src 'none'; sandbox` is not a page,
 * and completing its policy as a page's would swap its `default-src` for the site's. A browser enforces
 * each policy of a list, so both bind the answer.
 *
 * A list that already holds `policyHeader` is left as it is, so an answer that passes here twice carries
 * it once.
 */
export function answerPolicy(options: PolicyOptions): (answer: AnswerHead) => string | null {
  const fixed = policyHeader(options);
  return ({ policy, contentType, status, bodyless }) => {
    if (bodyless && REPLACED_WHEN_BODYLESS.has(status)) return null;
    if (policy === null) return fixed;
    if (isMarkup(contentType)) return pagePolicy(policy, options);
    const policies = policy
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== '');
    return (policies.includes(fixed) ? policies : [...policies, fixed]).join(', ');
  };
}
