/**
 * A post of a step (docs/slices/P1-12.md, decisions 2, 3, 14 and 16; rulings 43, 44 and 68 to 73): the
 * guards, then the save, then where the browser goes. A person without an application saves the first step,
 * which makes the person of their account (`claimPerson`) and then the draft (`startApplication`); every
 * later post brings the person's address to the session's, and is a `saveStep` of the row the session's own
 * person has.
 *
 * A refusal names the step to draw again, its status, what was typed and the version and the texts it was
 * typed under, so that the step drawn again is no newer than the one posted. A form that cannot be read as one
 * of this account is refused with nothing of what it held: on a browser two people share, it may be another's.
 * A refusal It is logged by its reason, and a
 * failure by its name and code: no line holds a value, and no field is named that a post made up.
 */
import { type ConsentRefs, saveStep, startApplication } from '@platform/apply/application';
import { checkStep, type FieldError } from '@platform/apply/core';
import { type ApplyError, isApplyError } from '@platform/apply/errors';
import { claimPerson } from '@platform/apply/person';
import { nextStep, previousStep, type StepKey, stepsFor } from '@platform/apply/steps';
import { readFormToken } from '@platform/apply/token';

import { asOwn } from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { takeApply } from '../../limit.ts';
import type { Visitor } from '../application/actions.ts';
import { failureStatus } from '../application/failure.ts';
import { seasonPath, statusAddress } from '../application/paths.ts';
import { withQuery } from '../staff/paths.ts';

import type { ApplyContext } from './contract.ts';
import { guardPost, type StepAction } from './guards.ts';
import { loadRow, type OwnRow } from './load.ts';
import {
  answersOf,
  inputOf,
  type Posted,
  readPosted,
  type Values,
  withResidence,
} from './posted.ts';
import { readTexts } from './texts.ts';
import { placeOf } from './where.ts';

/** A sentence above a step, each with its words under `applyPage.notice.<kind>`. */
export type Notice =
  | 'again'
  | 'foreign'
  | 'fast'
  | 'unreadable'
  | 'limit'
  | 'stale'
  | 'texts'
  | 'held'
  | 'failed'
  | 'changed'
  | 'closed';

/** The step drawn again after a post that saved nothing. */
export interface Refused {
  view: 'step';
  step: StepKey;
  status: 400 | 409 | 413 | 415 | 422 | 429 | 500 | 503;
  notice: Notice | undefined;
  /** What was typed, or none when the step is drawn as it is now. */
  values: Values | undefined;
  /** The version the form was drawn from, and the references of the consents' texts it was drawn with. */
  expected: number | undefined;
  texts: ConsentRefs | undefined;
  errors: readonly FieldError[];
  retryAfter?: number;
}

/**
 * What a post of a step is answered with: the path the browser is sent to; the step again; the status page
 * of an application whose answers no longer change; a step the application does not have; or the sentence of
 * a season that takes no applications. `person` is the one the first save made or found.
 */
export type StepOutcome = (
  { view: 'away'; path: string } | Refused | { view: 'status' | 'missing' | 'closed' }
) & { person?: string };

/** The address of a step of the season's page; `changed` says there that some questions changed. */
function stepPath(context: ApplyContext, step: StepKey, changed = false): string {
  const { season, url } = context;
  return withQuery(seasonPath(season.slug), url, { step, ...(changed ? { changed: '1' } : {}) });
}

/** Where a save of `step` leads (ruling 44). */
function pathAfter(
  context: ApplyContext,
  step: StepKey,
  action: StepAction,
  steps: readonly StepKey[],
  changed = false,
): string {
  if (action === 'leave') return statusAddress(context.season.slug, context.url, 'saved');
  const to =
    action === 'back' ? (previousStep(steps, step) ?? step) : (nextStep(steps, step) ?? 'review');
  return stepPath(context, to, changed);
}

/** The steps of an application before it has any answer. */
const FIRST_STEPS = stepsFor({ minor: false, hasDependents: undefined, questions: 0 });

/** The step an address opens, for a post whose token does not name it. */
function stepHere(own: OwnRow | undefined, asked: string | null): StepKey {
  if (own === undefined) return 'about';
  const { row, steps } = own;
  const place = placeOf({ status: row.status, steps, saved: row.step }, asked);
  return place.view === 'step' ? place.step : 'about';
}

type Refuse = (
  status: Refused['status'],
  notice: Notice | undefined,
  more?: Partial<Pick<Refused, 'errors' | 'values' | 'retryAfter'>>,
) => StepOutcome;

/**
 * How long the limit of saves per person holds at the most: its window, in seconds (decision 15). Said when
 * the refusal does not carry what is left of it.
 */
const SAVES_WINDOW = 3600;

/** The answer to a refusal of `packages/apply`, or `undefined` for one this post cannot cause. */
function refusedSave(error: ApplyError, refuse: Refuse): StepOutcome | undefined {
  switch (error.code) {
    case 'invalid':
      return refuse(422, undefined, { errors: error.fields });
    case 'stale':
    case 'exists':
      return refuse(409, 'stale');
    case 'texts-changed':
      return refuse(409, 'texts');
    case 'limit':
      return refuse(429, 'limit', { retryAfter: error.retryAfterSeconds ?? SAVES_WINDOW });
    case 'email-held':
      return refuse(409, 'held');
    case 'closed':
      return { view: 'closed' };
    case 'not-editable':
      return { view: 'status' };
    case 'not-found':
      return { view: 'missing' };
    default:
      return undefined;
  }
}

/**
 * The first save (decisions 2 and 3). The step is checked before the person is made, so that a post refused
 * for a field makes nobody; the names that make a person are the ones the check gives back. An account
 * whose person is there, or is the one imported with its address, needs no name for it.
 */
async function firstSave(
  context: ApplyContext,
  posted: Posted,
  action: StepAction,
  refuse: Refuse,
): Promise<StepOutcome> {
  const { pool, season, services, request } = context;
  const { email, locale, session } = request;
  if (email === undefined) return { view: 'missing' };
  const about = inputOf(posted.values);
  const checked = checkStep('about', about, 'draft', {
    startsOn: season.startsOn ?? '',
    given: { pastor: false, guardian: false },
  });
  if (!checked.ok) return refuse(422, undefined, { errors: checked.errors });
  if (!season.accepts) return { view: 'closed' };

  const { givenName, familyName } = checked.values.core;
  const ring = await services.ring.ring();
  const person = await claimPerson(pool, {
    sub: session.sub,
    email,
    givenName,
    familyName,
    locale,
  });
  if (person === null) {
    const errors: FieldError[] = [];
    if (givenName === undefined) errors.push({ field: 'givenName', code: 'required' });
    if (familyName === undefined) errors.push({ field: 'familyName', code: 'required' });
    return refuse(422, undefined, { errors });
  }
  try {
    const made = await asOwn(pool, person, (client) =>
      startApplication(client, ring, { person, season: season.id, about }),
    );
    const steps = stepsFor({ minor: made.minor, hasDependents: undefined, questions: 0 });
    return { view: 'away', path: pathAfter(context, 'about', action, steps) };
  } catch (error) {
    const outcome = isApplyError(error) ? refusedSave(error, refuse) : undefined;
    if (outcome === undefined) throw error;
    return { ...outcome, person };
  }
}

/**
 * A save of a step of the application the person has. The address the provider says is verified now is the
 * person's before anything is saved (ruling 70): every email of the application goes to it.
 */
async function laterSave(
  context: ApplyContext,
  person: string,
  own: OwnRow,
  step: StepKey,
  posted: Posted,
  action: StepAction,
  refuse: Refuse,
): Promise<StepOutcome> {
  const { pool, services, season, request, url, log } = context;
  const { email, locale, session } = request;
  if (email === undefined || !own.steps.includes(step)) return { view: 'missing' };
  await claimPerson(pool, { sub: session.sub, email, locale });
  // A form drawn before the draft existed names no version: the draft it meets is another device's.
  if (posted.expected === undefined) return refuse(409, 'stale');
  const input =
    step === 'season'
      ? answersOf(own.definition, posted.values)
      : inputOf(step === 'contact' ? withResidence(posted.values) : posted.values);
  const { application, moved } = await saveStep(pool, services.ring, {
    person,
    application: own.row.id,
    version: posted.expected,
    step,
    input,
    shown: locale,
    // A consent is given to a text: the save refuses the ones drawn when another stands now.
    texts: step === 'consents' ? readTexts(posted.texts) : undefined,
    secret: services.secrets.counter,
    settings: services.mail,
    log,
  });
  if (application.status !== 'draft')
    return { view: 'away', path: statusAddress(season.slug, url, 'saved') };
  const steps = stepsFor({
    minor: application.minor,
    hasDependents: application.core.hasDependents,
    questions: own.definition.questions.length,
  });
  return { view: 'away', path: pathAfter(context, step, action, steps, moved) };
}

/**
 * What a save of `step` is answered with, for a post that stores nothing (the honeypot, ruling 71): the step
 * after it for a draft, the status page for a sent application, whether or not its answers still change.
 */
function savedLike(
  context: ApplyContext,
  own: OwnRow | undefined,
  step: StepKey,
  action: StepAction,
): StepOutcome {
  const { season, url } = context;
  const status = own?.row.status ?? 'draft';
  if (status === 'draft') {
    const steps = own?.steps ?? FIRST_STEPS;
    return { view: 'away', path: pathAfter(context, step, action, steps, own?.changed) };
  }
  if (status !== 'submitted') return { view: 'status' };
  return { view: 'away', path: statusAddress(season.slug, url, 'saved') };
}

/** Answers a post of a step. The session, the origin and the body were held before. */
export async function performStep(
  context: ApplyContext,
  form: URLSearchParams,
  visitor: Visitor,
): Promise<StepOutcome> {
  const { log, request, season, services, url } = context;
  const posted = readPosted(form);
  const { person } = request;
  const own = person === undefined ? undefined : await loadRow(context, person);

  const token = readFormToken(services.secrets.form, posted.token, Date.now());
  const step = token.ok ? token.claim.step : stepHere(own, url.searchParams.get('step'));
  const { values, expected } = posted;
  const texts = readTexts(posted.texts);
  const refuse: Refuse = (status, notice, more = {}) => {
    log.info('application refused', { reason: notice ?? 'fields', status, step });
    return { view: 'step', step, status, notice, values, expected, texts, errors: [], ...more };
  };
  const unread = (): StepOutcome => refuse(400, 'foreign', { values: undefined });

  const guarded = guardPost({
    token,
    season: season.slug,
    application: own?.row.id,
    honeypot: posted.honeypot,
    take: () => takeApply(visitor.from, visitor.trusted, visitor.bucket),
  });
  if (!guarded.pass) {
    switch (guarded.reason) {
      case 'honeypot':
        // Answered as the save it looks like; nothing is stored.
        log.info('application refused', { reason: 'honeypot', step });
        return savedLike(context, own, step, posted.action ?? 'next');
      case 'fast':
        return refuse(guarded.status, 'fast');
      case 'limit':
        return refuse(guarded.status, 'limit', { retryAfter: guarded.retryAfter });
      case 'old':
        return refuse(guarded.status, 'again');
      case 'token':
        return unread();
    }
  }
  const { action } = posted;
  // A step of a draft carries the version it was drawn from, and the first step belongs to no draft. The step
  // of the consents carries the references of its texts as well: an answer that names none was given to none.
  const unversioned = guarded.claim.application !== undefined && expected === undefined;
  const untexted = step === 'consents' && texts === undefined;
  if (action === undefined || unversioned || untexted || (own === undefined && step !== 'about')) {
    return unread();
  }

  try {
    return person === undefined || own === undefined
      ? await firstSave(context, posted, action, refuse)
      : await laterSave(context, person, own, step, posted, action, refuse);
  } catch (error) {
    const outcome = isApplyError(error) ? refusedSave(error, refuse) : undefined;
    if (outcome !== undefined) return outcome;
    const status = failureStatus(error);
    log.error('application save failed', { step, status, ...failureFields(error) });
    return refuse(status, 'failed');
  }
}
