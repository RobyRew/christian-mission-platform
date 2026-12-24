/**
 * What `/applications` answers (docs/slices/P1-19.md, "The flow", points 4 and 6, and rules 4 to 8): someone
 * without a session or a pass gives their address and then its code; the holder of either is taken to their
 * application, and to the list only when they have several, or none.
 *
 * `?season=` names the application asked for, as the emails about one do: it is opened when the person has it, and
 * kept in the address while the code is asked. Someone signed in who has none for that season is told what to do if
 * they applied with another address: the link of the email ended at "You have not applied" for them. An application
 * that was never sent stays in the list, since its season's page may be the refusal of a closed season, which leads
 * back here.
 *
 * An address is answered the same whether it has applied or not: the list, or an empty one, comes after the
 * code. The token of the forms is bound to the browser and the account, as the form's is (`handle.ts`), under
 * the name of this page in the season's place.
 */
import { listOwnApplications, type OwnSummary, seasonText } from '@platform/apply/application';
import { CODE_AGAIN_SECONDS, CODE_MINUTES } from '@platform/apply/code';
import { leavePass } from '@platform/apply/pass';
import { MIN_FILL_MS, readFormToken } from '@platform/apply/token';
import type { TokenBucket } from '@platform/core/http/rate-limit';
import { createLogger, type Logger } from '@platform/core/log';
import type { Locale } from '@platform/i18n';
import type { AstroGlobal } from 'astro';

import {
  type ApplicantVisit,
  applicantVisit,
  type ApplyServices,
  applyServices,
  asOwn,
} from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { type CodeBuckets, takeApply } from '../../limit.ts';
import { dropPass, givePass, keepBrowser, passToken } from '../../pass.ts';
import { failureStatus } from '../application/failure.ts';
import {
  APPLICATIONS_PATH,
  applicationsAddress,
  seasonAsked,
  statusAddress,
} from '../application/paths.ts';
import { withQuery } from '../staff/paths.ts';

import { accountPart, PLACE, placeToken, tie } from './account.ts';
import { bucketsOf, jsonAnswer, readPost, Unread, wantsJson } from './answer.ts';
import { guardPost } from './guards.ts';
import { browserLocale } from './handle.ts';
import { widgetOf } from './load.ts';
import {
  type EnterDrawn,
  ENTER,
  LEAVE_DEVICE,
  type OneAnswer,
  type OneNotice,
  TIE_ACCOUNT,
} from './one.ts';
import { type Posted, readPosted } from './posted.ts';
import { addressOf, askForCode, type ProofContext, tryPosted } from './proof.ts';

/** The most bytes of a post here: an address, a code, a token and the bot check's. */
const BODY_MAX = 16_384;

const defaultLog = createLogger({ service: 'app' });

export type EnterAstro = Pick<
  AstroGlobal,
  'locals' | 'url' | 'cookies' | 'request' | 'response' | 'clientAddress'
>;

/** What a caller may put in place of the process's own: the tests do. */
export interface EnterOptions {
  bucket?: TokenBucket;
  codes?: CodeBuckets;
  log?: Logger;
}

interface Here {
  astro: EnterAstro;
  request: ApplicantVisit;
  services: ApplyServices;
  browser: string;
  log: Logger;
  options: EnterOptions;
}

type Enter = Extract<EnterDrawn, { view: 'enter' }>;

/** The address, or its code when one was asked for. */
function drawEnter(
  here: Here,
  again: Partial<Pick<Enter, 'status' | 'email' | 'code' | 'errors' | 'notice'>> & {
    retryAfter?: number;
  } = {},
): EnterDrawn {
  return {
    view: 'enter',
    locale: here.request.locale,
    status: 200,
    email: '',
    code: undefined,
    errors: [],
    notice: undefined,
    token: placeToken(here.services),
    botCheck: widgetOf(here.astro.locals.settings),
    ...again,
  };
}

/**
 * The application a read leads to in place of the list: the one of the season asked for, or the only one of an
 * address that names none.
 */
function applicationAsked(
  applications: readonly OwnSummary[],
  slug: string | undefined,
): OwnSummary | undefined {
  const asked =
    slug === undefined
      ? applications.length === 1
        ? applications[0]
        : undefined
      : applications.find((application) => application.seasonSlug === slug);
  return asked?.status === 'draft' ? undefined : asked;
}

/** The person's application, or the list of them with what is offered beside it. */
async function drawOwn(here: Here): Promise<EnterDrawn> {
  const { astro, request } = here;
  const applications = await ownApplications(here);
  const asked = applicationAsked(applications, seasonAsked(astro.url));
  return asked === undefined
    ? drawList(here, applications)
    : {
        view: 'away',
        locale: request.locale,
        path: statusAddress(asked.seasonSlug, astro.url),
      };
}

async function ownApplications({ astro, request }: Here): Promise<OwnSummary[]> {
  const { person } = request;
  if (person === undefined) return [];
  return asOwn(astro.locals.services().pool, person, (client) =>
    listOwnApplications(client, person),
  );
}

/** The list, with what is offered beside it. */
async function drawList(
  here: Here,
  applications: readonly OwnSummary[],
  refusedTie = false,
): Promise<EnterDrawn> {
  const { astro, request, services } = here;
  const { session, pass, locale } = request;
  const { pool } = astro.locals.services();
  const slug = seasonAsked(astro.url);
  return {
    view: 'list',
    locale,
    status: refusedTie ? 409 : 200,
    applications: applications.map((application) => ({
      season: seasonText(application.seasonName, locale),
      status: application.status,
      path: statusAddress(application.seasonSlug, astro.url),
    })),
    pass: pass !== undefined,
    // A session acts as itself alone, so an application sent with another address is not theirs to see. Beside a
    // pass the button that ties the two is the way.
    elsewhere:
      session !== undefined &&
      pass === undefined &&
      slug !== undefined &&
      !applications.some((application) => application.seasonSlug === slug),
    account: await accountPart(pool, request, astro.url),
    refusedTie,
    token: placeToken(services),
  };
}

/** What a post of the address or its code ends as, before it is drawn or written in JSON. */
type EnterOutcome =
  | Extract<OneAnswer, { state: 'faults' | 'code' | 'code-fault' | 'limited' | 'unavailable' }>
  | { state: 'sent'; path: string }
  | { state: 'refused'; reason: OneNotice; status: 400 | 403 | 409 | 413 | 415 | 500 };

function answered(here: Here, outcome: EnterOutcome, email: string): EnterDrawn {
  if (wantsJson(here.astro.request)) {
    const { locale } = here.request;
    if (outcome.state === 'refused') {
      const { reason, status } = outcome;
      return {
        view: 'answer',
        locale,
        response: jsonAnswer({ state: 'refused', reason }, status),
      };
    }
    return { view: 'answer', locale, response: jsonAnswer(outcome) };
  }
  const code = { minutes: CODE_MINUTES, again: CODE_AGAIN_SECONDS };
  switch (outcome.state) {
    case 'sent':
      return { view: 'away', locale: here.request.locale, path: outcome.path };
    case 'faults':
      return drawEnter(here, { status: 422, email, errors: outcome.errors });
    case 'code':
      return drawEnter(here, {
        email: outcome.email,
        code: { minutes: outcome.minutes, again: outcome.again, fault: undefined },
      });
    case 'code-fault':
      return drawEnter(here, { status: 422, email, code: { ...code, fault: outcome.code } });
    case 'limited':
      return drawEnter(here, {
        status: 429,
        email,
        notice: 'limit',
        retryAfter: outcome.seconds,
      });
    case 'unavailable':
      return drawEnter(here, { status: 503, email, notice: 'failed' });
    case 'refused':
      return drawEnter(here, {
        status: outcome.status,
        notice: outcome.reason,
        email: outcome.reason === 'foreign' ? '' : email,
      });
  }
}

/** The address posted, and then its code: the pass of its person, or an empty list. */
async function enter(here: Here, posted: Posted, submission: string): Promise<EnterDrawn> {
  const { astro, request, services, log, options, browser } = here;
  const { settings } = astro.locals;
  const read = addressOf(posted.email);
  if ('fault' in read) {
    return answered(here, { state: 'faults', errors: [read.fault] }, posted.email);
  }
  const { address } = read;
  const proof: ProofContext = {
    pool: astro.locals.services().pool,
    settings,
    services,
    log,
    locale: request.locale,
    browser,
    from: astro,
    buckets: bucketsOf(options),
  };
  const use = { purpose: 'enter' } as const;
  if (posted.action !== ENTER || posted.code === undefined) {
    const asked = await askForCode(proof, {
      use,
      address,
      challenge: posted.challenge,
      submission,
    });
    if (asked.state === 'challenge') {
      return answered(here, { state: 'refused', reason: 'challenge', status: 400 }, address);
    }
    return answered(here, asked.state === 'code' ? { ...asked, email: address } : asked, address);
  }
  const tried = await tryPosted(proof, { use, address, code: posted.code });
  switch (tried.outcome) {
    case 'right':
      if (tried.pass !== undefined) givePass(astro.cookies, settings, tried.pass);
      return answered(
        here,
        { state: 'sent', path: applicationsAddress(astro.url, seasonAsked(astro.url)) },
        address,
      );
    case 'none': {
      // The address is proven and is no person's: told after the code, and nobody is made.
      const none = { empty: '1' };
      return answered(
        here,
        { state: 'sent', path: withQuery(APPLICATIONS_PATH, astro.url, none) },
        address,
      );
    }
    case 'wrong':
    case 'ended':
      return answered(here, { state: 'code-fault', code: tried.outcome }, address);
    case 'suspended':
      return answered(here, { state: 'refused', reason: 'suspended', status: 403 }, address);
    case 'held':
      return answered(here, { state: 'refused', reason: 'held', status: 409 }, address);
    case 'limited':
      return answered(here, { state: 'limited', seconds: tried.seconds }, address);
  }
}

async function answerPost(here: Here): Promise<EnterDrawn> {
  const { astro, request, services, log, options } = here;
  const { settings } = astro.locals;
  const known = request.session !== undefined || request.pass !== undefined;
  let form: FormData;
  try {
    form = await readPost(astro.request, BODY_MAX);
  } catch (error) {
    if (!(error instanceof Unread)) throw error;
    log.info('applications refused', { reason: 'unreadable', status: error.status });
    return answered(here, { state: 'refused', reason: 'unreadable', status: error.status }, '');
  }
  const posted = readPosted(form);
  // One button and nothing to fill in: a person presses it as soon as they see it, so haste says nothing here.
  const pressed = posted.action === LEAVE_DEVICE || posted.action === TIE_ACCOUNT;
  const guarded = guardPost({
    token: readFormToken(
      services.secrets.form,
      posted.token,
      Date.now() + (pressed ? MIN_FILL_MS : 0),
    ),
    season: PLACE,
    application: undefined,
    honeypot: posted.honeypot,
    take: () => takeApply(astro, settings.trustedProxies, options.bucket),
  });
  if (!guarded.pass) {
    log.info('applications refused', { reason: guarded.reason });
    switch (guarded.reason) {
      case 'honeypot': {
        const code = {
          state: 'code',
          email: posted.email.trim(),
          minutes: CODE_MINUTES,
          again: CODE_AGAIN_SECONDS,
        } as const;
        return answered(here, code, code.email);
      }
      case 'limit':
        return answered(here, { state: 'limited', seconds: guarded.retryAfter }, posted.email);
      default: {
        const reason =
          guarded.reason === 'token' ? 'foreign' : guarded.reason === 'old' ? 'again' : 'fast';
        return answered(here, { state: 'refused', reason, status: 400 }, posted.email);
      }
    }
  }

  const token = passToken(astro.cookies, settings);
  if (posted.action === LEAVE_DEVICE) {
    if (token !== undefined) await leavePass(astro.locals.services().pool, token);
    dropPass(astro.cookies, settings);
    return { view: 'away', locale: request.locale, path: withQuery(APPLICATIONS_PATH, astro.url) };
  }
  if (posted.action === TIE_ACCOUNT) {
    const tied = await tie(astro.locals.services().pool, { token, session: request.session });
    log.info('account tie', { outcome: tied });
    if (tied !== 'tied') return drawList(here, await ownApplications(here), tied !== 'closed');
    dropPass(astro.cookies, settings);
    return { view: 'away', locale: request.locale, path: withQuery(APPLICATIONS_PATH, astro.url) };
  }
  // Someone the page knows already is shown what is theirs: a code proves an address to nobody else.
  if (known) {
    const path = applicationsAddress(astro.url, seasonAsked(astro.url));
    return { view: 'away', locale: request.locale, path };
  }
  return enter(here, posted, guarded.claim.submission);
}

/** Answers a request of `/applications`. */
export async function handleApplications(
  astro: EnterAstro,
  options: EnterOptions = {},
): Promise<EnterDrawn> {
  const { locals } = astro;
  const { settings, requestId } = locals;
  const log = (options.log ?? defaultLog).child({ route: '/applications', requestId });
  const unavailable = (status: number, locale: Locale): EnterDrawn =>
    wantsJson(astro.request)
      ? { view: 'answer', locale, response: jsonAnswer({ state: 'unavailable' }) }
      : { view: 'unavailable', locale, status };
  let request: ApplicantVisit | undefined;
  try {
    request = await applicantVisit(astro);
    const browser = keepBrowser(astro.cookies, settings);
    const services = applyServices(settings, request.session?.sub ?? '', browser);
    if (services === undefined) return unavailable(503, request.locale);
    const here: Here = { astro, request, services, browser, log, options };
    if (astro.request.method === 'POST') return await answerPost(here);
    // After a right code of an address nobody has applied with: the empty list, which leads to the form.
    const empty = astro.url.searchParams.get('empty') === '1';
    if (request.session === undefined && request.pass === undefined && !empty) {
      return drawEnter(here);
    }
    return await drawOwn(here);
  } catch (error) {
    const status = failureStatus(error);
    log.error('applications page failed', { status, ...failureFields(error) });
    return unavailable(status, request?.locale ?? browserLocale(astro));
  }
}
