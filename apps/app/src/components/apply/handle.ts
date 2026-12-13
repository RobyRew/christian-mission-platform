/**
 * What `/apply/[season]` answers (docs/slices/P1-12.md, part 3, rulings 39 to 45 and 53): the request, the
 * season, the person's application, and one of the views of ruling 42. The page
 * (`pages/apply/[season]/index.astro`) calls `handleApply` and draws what it gives.
 *
 * The order: the session's request (`applicantRequest`); the settings of applying, without which every
 * answer is 503; the season; an account with a verified email. A post is then read and handed over, one
 * named in `OWN_ACTIONS` to `performOwn` of `components/application`, any other to `performStep`; a save
 * answers with a path, and everything else draws a view from one reading of the application.
 *
 * Keys or a database that do not answer are 503 with the sentence of the guardian's page; a save that failed
 * draws its step again with what was typed. A form belongs to the account it was drawn for: its token is signed
 * under a key of that account (`applyServices`, ruling 68).
 */
import { type ConsentRefs, seasonText, storedConsents } from '@platform/apply/application';
import type { ApplicantConsent } from '@platform/apply/consents';
import type { FieldError } from '@platform/apply/core';
import type { StepKey } from '@platform/apply/steps';
import { issueFormToken } from '@platform/apply/token';
import type { TokenBucket } from '@platform/core/http/rate-limit';
import { createLogger, type Logger } from '@platform/core/log';
import { LANGUAGE_COOKIE, type Locale, resolveLocale } from '@platform/i18n';
import type { AstroGlobal } from 'astro';

import {
  type ApplicantRequest,
  applicantRequest,
  applyServices,
  submissionId,
} from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { FormRefusal, readForm } from '../../staff.ts';
import { performOwn, type Visitor } from '../application/actions.ts';
import { failureStatus } from '../application/failure.ts';
import { type Done, doneOf } from '../application/paths.ts';

import { type ApplyContext, isOwnAction, type OwnOutcome, type OwnPage } from './contract.ts';
import { firstSteps, loadChurches, loadOwn, loadPrefill, loadRow, loadTexts } from './load.ts';
import { answersOf, NO_VALUES, type Values } from './posted.ts';
import { type Notice, performStep, type Refused } from './save.ts';
import { type ApplySeason, seasonBySlug } from './season.ts';
import { prefilledValues, storedAnswers, storedValues } from './stored.ts';
import { underTexts } from './texts.ts';
import { furthestReached, placeOf, whyNot } from './where.ts';

/** The most bytes of a step's body: every answer of a step fits (decision 16). */
export const APPLY_BODY_MAX = 1_048_576;

/** The service's log when the caller gives none. */
const defaultLog = createLogger({ service: 'app' });

/** A step as it is drawn. */
export interface StepDrawing {
  view: 'step';
  status: number;
  context: ApplyContext;
  step: StepKey;
  steps: readonly StepKey[];
  /** None before the first save. */
  page: OwnPage | undefined;
  /** What was typed after a refusal, otherwise what is saved. */
  values: Values;
  /** The answers to the season's questions, for the step that asks them. */
  answers: Readonly<Record<string, unknown>>;
  errors: readonly FieldError[];
  notices: readonly Notice[];
  /** What was typed into a step another device saved since: shown beside its sentence, not in the fields. */
  typed: { values: Values; answers: Readonly<Record<string, unknown>> } | undefined;
  /** The references of the consents' texts, for the step that asks them. */
  texts: ConsentRefs | undefined;
  /** The consents answered under another text than the one drawn: their boxes are empty (ruling 66). */
  renewed: ReadonlySet<ApplicantConsent>;
  /**
   * The version the form carries: the saved one, or after a refusal that keeps what was typed the one it was
   * posted with, so that the next press is stale when another device saved in between (ruling 69). None for a
   * first step, whose form names no draft.
   */
  version: number | undefined;
  token: string;
  /** The names of the known churches the step `church` suggests (APL-06, APL-22); empty on other steps. */
  churches: readonly string[];
}

/** What the page draws. */
export type Drawn = { retryAfter?: number } & (
  | { view: 'away'; path: string }
  | { view: 'unavailable' | 'missing' | 'unverified'; status: number; locale: Locale }
  | {
      view: 'closed';
      status: number;
      locale: Locale;
      season: ApplySeason;
      why: ReturnType<typeof whyNot>;
    }
  | { view: 'saved'; status: 200; context: ApplyContext; page: OwnPage; next: StepKey }
  | StepDrawing
  | {
      view: 'review' | 'status';
      status: number;
      context: ApplyContext;
      page: OwnPage;
      outcome: OwnOutcome | undefined;
      done: Done | undefined;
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
  log?: Logger;
}

/** The language of an answer made without the person's own, which could not be read. */
function browserLocale(astro: ApplyAstro): Locale {
  return resolveLocale({
    parameter: astro.url.searchParams.get('lang'),
    cookie: astro.cookies.get(LANGUAGE_COOKIE)?.value,
    acceptLanguage: astro.request.headers.get('accept-language'),
  });
}

/** The sentence of a season that takes no applications, for a person who has none there. */
function closedView(context: ApplyContext, status: 200 | 409): Drawn {
  const { season, request } = context;
  const why = whyNot(season, new Date());
  return { view: 'closed', status, locale: request.locale, season, why };
}

/** A step drawn from what is saved, or from a refused post with what it typed. */
async function drawStep(
  context: ApplyContext,
  page: OwnPage | undefined,
  step: StepKey,
  options: { changed?: boolean; refused?: Refused | undefined } = {},
): Promise<StepDrawing> {
  const { season, services, request, url } = context;
  const { refused } = options;
  const { person } = request;
  const stale = refused?.notice === 'stale';
  // Before a first save, a returning person's first step is drawn from what the platform knows of them.
  const saved =
    page !== undefined
      ? storedValues(step, page.own)
      : step === 'about' && person !== undefined
        ? prefilledValues(await loadPrefill(context, person))
        : NO_VALUES;
  const typed = refused?.values;
  const answersTyped =
    typed === undefined || page === undefined || step !== 'season'
      ? {}
      : answersOf(page.definition, typed);
  const own = page === undefined || step !== 'season' ? {} : storedAnswers(page.own);
  const showTyped = typed !== undefined && !stale;
  const version = page === undefined || !showTyped ? page?.own.version : refused?.expected;

  const texts =
    step === 'consents' && person !== undefined ? await loadTexts(context, person) : undefined;
  const churches =
    step === 'church' && person !== undefined ? await loadChurches(context, person) : [];
  const given = showTyped ? refused?.texts : storedConsents(page?.own.core.consents).refs;
  const drawn = showTyped ? typed : saved;
  const { values, renewed } =
    texts === undefined
      ? { values: drawn, renewed: new Set<ApplicantConsent>() }
      : underTexts(drawn, given ?? {}, texts);

  const notices: Notice[] = [];
  if (refused?.notice !== undefined) notices.push(refused.notice);
  if (options.changed === true || url.searchParams.get('changed') === '1') notices.push('changed');
  if (page?.own.status === 'draft' && !season.accepts) notices.push('closed');

  return {
    view: 'step',
    status: refused?.status ?? 200,
    ...(refused?.retryAfter === undefined ? {} : { retryAfter: refused.retryAfter }),
    context,
    step,
    steps: page?.steps ?? (await firstSteps(context)),
    page,
    values,
    // A question the post did not carry, such as a file's, keeps the answer saved.
    answers: showTyped ? { ...own, ...answersTyped } : own,
    errors: refused?.errors ?? [],
    notices,
    typed: stale && typed !== undefined ? { values: typed, answers: answersTyped } : undefined,
    texts,
    renewed,
    version,
    churches,
    token: issueFormToken(services.secrets.form, {
      // A form without a version is a first step's: the draft it meets is another device's, and refuses it.
      application: version === undefined ? undefined : page?.own.id,
      season: season.slug,
      step,
      at: Date.now(),
      submission: submissionId(),
    }),
  };
}

/**
 * The step a draft is taken up at from the page that says it is saved: the furthest one saved while it still
 * lacks an answer, so that a person who left in the middle of it comes back to it, otherwise the furthest
 * reached.
 */
function resumeAt(page: OwnPage): StepKey {
  const last = page.own.step;
  return last !== null && page.missing.includes(last) ? last : furthestReached(page.steps, last);
}

/** What a post left to draw: a step refused, or the outcome of an action on the whole application. */
interface AfterPost {
  refused?: Refused;
  outcome?: Extract<OwnOutcome, { view: unknown }>;
  /** A save of an application whose answers no longer change. */
  locked?: boolean;
}

/** The outcome the review or the status page is drawn with after a post of a step it takes the place of. */
function outcomeOf(post: AfterPost, view: 'review' | 'status'): OwnOutcome | undefined {
  if (post.outcome !== undefined) return post.outcome;
  if (post.locked === true) return { view, status: 409, refusal: { code: 'not-editable' } };
  if (post.refused !== undefined) return { view, status: 400, refusal: { code: 'token' } };
  return undefined;
}

/**
 * The view of the person's application, or of having none. A refused post draws its own step, and an action
 * on the whole application the view it names; everything else is chosen by the address. `post` is none for
 * a read.
 */
async function drawOwn(context: ApplyContext, post?: AfterPost): Promise<Drawn> {
  const { request, season, url } = context;
  const { person } = request;
  const refused = post?.refused;
  const loaded = person === undefined ? undefined : await loadOwn(context, person);
  if (person === undefined || loaded === undefined) {
    if (post?.outcome !== undefined || post?.locked === true) {
      return { view: 'missing', status: 404, locale: request.locale };
    }
    if (!season.accepts) return closedView(context, refused === undefined ? 200 : 409);
    return drawStep(context, undefined, 'about', { refused });
  }
  const { page, changed } = loaded;
  const draft = page.own.status === 'draft';
  const asked = url.searchParams.get('step');
  const done = post === undefined ? doneOf(url) : undefined;
  if (draft && done === 'saved' && asked === null) {
    return { view: 'saved', status: 200, context, page, next: resumeAt(page) };
  }
  const place = placeOf(
    { status: page.own.status, steps: page.steps, saved: page.own.step },
    refused?.step ?? asked,
  );
  if (place.view === 'step' && post?.outcome === undefined && post?.locked !== true) {
    const { step } = place;
    // What was typed belongs to the step it was posted from and to no other.
    const drawn =
      refused === undefined || refused.step === step
        ? refused
        : { ...refused, values: undefined, errors: [] };
    return drawStep(context, page, step, { changed: changed && step === 'season', refused: drawn });
  }
  const view = draft ? 'review' : 'status';
  const outcome = post === undefined ? undefined : outcomeOf(post, view);
  const named = outcome !== undefined && 'view' in outcome ? outcome : undefined;
  const retryAfter = refused?.retryAfter ?? named?.retryAfter;
  return {
    view,
    status: refused?.status ?? named?.status ?? 200,
    ...(retryAfter === undefined ? {} : { retryAfter }),
    context,
    page,
    outcome,
    done,
  };
}

/** Reads a post and runs it, and gives what is drawn or the path it ends on. */
async function answerPost(context: ApplyContext, visitor: Visitor, body: Request): Promise<Drawn> {
  const { request, url } = context;
  let form: URLSearchParams;
  try {
    form = await readForm(body, APPLY_BODY_MAX);
  } catch (error) {
    if (!(error instanceof FormRefusal)) throw error;
    context.log.info('application refused', { reason: 'unreadable', status: error.status });
    return drawUnread(context, error.status, url.searchParams.get('step'));
  }

  if (isOwnAction(form.get('action'))) {
    const loaded =
      request.person === undefined ? undefined : await loadOwn(context, request.person);
    if (loaded === undefined) return { view: 'missing', status: 404, locale: request.locale };
    const outcome = await performOwn(context, loaded.page, form, visitor);
    if ('done' in outcome) return { view: 'away', path: outcome.done };
    return drawOwn(context, { outcome });
  }

  const outcome = await performStep(context, form, visitor);
  // The first save makes the person, whose application is then the one to draw.
  const after: ApplyContext =
    outcome.person === undefined
      ? context
      : { ...context, request: { ...request, person: outcome.person } };
  switch (outcome.view) {
    case 'away':
      return { view: 'away', path: outcome.path };
    case 'missing':
      return { view: 'missing', status: 404, locale: request.locale };
    case 'closed':
      return closedView(after, 409);
    case 'status':
      return drawOwn(after, { locked: true });
    case 'step':
      return drawOwn(after, { refused: outcome });
  }
}

/** A body that was not read: the view of the address, with a sentence when it is a step. */
async function drawUnread(
  context: ApplyContext,
  status: 400 | 413 | 415,
  asked: string | null,
): Promise<Drawn> {
  const { person } = context.request;
  const own = person === undefined ? undefined : await loadRow(context, person);
  const place =
    own === undefined
      ? undefined
      : placeOf({ status: own.row.status, steps: own.steps, saved: own.row.step }, asked);
  const step = place === undefined ? 'about' : place.view === 'step' ? place.step : 'review';
  const refused: Refused = {
    view: 'step',
    step,
    status,
    notice: 'unreadable',
    values: undefined,
    expected: undefined,
    texts: undefined,
    errors: [],
  };
  return drawOwn(context, { refused });
}

/**
 * Whether the ring of keys loads: every view opens a sealed answer and every save may seal one. A ring that
 * does not is logged by its failure's name and code, and the page answers 503 (ruling 53).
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
export async function handleApply(astro: ApplyAstro, options: ApplyOptions = {}): Promise<Drawn> {
  const { locals, url } = astro;
  const { requestId, settings } = locals;
  const log = (options.log ?? defaultLog).child({ route: '/apply/[season]', requestId });
  let request: ApplicantRequest | undefined;
  try {
    request = await applicantRequest(astro);
    const { locale } = request;
    const services = applyServices(settings, request.session.sub);
    if (services === undefined) return { view: 'unavailable', status: 503, locale };
    const { pool } = locals.services();
    const season = await seasonBySlug(pool, astro.params['season']);
    if (season === null) return { view: 'missing', status: 404, locale };
    const posting = astro.request.method === 'POST';
    if (request.email === undefined) {
      return { view: 'unverified', status: posting ? 403 : 200, locale };
    }
    if (!(await keysAnswer(services.ring, log)))
      return { view: 'unavailable', status: 503, locale };
    const context: ApplyContext = { request, services, pool, season, url, requestId, log };
    if (!posting) return await drawOwn(context);
    const visitor: Visitor = {
      from: astro,
      trusted: settings.trustedProxies,
      ...(options.bucket === undefined ? {} : { bucket: options.bucket }),
    };
    return await answerPost(context, visitor, astro.request);
  } catch (error) {
    const status = failureStatus(error);
    log.error('application page failed', { status, ...failureFields(error) });
    return { view: 'unavailable', status, locale: request?.locale ?? browserLocale(astro) };
  }
}

/** The season's name in the page's language. */
export function seasonName(season: ApplySeason, locale: Locale): string {
  return seasonText(season.name, locale);
}
