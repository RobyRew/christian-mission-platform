/**
 * What `/apply/[season]` answers (docs/slices/P1-19.md; docs/slices/P1-12.md, part 3): the request, the season,
 * the person's application when they are known, and one of the views. The page
 * (`pages/apply/[season]/index.astro`) calls `handleApply` and draws what it gives.
 *
 * The order: the visitor (`applicantVisit`), a session, a pass, or anyone; the settings of applying, without
 * which every answer is 503; the season. A read draws what was sent when the person has sent something, the form
 * otherwise, and the form over what was sent with `?edit=1`. A post named in `OWN_ACTIONS` is handed to
 * `performOwn` of `components/application`, any other to `performOne`; asked for in JSON, its answer is JSON,
 * else the page again, or a path. A post on what was sent, made after the session or the pass had ended, is led to
 * `/applications`, which asks for the way in again.
 *
 * A form belongs to the browser and the account it was drawn for: its token is signed under a key of both
 * (`applyServices`), the browser by a random value in a host-only cookie. Keys or a database that do not answer
 * are 503 with one sentence.
 */
import { seasonText } from '@platform/apply/application';
import { issueFormToken, readFormToken } from '@platform/apply/token';
import { limitKey } from '@platform/core/http/client-address';
import type { TakeResult, TokenBucket } from '@platform/core/http/rate-limit';
import { createLogger, type Logger } from '@platform/core/log';
import type { Definition } from '@platform/forms/definition';
import { LANGUAGE_COOKIE, type Locale, resolveLocale } from '@platform/i18n';
import { KINDS } from '@platform/media/kinds';
import type { AstroGlobal } from 'astro';

import {
  type ApplicantVisit,
  applicantVisit,
  applyServices,
  submissionId,
} from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import {
  type CodeBuckets,
  LARGE_BODIES,
  LARGE_BODIES_AT_ONCE,
  type LargeBodies,
  takeApply,
} from '../../limit.ts';
import { givePass, keepBrowser } from '../../pass.ts';
import { performOwn } from '../application/actions.ts';
import { failureStatus } from '../application/failure.ts';
import { applicationsAddress, type Done, doneOf } from '../application/paths.ts';

import { accountPart } from './account.ts';
import { bucketsOf, jsonAnswer, readPost, Unread, wantsJson } from './answer.ts';
import { type ApplyContext, isOwnAction, type OwnOutcome, type OwnPage } from './contract.ts';
import { FORM_STEP } from './guards.ts';
import { type Again, loadOnePage, loadOwn, loadQuestions, loadRow, type OwnRow } from './load.ts';
import {
  type AccountPart,
  FORM_PARAMETER,
  type OneAnswer,
  type OneFault,
  type OneNotice,
  type OnePage,
} from './one.ts';
import { ageText } from './one/season-facts.ts';
import { faultText } from './one/words.ts';
import { hasTooMany, type Posted, readPosted } from './posted.ts';
import { type OneOutcome, performOne } from './save.ts';
import { type ApplySeason, seasonBySlug } from './season.ts';
import { readTexts } from './texts.ts';
import { whyNot } from './where.ts';

/** The most bytes of the answers of a post: every answer fits. Its files come on top. */
export const APPLY_BODY_MAX = 1_048_576;

/** The most bytes read of a post past the limit per network address, only to draw what was typed again. */
const REDRAWN_MAX = 65_536;

/** The service's log when the caller gives none. */
const defaultLog = createLogger({ service: 'app' });

/** What the page draws. */
export type OneDrawn = { retryAfter?: number } & (
  | { view: 'answer'; response: Response }
  | { view: 'away'; path: string }
  | { view: 'unavailable' | 'missing'; status: number; locale: Locale }
  | {
      view: 'closed';
      status: number;
      locale: Locale;
      season: ApplySeason;
      why: ReturnType<typeof whyNot>;
    }
  | {
      view: 'form';
      status: number;
      context: ApplyContext;
      page: OnePage;
      /** What a pass beside a session of nobody or of someone else opens: the button that ties the two. */
      beside: AccountPart | undefined;
    }
  | {
      view: 'status';
      status: number;
      context: ApplyContext;
      page: OwnPage;
      outcome: OwnOutcome | undefined;
      done: Done | undefined;
      /** Whether "Open your account" is offered, or the button that ties one. */
      account: AccountPart;
    }
);

/** The parts of the page's `Astro` object that are read. */
export type ApplyAstro = Pick<
  AstroGlobal,
  'locals' | 'url' | 'cookies' | 'request' | 'response' | 'params' | 'clientAddress'
>;

/** What a caller may put in place of the process's own: the tests do. */
export interface ApplyOptions {
  bucket?: TokenBucket;
  codes?: CodeBuckets;
  bodies?: LargeBodies;
  log?: Logger;
}

/** The language of an answer made without the person's own, which could not be read. */
export function browserLocale(astro: Pick<ApplyAstro, 'url' | 'cookies' | 'request'>): Locale {
  return resolveLocale({
    parameter: astro.url.searchParams.get('lang'),
    cookie: astro.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: astro.request.headers.get('accept-language'),
  });
}

/** The sentence of a season that takes no applications, for someone who has none there. */
function closedView(context: ApplyContext, status: 200 | 409): OneDrawn {
  const { season, request } = context;
  const why = whyNot(season, new Date());
  return { view: 'closed', status, locale: request.locale, season, why };
}

/** The token of one drawing of the form; over what was sent it names the application. */
function formToken(context: ApplyContext, own: OwnPage | undefined): string {
  return issueFormToken(context.services.secrets.form, {
    application: own !== undefined && own.own.status !== 'draft' ? own.own.id : undefined,
    season: context.season.slug,
    step: FORM_STEP,
    at: Date.now(),
    submission: submissionId(),
  });
}

/** What the form is drawn again with after a post. */
interface Redrawn {
  status: number;
  again?: Again;
  errors?: readonly OneFault[];
  notice?: OneNotice;
  code?: OnePage['code'];
  retryAfter?: number;
}

async function drawForm(
  astro: ApplyAstro,
  context: ApplyContext,
  own: OwnPage | undefined,
  redrawn: Redrawn = { status: 200 },
): Promise<OneDrawn> {
  const { status, retryAfter, ...rest } = redrawn;
  const page = await loadOnePage(context, {
    token: formToken(context, own),
    settings: astro.locals.settings,
    own,
    ...rest,
  });
  // A session acts as itself, so the application the pass opens is not on this page: the way to it is.
  const { session, person, pass } = context.request;
  const beside =
    session !== undefined && pass !== undefined && person !== pass
      ? await accountPart(context.pool, context.request, astro.url)
      : undefined;
  return {
    view: 'form',
    status,
    context,
    page,
    beside,
    ...(retryAfter === undefined ? {} : { retryAfter }),
  };
}

/** The view of a read: what was sent, the form, or the sentence of a season that takes nothing. */
async function drawRead(astro: ApplyAstro, context: ApplyContext): Promise<OneDrawn> {
  const { request, season, url } = context;
  // A link of the page of what was sent leads to the form, and so did one to a step of the earlier form.
  const edits = url.searchParams.has('edit') || url.searchParams.has('step');
  const own =
    request.person === undefined ? undefined : await loadOwn(context, request.person, { edits });
  if (own === undefined || own.own.status === 'draft') {
    // A season without published questions takes nothing either: said before someone fills the form in.
    const asks = season.accepts && (await loadQuestions(context)) !== undefined;
    return asks ? drawForm(astro, context, own) : closedView(context, 200);
  }
  if (edits && own.own.status === 'submitted') {
    return own.own.editable
      ? drawForm(astro, context, own)
      : drawStatus(astro, context, own, {
          view: 'status',
          status: 200,
          refusal: { code: 'ask-us' },
        });
  }
  return drawStatus(astro, context, own, undefined);
}

async function drawStatus(
  astro: ApplyAstro,
  context: ApplyContext,
  own: OwnPage,
  outcome: Extract<OwnOutcome, { view: unknown }> | undefined,
): Promise<OneDrawn> {
  return {
    view: 'status',
    status: outcome?.status ?? 200,
    ...(outcome?.retryAfter === undefined ? {} : { retryAfter: outcome.retryAfter }),
    context,
    page: own,
    outcome,
    done: outcome === undefined ? doneOf(context.url) : undefined,
    account: await accountPart(context.pool, context.request, astro.url),
  };
}

/**
 * The most bytes of a post that may bring the files of these questions: the answers and one file at its kind's
 * largest, or several that are smaller together. A form is read into memory whole.
 */
function bodyMax(definition: Definition | undefined): number {
  const files = (definition?.questions ?? []).flatMap((question) =>
    question.type === 'file' && question.class !== 'C3'
      ? question.kinds.map((kind) => KINDS[kind].maxBytes)
      : [],
  );
  return APPLY_BODY_MAX + Math.max(0, ...files);
}

/**
 * Whether a post may bring files at all, said before a byte of it is read: by a session or a pass, or by the
 * token of the form in the address it posts to, signed for this browser. One that is too young or too old is
 * told so once its answers are read; one that is nobody's gets the cap of the answers alone.
 */
function mayBringFiles(context: ApplyContext): boolean {
  const { request, services, season, url } = context;
  if (request.session !== undefined || request.person !== undefined) return true;
  const read = readFormToken(
    services.secrets.form,
    url.searchParams.get(FORM_PARAMETER) ?? '',
    Date.now(),
  );
  return read.ok ? read.claim.season === season.slug : /^(?:fast|stale)$/.test(read.reason);
}

/** The bytes a post says it has, when they are more than the answers need. */
function largeBody(request: Request): number | undefined {
  const declared = Number(request.headers.get('content-length') ?? '0');
  return declared > APPLY_BODY_MAX ? declared : undefined;
}

/** The answer of the contract for an outcome: the same words the page is drawn from. */
export function answerOf(
  outcome: OneOutcome,
  context: Pick<ApplyContext, 'season' | 'request'>,
): { answer: OneAnswer; status: number } {
  switch (outcome.state) {
    case 'faults': {
      const errors = [...outcome.errors];
      const { season, request } = context;
      const age = ageText(season.statedAge, request.locale);
      const young = errors.some(({ code }) => code === 'too_young')
        ? { young: faultText(request.t, age, 'apply.error.too_young') }
        : {};
      return { answer: { state: 'faults', errors, ...young }, status: 422 };
    }
    case 'code-fault':
      return { answer: { state: 'code-fault', code: outcome.code }, status: 422 };
    case 'code': {
      const { email, minutes, again } = outcome;
      return { answer: { state: 'code', email, minutes, again }, status: 200 };
    }
    case 'refused':
      return { answer: { state: 'refused', reason: outcome.reason }, status: outcome.status };
    default:
      return { answer: outcome, status: 200 };
  }
}

/** The page after a post of the form that a browser sent itself. */
async function drawOutcome(
  astro: ApplyAstro,
  context: ApplyContext,
  outcome: OneOutcome,
  posted: Posted,
): Promise<OneDrawn> {
  if (outcome.state === 'sent' || outcome.state === 'exists') {
    return { view: 'away', path: outcome.path };
  }
  if (outcome.state === 'closed') return closedView(context, 409);
  // A right code makes the person known before the rest is refused: their own row is read then.
  const { person } = context.request;
  const own = person === undefined ? undefined : await loadOwn(context, person, { edits: true });
  const again: Again = {
    values: posted.values,
    email: posted.email,
    texts: readTexts(posted.texts),
    expected: posted.expected,
  };
  switch (outcome.state) {
    case 'faults':
      return drawForm(astro, context, own, { status: 422, again, errors: outcome.errors });
    case 'code':
      return drawForm(astro, context, own, {
        status: 200,
        again,
        code: {
          email: outcome.email,
          minutes: outcome.minutes,
          again: outcome.again,
          fault: undefined,
        },
      });
    case 'code-fault':
      return drawForm(astro, context, own, {
        status: 422,
        again,
        code: { email: outcome.email, minutes: 15, again: 30, fault: outcome.code },
      });
    case 'limited':
      return drawForm(astro, context, own, {
        status: 429,
        again,
        notice: 'limit',
        retryAfter: outcome.seconds,
      });
    case 'unavailable':
      return drawForm(astro, context, own, { status: 503, again, notice: 'failed' });
    case 'refused': {
      if (outcome.reason === 'not-editable' && own !== undefined) {
        return drawStatus(astro, context, own, {
          view: 'status',
          status: 409,
          refusal: { code: 'ask-us' },
        });
      }
      // A form of another browser or account is refused with nothing of what it held, and one another device
      // saved over is drawn as it is now.
      const fresh = outcome.reason === 'foreign' || outcome.reason === 'stale';
      return drawForm(astro, context, own, {
        status: outcome.status,
        notice: outcome.reason,
        ...(fresh ? {} : { again }),
      });
    }
  }
}

/**
 * Answers a post. The limit per network address is taken before a byte of the body is read, so that posts
 * refused for their token spend it as any other. A body that brings files is read only while there is room for
 * it (`LargeBodies`), and holds its place until its answer is made; one that finds none is told to come back.
 */
async function answerPost(
  astro: ApplyAstro,
  context: ApplyContext,
  options: ApplyOptions,
  browser: string,
): Promise<OneDrawn> {
  const { log } = context;
  const { trustedProxies } = astro.locals.settings;
  const taken = takeApply(astro, trustedProxies, options.bucket);
  const json = wantsJson(astro.request);
  if (!taken.allowed && json) {
    log.info('application refused', { reason: 'limit' });
    const seconds = Math.max(1, taken.retryAfterSeconds);
    return { view: 'answer', response: jsonAnswer({ state: 'limited', seconds }) };
  }
  const large = taken.allowed ? largeBody(astro.request) : undefined;
  // One that never fits in the room is refused for its size: told to wait, it would be sent again.
  if (large === undefined || large > LARGE_BODIES_AT_ONCE || !mayBringFiles(context)) {
    return readAndRun(astro, context, options, browser, { taken, files: false });
  }
  const release = (options.bodies ?? LARGE_BODIES).hold(limitKey(astro, trustedProxies), large);
  if (release === undefined) {
    log.warn('application refused', { reason: 'no room for the files' });
    if (json) return { view: 'answer', response: jsonAnswer({ state: 'unavailable' }) };
    const { person } = context.request;
    const page = person === undefined ? undefined : await loadOwn(context, person, { edits: true });
    return drawForm(astro, context, page, { status: 503, notice: 'failed', retryAfter: 60 });
  }
  try {
    return await readAndRun(astro, context, options, browser, { taken, files: true });
  } finally {
    release();
  }
}

/** Reads a post and runs it, and gives what is drawn, the path it ends on, or its answer in JSON. */
async function readAndRun(
  astro: ApplyAstro,
  context: ApplyContext,
  options: ApplyOptions,
  browser: string,
  { taken, files }: { taken: TakeResult; files: boolean },
): Promise<OneDrawn> {
  const { request, pool, services, log } = context;
  const { settings } = astro.locals;
  const json = wantsJson(astro.request);
  const { person } = request;
  const own: OwnRow | undefined = person === undefined ? undefined : await loadRow(context, person);
  const definition = own?.definition ?? (await loadQuestions(context))?.definition;

  let form: FormData;
  try {
    const most = files ? bodyMax(definition) : APPLY_BODY_MAX;
    form = await readPost(astro.request, taken.allowed ? most : REDRAWN_MAX);
    if (hasTooMany(form, definition)) throw new Unread(400);
  } catch (error) {
    if (!(error instanceof Unread)) throw error;
    log.info('application refused', { reason: 'unreadable', status: error.status });
    if (json) {
      const answer: OneAnswer = { state: 'refused', reason: 'unreadable' };
      return { view: 'answer', response: jsonAnswer(answer, error.status) };
    }
    const page = person === undefined ? undefined : await loadOwn(context, person, { edits: true });
    return drawForm(astro, context, page, { status: error.status, notice: 'unreadable' });
  }

  const visitor = {
    from: astro,
    trusted: settings.trustedProxies,
    taken,
  };
  if (isOwnAction(form.get('action'))) {
    // Nobody is known: the answer is the same for whoever asks, whether the season holds an application or not.
    if (person === undefined) {
      log.info('application refused', { reason: 'nobody', status: 303 });
      return { view: 'away', path: applicationsAddress(context.url, context.season.slug) };
    }
    const page = await loadOwn(context, person, { edits: false });
    if (page === undefined) return { view: 'missing', status: 404, locale: request.locale };
    const fields = new URLSearchParams();
    for (const [name, value] of form.entries()) {
      if (typeof value === 'string') fields.append(name, value);
    }
    const outcome = await performOwn(context, page, fields, visitor);
    if ('done' in outcome) return { view: 'away', path: outcome.done };
    // Read again: what refused the action may be what changed the application.
    const now = await loadOwn(context, person, { edits: false });
    return drawStatus(astro, context, now ?? page, outcome);
  }

  const posted = readPosted(form);
  const code = { right: false };
  const outcome = await performOne(
    {
      apply: context,
      proof: {
        pool,
        settings,
        services,
        log,
        locale: request.locale,
        browser,
        from: astro,
        buckets: bucketsOf(options),
      },
      own,
      proved: (pass) => {
        if (pass !== undefined) givePass(astro.cookies, settings, pass);
        code.right = true;
      },
      taken,
    },
    posted,
  );
  if (json) {
    const { answer, status } = answerOf(outcome, context);
    return { view: 'answer', response: jsonAnswer(answer, status) };
  }
  // After a right code whose sending was refused, the next post carries its proof: the address is drawn proven.
  const after: ApplyContext = code.right
    ? { ...context, request: { ...request, email: posted.email.trim() } }
    : context;
  return drawOutcome(astro, after, outcome, posted);
}

/**
 * Whether the ring of keys loads: the form over what was sent opens a sealed answer and every sending seals one; the
 * page of what was sent opens none and is held to the same answer. A ring that does not load is logged by its failure's
 * name and code, and the page answers 503 (P1-12, ruling 53).
 */
async function keysAnswer(ring: ApplyContext['services']['ring'], log: Logger): Promise<boolean> {
  try {
    await ring.ring();
    return true;
  } catch (error) {
    log.error('application page failed', { work: 'keys', ...failureFields(error) });
    return false;
  }
}

/** Answers a request of `/apply/[season]`. */
export async function handleApply(
  astro: ApplyAstro,
  options: ApplyOptions = {},
): Promise<OneDrawn> {
  const { locals, url } = astro;
  const { requestId, settings } = locals;
  const log = (options.log ?? defaultLog).child({ route: '/apply/[season]', requestId });
  const unavailable = (status: number, locale: Locale): OneDrawn =>
    wantsJson(astro.request)
      ? { view: 'answer', response: jsonAnswer({ state: 'unavailable' }) }
      : { view: 'unavailable', status, locale };
  let request: ApplicantVisit | undefined;
  try {
    request = await applicantVisit(astro);
    const { locale } = request;
    const browser = keepBrowser(astro.cookies, settings);
    const services = applyServices(settings, request.session?.sub ?? '', browser);
    if (services === undefined) return unavailable(503, locale);
    const { pool } = locals.services();
    const season = await seasonBySlug(pool, astro.params['season']);
    if (season === null) return { view: 'missing', status: 404, locale };
    if (!(await keysAnswer(services.ring, log))) return unavailable(503, locale);
    const context: ApplyContext = { request, services, pool, season, url, requestId, log };
    return astro.request.method === 'POST'
      ? await answerPost(astro, context, options, browser)
      : await drawRead(astro, context);
  } catch (error) {
    const status = failureStatus(error);
    log.error('application page failed', { status, ...failureFields(error) });
    return unavailable(status, request?.locale ?? browserLocale(astro));
  }
}

/** The season's name in the page's language. */
export function seasonName(season: ApplySeason, locale: Locale): string {
  return seasonText(season.name, locale);
}
