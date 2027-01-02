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
 *
 * An account can be signed out on every device (docs/slices/P2-02.md, decision 7; docs/hardening.md, "Hardening review
 * H7"). Removing its rows left two ways back: the sign-in service has a session of its own on each device and answers
 * the next sign-in without asking for the password, and the helper writes a session it is renewing back after the
 * removal. So the moment is kept (./signed-out.ts), and an authentication older than it is refused at the callback,
 * which sends the browser to authenticate again, and at every read, which removes the session's row.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';

import { IDENTITY_PATHS } from '@platform/core/identity';
import { createLogger, type Logger } from '@platform/core/log';
import { LANGUAGE_COOKIE, type Locale, resolveLocale, translator } from '@platform/i18n';
import { type Appearance, APPEARANCE_COOKIE, appearanceOf } from '@platform/ui/appearance';
import {
  createLogtoAuth,
  type LogtoAuth,
  type LogtoClaims,
  type RequestLike,
  type RouteContext,
  type SessionStore,
} from '@robyrew/astro-logto';
import { displayHandle } from '@robyrew/astro-logto/handle';
import { type PostgresLike, postgresSessionStore } from '@robyrew/astro-logto/postgres';

import { DOOR_STYLE, doorDocument } from './components/door/document.ts';
import { failureFields } from './database.ts';
import type { Session } from './guard.ts';
import { escapeHtml, webAddress } from './layouts/frame.ts';
import type { AppSettings, IdentitySettings } from './settings.ts';
import { databaseMoments, memoryMoments } from './signed-out.ts';
import { SESSION_LIFE_MS } from './site-word.ts';
import { SIGN_IN_FAILED_PATH } from './step-up.ts';

/** What the helper's `resolveUser` makes of the claims: read from them alone, no database. */
export interface AccountFacts {
  /** The provider's user name when it passes the shared handle rule, else the fallback of the id. */
  handle: string;
  /** The `email` claim, only when `email_verified` is true. */
  verifiedEmail: string | undefined;
}

export interface AppAuth extends LogtoAuth<AccountFacts> {
  /**
   * Signs the account `sub` out on every device: keeps the moment, ends the sign-in service's session of the browser
   * of `context` as the sign-out does, and removes every session of the account. Gives the sign-out's answer, which
   * leads to the sign-in service and back to the card of the door.
   */
  signOutEverywhere(context: RouteContext, sub: string): Promise<Response>;
  /**
   * Removes every session of an account whose person is suspended, and keeps the moment: the sessions of the sign-in
   * service on its devices would open the account again, without the password, once the suspension is lifted.
   */
  endSessions(sub: string): Promise<void>;
  /** Removes every session of an account whose person is erased, and the moment kept for it. */
  forgetAccount(sub: string): Promise<void>;
}

/** What the session reads of `app`'s settings. */
export type SessionSettings = Pick<
  AppSettings,
  'origin' | 'sessionSecret' | 'allowedSubs' | 'webOrigin'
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

/** The mark of one callback. */
interface CallbackMark {
  /** Its account was refused for not being listed. */
  refused: boolean;
  /** Its account was signed out on every device after the authentication the sign-in service answered with. */
  outdated: boolean;
}

/** The mark of one read of a session: the row it was read from. */
interface ReadMark {
  row: string | undefined;
}

/** A refusal of `resolveUser` for an account the deployment does not list. Its message names no account. */
class NotAdmitted extends Error {
  constructor() {
    super('The account is not admitted by this deployment');
    this.name = 'NotAdmitted';
  }
}

/** A refusal of `resolveUser` for an authentication older than the account's sign-out on every device. */
class SignedOutSince extends Error {
  constructor() {
    super('The account was signed out on every device since this authentication');
    this.name = 'SignedOutSince';
  }
}

/** The callbacks running in this process, each with its own mark. */
const callbacks = new AsyncLocalStorage<CallbackMark>();

/** The reads of a session running in this process, each with its own mark. */
const reads = new AsyncLocalStorage<ReadMark>();

/**
 * When the claims say the account authenticated (`auth_time`, which the client's type does not name), in milliseconds;
 * `null` when they do not say it.
 */
function authenticatedAtOf(claims: object): number | null {
  const at = (claims as { auth_time?: unknown }).auth_time;
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at * 1000 : null;
}

/** The store, which tells the read under way which row it loads: the helper names none to `resolveUser`. */
function telling(store: SessionStore): SessionStore {
  return {
    load: (id) => {
      const read = reads.getStore();
      if (read !== undefined) read.row = id;
      return store.load(id);
    },
    save: (id, blob, expiresAt, userKey) => store.save(id, blob, expiresAt, userKey),
    drop: (id) => store.drop(id),
    dropUser: (userKey) => store.dropUser(userKey),
    prune: (now) => store.prune?.(now),
  };
}

/** The language of the refusal's page: `?lang=`, the language cookie, then the browser's languages. */
function localeOf(context: RouteContext): Locale {
  return resolveLocale({
    parameter: context.url.searchParams.get('lang'),
    cookie: context.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: context.request.headers.get('accept-language'),
  });
}

/**
 * The policy the refusal's page comes back with: its one style element by its hash. The middleware
 * completes it as the policy of a page (packages/core/src/http/headers.ts, `pagePolicy`).
 */
export const REFUSAL_POLICY = `style-src 'sha256-${createHash('sha256').update(DOOR_STYLE).digest('base64')}'`;

/**
 * The page of a refused sign-in (decision 32): status 403, the words that this deployment admits listed
 * accounts only and the way to the public site; no name of the account and no list. It is the card of the door
 * (components/door/document.ts; docs/slices/P1-23.md, section 2), in the light or dark this device chose.
 */
export function notAdmittedPage(
  locale: Locale,
  webOrigin: string,
  appearance?: Appearance,
): Response {
  const t = translator(locale);
  const title = t('account.notAdmitted.title');
  const body = doorDocument({
    locale,
    title,
    card: [
      `<h1>${escapeHtml(title)}</h1>`,
      `<p class="door-text">${escapeHtml(t('account.notAdmitted.text'))}</p>`,
      `<a class="door-act" href="${escapeHtml(webAddress(webOrigin, '/', locale))}">`,
      `${escapeHtml(t('account.notAdmitted.back'))}</a>`,
    ].join(''),
    appearance,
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
 *
 * A callback whose authentication is older than the account's sign-out on every device answers with a sign-in that asks
 * for a new one (`fresh`), to the same address. The sign-in service asks the person each time, so nothing goes round by
 * itself; one that answers it with an old authentication all the same is refused by the helper, on the page of a
 * sign-in that did not complete.
 */
export function createAuth(
  settings: SessionSettings,
  source: PostgresLike | SessionStore,
  logger: Logger = createLogger({ service: 'app' }),
): AppAuth {
  const allowed = settings.allowedSubs;
  const { kept, moments } =
    'query' in source
      ? {
          kept: postgresSessionStore(source, { table: SESSION_TABLE }),
          moments: databaseMoments(source, settings.sessionSecret),
        }
      : { kept: source, moments: memoryMoments() };
  const store = telling(kept);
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

  /**
   * Removes the row of the session being read, whose account was signed out on every device since. The row alone: the
   * account's others may be of sign-ins made after. Left in place it would outlive the moment, since the helper renews
   * a row before it is refused. A store that fails here is logged by name and code; the session is refused all the same.
   */
  async function dropRead(): Promise<void> {
    const row = reads.getStore()?.row;
    if (row === undefined) return;
    try {
      await store.drop(row);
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
    // The helper's own 14 days, written out: the word the public site reads ends with the session (./site-word.ts).
    sessionTtlMs: SESSION_LIFE_MS,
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
      if (await moments.since(claims.sub, authenticatedAtOf(claims))) {
        const mark = callbacks.getStore();
        if (mark === undefined) await dropRead();
        else mark.outdated = true;
        throw new SignedOutSince();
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

  /**
   * Begins a sign-in that asks for a new authentication, back to `returnTo`. It is begun here and not by an address of
   * its own, so that no link asks for it; the callback took a token of the sign-in bucket for both.
   */
  function signInAfresh(context: RouteContext, returnTo: string | undefined): Promise<Response> {
    const url = new URL(IDENTITY_PATHS.signIn, settings.origin);
    if (returnTo !== undefined) url.searchParams.set('returnTo', returnTo);
    return auth.signIn(
      {
        url,
        request: context.request,
        cookies: context.cookies,
        redirect: (path, status) => context.redirect(path, status),
      },
      { fresh: true },
    );
  }

  async function callback(context: RouteContext): Promise<Response> {
    const mark: CallbackMark = { refused: false, outdated: false };
    // The helper's cookie of the address to come back to, which a failed callback clears.
    const returnTo = context.cookies.get(`${auth.cookieName}_rt`)?.value;
    const response = await callbacks.run(mark, () => auth.callback(context));
    if (mark.outdated) {
      logger.info('sign-in asked again: signed out on every device since');
      return signInAfresh(context, returnTo);
    }
    if (!mark.refused) return response;
    refusals += 1;
    // A count, never the account's id (decision 32).
    logger.warn('sign-in refused: account not listed', { refusals });
    return notAdmittedPage(
      localeOf(context),
      settings.webOrigin,
      appearanceOf(context.cookies.get(APPEARANCE_COOKIE)?.value),
    );
  }

  return {
    ...auth,
    callback,
    getSession: (request: RequestLike) =>
      reads.run({ row: undefined }, () => auth.getSession(request)),
    async signOutEverywhere(context, sub) {
      // The moment first: whatever is written after it, by a callback or a renewal under way, is refused when read.
      await moments.keep(sub);
      // Before the rows go: the sign-out reads this browser's to end the sign-in service's session.
      const answer = await auth.signOut(context);
      await auth.revokeUser(sub);
      return answer;
    },
    async endSessions(sub) {
      await moments.keep(sub);
      await auth.revokeUser(sub);
    },
    async forgetAccount(sub) {
      await auth.revokeUser(sub);
      await moments.forget(sub);
    },
  };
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
