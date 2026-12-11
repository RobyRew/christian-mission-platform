/**
 * The session of `app` (docs/slices/P0-02c.md, part 2, decisions 18, 19, 28 and 32): the session helper's,
 * in the platform's table `app_session`.
 *
 * The helper seals each row and keys its id and its user key; the table holds nothing that opens without
 * the session secret. What a session holds for the platform is the account's id, the moment it signed in,
 * the handle to show and the email only when the provider says it is verified; the claims are not handed
 * on, and access is decided by the account's id alone.
 *
 * A deployment may admit listed accounts only (decision 32): `admits` is the check. When the deployment
 * lists its accounts, the callback refuses an account it does not list before anything of it is kept, and
 * answers a page of status 403 that names neither the account nor the list; the log line carries a count.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

import { IDENTITY_PATHS } from '@platform/core/identity';
import { createLogger, type Logger } from '@platform/core/log';
import { LANGUAGE_COOKIE, type Locale, resolveLocale, translator } from '@platform/i18n';
import tokens from '@platform/ui/tokens.css?raw';
import {
  createLogtoAuth,
  type LogtoAuth,
  type LogtoClaims,
  type RouteContext,
  type SessionStore,
} from '@robyrew/astro-logto';
import { displayHandle } from '@robyrew/astro-logto/handle';
import { type PostgresLike, postgresSessionStore } from '@robyrew/astro-logto/postgres';

import { failureFields } from './database.ts';
import type { Session } from './guard.ts';
import frameSheet from './layouts/frame.css?raw';
import { escapeHtml, frameDocument, frameOf } from './layouts/frame.ts';
import refusalSheet from './refusal.css?raw';
import type { AppSettings, IdentitySettings } from './settings.ts';
import { SIGN_IN_FAILED_PATH } from './step-up.ts';

/** What the helper's `resolveUser` makes of the claims: read from them alone, no database. */
export interface AccountFacts {
  /** The provider's user name when it passes the shared handle rule, else the fallback of the id. */
  handle: string;
  /** The `email` claim, only when `email_verified` is true. */
  verifiedEmail: string | undefined;
}

export type AppAuth = LogtoAuth<AccountFacts>;

/**
 * What the session reads of `app`'s settings. The organisation's name (`ORG_NAME`, required) is the mark of
 * the refusal's frame.
 */
export type SessionSettings = Pick<
  AppSettings,
  'origin' | 'sessionSecret' | 'allowedSubs' | 'webOrigin' | 'organisation'
> & {
  idp: Pick<IdentitySettings, 'endpoint' | 'appId' | 'appSecret'>;
};

/** The cookie's base name: `__Host-sid` on an https origin, `sid` on http (decision 18). */
export const COOKIE_NAME = 'sid';

/** The table the helper's PostgreSQL store keeps the sessions in (migration 0023_app_session.sql). */
export const SESSION_TABLE = 'app_session';

/** The most characters of the helper's text a log line carries. */
const LOG_TEXT_MAX = 120;

/**
 * The facts of an account from its verified claims. The email is taken only when the provider says it is
 * verified; an account without one has a session all the same (decision 20).
 */
export function accountFacts(
  claims: Pick<LogtoClaims, 'sub'> & Partial<LogtoClaims>,
): AccountFacts {
  const email = claims.email;
  const verified = claims.email_verified === true && typeof email === 'string' && email !== '';
  return {
    handle: displayHandle({ sub: claims.sub, username: claims.username }),
    verifiedEmail: verified ? email : undefined,
  };
}

/**
 * Whether a deployment admits an account (decision 32). Without a list every account of the provider is
 * admitted, which is production's setting.
 */
export function admits(allowed: ReadonlySet<string> | undefined, sub: string): boolean {
  return allowed === undefined || allowed.has(sub);
}

/**
 * The logger `app` hands the helper (decision 28, P-185). The helper calls it with a fixed text and the
 * failure's message, which can quote a driver's error with a host, a user or a statement: the line holds
 * the fixed text alone, reduced to plain characters, and the detail is dropped.
 */
export function helperLogger(logger: Logger): Pick<Console, 'error' | 'warn'> {
  const fixed = (text: unknown): string =>
    typeof text === 'string'
      ? text.replace(/[^\w .:[\]-]/g, '').slice(0, LOG_TEXT_MAX)
      : 'session helper';
  return {
    error: (text?: unknown) => {
      logger.error(fixed(text));
    },
    warn: (text?: unknown) => {
      logger.warn(fixed(text));
    },
  };
}

/** The mark of one callback: set when its account was refused for not being listed. */
interface CallbackMark {
  refused: boolean;
}

/** A refusal of `resolveUser` for an account the deployment does not list. Its message names no account. */
class NotAdmitted extends Error {
  constructor() {
    super('The account is not admitted by this deployment');
    this.name = 'NotAdmitted';
  }
}

/** The callbacks running in this process, each with its own mark. */
const callbacks = new AsyncLocalStorage<CallbackMark>();

/** The language of the refusal's page: `?lang=`, the language cookie, then the browser's languages. */
function localeOf(context: RouteContext): Locale {
  return resolveLocale({
    parameter: context.url.searchParams.get('lang'),
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
}

/**
 * The style of the refusal's page: the instance theme's tokens (packages/ui/src/tokens.css), the sheet of
 * `app`'s frame (src/layouts/frame.css) and the page's own sheet (src/refusal.css), with their comments
 * taken out. The page is written here and not by the framework, so the sheet is placed in it and allowed by
 * its hash.
 */
const REFUSAL_STYLE = `${tokens}\n${frameSheet}\n${refusalSheet}`
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .trim();

/**
 * The policy the refusal's page comes back with: its one style element by its hash. The middleware
 * completes it as the policy of a page (packages/core/src/http/headers.ts, `pagePolicy`).
 */
export const REFUSAL_POLICY = `style-src 'sha256-${createHash('sha256').update(REFUSAL_STYLE).digest('base64')}'`;

/**
 * The page of a refused sign-in (decision 32): status 403, the words that this deployment admits listed
 * accounts only and a link to the public site; no name of the account and no list. It is drawn in `app`'s
 * frame (src/layouts/frame.ts) with the instance theme's tokens on the light theme (docs/plan/05-design.md
 * §1.6 and §7), its mark `organisation`. The frame's language switch is left out: its links would lead
 * back to the callback's address, which answers once.
 */
export function notAdmittedPage(locale: Locale, webOrigin: string, organisation: string): Response {
  const t = translator(locale);
  const title = t('account.notAdmitted.title');
  const main = [
    `<h1>${escapeHtml(title)}</h1>`,
    `<p class="text">${escapeHtml(t('account.notAdmitted.text'))}</p>`,
    `<p class="way"><a class="home" href="${escapeHtml(new URL('/', webOrigin).href)}">`,
    `${escapeHtml(t('account.notAdmitted.back'))}</a></p>`,
  ].join('');
  const body = frameDocument({
    frame: frameOf({ locale, webOrigin, organisation, languages: false }),
    title,
    style: REFUSAL_STYLE,
    main,
  });
  return new Response(body, {
    status: 403,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': REFUSAL_POLICY,
    },
  });
}

/**
 * The session helper of `app` (decision 18), its rows in `app_session` through `source`, a pool of the
 * role `app_rw`. A store of another kind may be given in its place for tests. The helper's scopes,
 * lifetime and revalidation are kept; its log lines go through `helperLogger`.
 *
 * The helper's `callback` is wrapped for decision 32. When the deployment lists its accounts, `resolveUser`
 * refuses an account the list leaves out; the helper runs it before it writes the signed-in row, so it
 * writes none, drops the row of the sign-in in progress and clears the cookies, and the callback answers
 * the refusal's page in place of the helper's redirect. `resolveUser` refuses such an account at every
 * later request too, so a session made before the list was set is read as none.
 */
export function createAuth(
  settings: SessionSettings,
  source: PostgresLike | SessionStore,
  logger: Logger = createLogger({ service: 'app' }),
): AppAuth {
  const allowed = settings.allowedSubs;
  const store = 'query' in source ? postgresSessionStore(source, { table: SESSION_TABLE }) : source;
  let refusals = 0;
  let drops = 0;

  /**
   * Drops every session of an account the list leaves out (the lead's ruling 11): a session made before
   * the list was set is deleted when it is read, so that the helper's revalidation does not keep its row
   * alive. A store that fails here is logged by name and code; the session is refused all the same.
   */
  async function dropUnlisted(sub: string): Promise<void> {
    try {
      await auth.revokeUser(sub);
      drops += 1;
      // A count, never the account's id (decision 32).
      logger.warn('session dropped: account not listed', { drops });
    } catch (failure) {
      logger.error('session drop failed', failureFields(failure));
    }
  }

  const auth = createLogtoAuth<AccountFacts>({
    endpoint: settings.idp.endpoint,
    appId: settings.idp.appId,
    appSecret: settings.idp.appSecret,
    publicOrigin: settings.origin,
    cookieName: COOKIE_NAME,
    sessionSecret: settings.sessionSecret,
    store,
    resolveUser: async (claims) => {
      if (!admits(allowed, claims.sub)) {
        const mark = callbacks.getStore();
        // At the callback the helper drops the row of the sign-in in progress itself; at a later read
        // the account's rows are dropped here.
        if (mark === undefined) await dropUnlisted(claims.sub);
        else mark.refused = true;
        throw new NotAdmitted();
      }
      return accountFacts(claims);
    },
    paths: {
      callback: IDENTITY_PATHS.callback,
      afterSignOut: IDENTITY_PATHS.afterSignOut,
      // A sign-in or a step-up that did not complete lands on a page that says so (docs/slices/P1-02.md,
      // part 2, ruling 13).
      afterError: SIGN_IN_FAILED_PATH,
    },
    logger: helperLogger(logger),
  });

  async function callback(context: RouteContext): Promise<Response> {
    const mark: CallbackMark = { refused: false };
    const response = await callbacks.run(mark, () => auth.callback(context));
    if (!mark.refused) return response;
    refusals += 1;
    // A count, never the account's id (decision 32).
    logger.warn('sign-in refused: account not listed', { refusals });
    return notAdmittedPage(localeOf(context), settings.webOrigin, settings.organisation);
  }

  return { ...auth, callback };
}

/** The word of the answer an identity route gives when the helper's call fails. */
export const SESSION_UNAVAILABLE = 'session-unavailable';

/** The identity routes that hand the helper a request. */
export type IdentityRoute = 'sign-in' | 'step-up' | 'callback' | 'sign-out';

let routeLog: Logger | undefined;

/**
 * The answer of an identity route (the lead's ruling 8 after the review of part 2): what `run`, the
 * helper's call, answers; when it rejects, as it does when the session store fails, the failure is logged
 * by its name and code and the route answers 503 with the platform's error answer and no cause. The
 * driver's message, which can quote the database's host and user, reaches no log, the framework's
 * included (decision 28).
 */
export async function identityAnswer(
  route: IdentityRoute,
  run: () => Promise<Response>,
  logger: Logger = (routeLog ??= createLogger({ service: 'app' })),
): Promise<Response> {
  try {
    return await run();
  } catch (failure) {
    logger.error(`${route} failed`, failureFields(failure));
    return Response.json(
      { error: SESSION_UNAVAILABLE },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    );
  }
}

/**
 * The session of a request (decision 19), or nothing when it is signed out. The helper never throws: a
 * store that cannot be read is read as signed out (the lead's ruling 5).
 */
export async function readSession(
  auth: Pick<AppAuth, 'getSession'>,
  request: Request,
): Promise<Session | undefined> {
  const found = await auth.getSession(request);
  if (found === null) return undefined;
  return {
    sub: found.sub,
    signedInAt: found.signedInAt,
    handle: found.user.handle,
    verifiedEmail: found.user.verifiedEmail,
    authenticatedAt: found.authenticatedAt,
    acr: found.acr,
    amr: found.amr,
  };
}
