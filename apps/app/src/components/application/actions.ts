/**
 * The posts on an application as a whole (docs/slices/P1-12.md, part 3, rulings 45 to 47): `send` from the
 * review, `withdraw` and `ask` from the status page. Each form carries the three hidden fields of a step's
 * form: `action`, `token` and `expected`, the version of the application it was drawn from.
 *
 * The guards, in the order of decision 16: the form token (of this application, this season and the review,
 * drawn at least 2 seconds and at most 24 hours ago), then the limit per network address. The session, the
 * origin and the body were held before (the middleware and the page). The application and the person come
 * from the session's own reading and never from the post.
 *
 * Before the action the person's verified address is brought to the session's (ruling 70).
 *
 * A refusal draws the review again for a draft and the status page for a sent application, with its sentence
 * and with the version the post carried (ruling 69): when another device saved in between, the next press is
 * refused as stale, and not taken for answers the person has not seen. A token that is not one of this
 * account and application says nothing of what was seen, so the view is drawn as it is now (ruling 68).
 * It is logged by its code; a failure by its name and code. Nothing a person typed is in these posts, and
 * no line carries more than the action, the reason and the request's id.
 */
import { WITHDRAWABLE, withdrawApplication } from '@platform/apply/application';
import { isApplyError } from '@platform/apply/errors';
import { requestGuardianConsent } from '@platform/apply/guardian';
import { submitApplication } from '@platform/apply/submit';
import { issueFormToken, readFormToken } from '@platform/apply/token';
import type { LimitContext, TrustedProxies } from '@platform/core/http/client-address';
import type { TokenBucket } from '@platform/core/http/rate-limit';
import { withContext } from '@platform/db/context';

import { asOwn, submissionId } from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { takeApply } from '../../limit.ts';
import {
  type ApplyContext,
  isOwnAction,
  type OwnAction,
  type OwnOutcome,
  type OwnPage,
  type OwnRefusal,
} from '../apply/contract.ts';

import { bringAddress } from './address.ts';
import { failureStatus } from './failure.ts';
import { statusAddress } from './paths.ts';

/** The fields of these forms, under the names of a step's form (ruling 43). */
export const ACTION_FIELD = 'action';
export const TOKEN_FIELD = 'token';
export const EXPECTED_FIELD = 'expected';
/** The answer to the question before a withdrawal, and the one value that says yes. */
export const CONFIRM_FIELD = 'confirm';
export const CONFIRMED = 'yes';

/** The step the token of these forms names: the review, which no step's own form posts. */
const TOKEN_STEP = 'review';

/** The longest a guardian is not asked again after the limit of 24 hours, in seconds. */
const ASK_AGAIN_SECONDS = 86_400;

/** A version as the form writes it: a whole number without a sign or a leading zero. */
const VERSION = /^(?:0|[1-9][0-9]{0,8})$/;

/**
 * Who a post comes from, for the limit per network address (decision 15): the request as the framework
 * gives it, and the proxies whose `X-Forwarded-For` is believed. `ApplyContext` carries neither, so the page
 * hands them over beside it.
 */
export interface Visitor {
  from: LimitContext;
  trusted: TrustedProxies;
  /** The bucket a token is taken from; the process's own when none is given. */
  bucket?: TokenBucket;
}

/** The form token of one drawing of the review or of the status page (decisions 16 and 20). */
export function ownToken(context: ApplyContext, page: OwnPage, now: number = Date.now()): string {
  return issueFormToken(context.services.secrets.form, {
    application: page.own.id,
    season: context.season.slug,
    step: TOKEN_STEP,
    at: now,
    submission: submissionId(),
  });
}

type View = Extract<OwnOutcome, { view: unknown }>;

/**
 * What a refusal is of, when its code does not say it: an address another person holds (`held`), or the
 * limits of asking a guardian (`guardian`) and not the one of the network address.
 */
export type RefusalCause = 'held' | 'guardian';

/** A view drawn again after a post, with what its two components read beside the contract. */
export interface DrawnAgain extends View {
  /** The version the refused post carried, which the form drawn again carries on (ruling 69). */
  expected?: number;
  cause?: RefusalCause;
}

/** What `performOwn` answers; each is an `OwnOutcome`. */
export type Answered = { done: string } | DrawnAgain;

/** A refusal as these forms give it: the status, the code, and what goes with them. */
interface Refused {
  status: View['status'];
  refusal: OwnRefusal;
  retryAfter?: number;
  expected?: number;
  cause?: RefusalCause;
}

/** The version a post carries, or `undefined` for anything that is not written as the form writes it. */
function versionOf(form: URLSearchParams): number | undefined {
  const expected = form.get(EXPECTED_FIELD) ?? '';
  return VERSION.test(expected) ? Number(expected) : undefined;
}

/** The submission id and the version a post names, or why it is refused. */
function readPost(
  context: ApplyContext,
  page: OwnPage,
  form: URLSearchParams,
): { submission: string; version: number } | Refused {
  const read = readFormToken(
    context.services.secrets.form,
    form.get(TOKEN_FIELD) ?? '',
    Date.now(),
  );
  const expected = versionOf(form);
  if (!read.ok) {
    if (read.reason !== 'fast' && read.reason !== 'stale') {
      return { status: 400, refusal: { code: 'token' } };
    }
    return {
      status: 400,
      refusal: { code: read.reason === 'fast' ? 'fast' : 'old' },
      ...(expected === undefined ? {} : { expected }),
    };
  }
  const { claim } = read;
  if (
    claim.application !== page.own.id ||
    claim.season !== context.season.slug ||
    claim.step !== TOKEN_STEP ||
    expected === undefined
  ) {
    return { status: 400, refusal: { code: 'token' } };
  }
  return { submission: claim.submission, version: expected };
}

/**
 * The refusal of an error of `packages/apply`, or `undefined` for one that is none. `already` is not read
 * here: it is the status page (ruling 45). What cannot be a person's doing, an input refused for its form
 * or an application that is not there, is a failure with its own status. A refusal that says the application
 * is another one now is drawn with the version it has; any other with the one the post carried.
 */
function refusalOf(
  error: unknown,
  action: OwnAction,
  page: OwnPage,
  expected: number,
): Refused | undefined {
  if (!isApplyError(error)) return undefined;
  switch (error.code) {
    case 'incomplete':
      return { status: 422, refusal: { code: 'incomplete', steps: error.steps }, expected };
    case 'form-changed':
    case 'closed':
      return { status: 409, refusal: { code: error.code }, expected };
    case 'stale':
    case 'not-editable':
      return { status: 409, refusal: { code: error.code } };
    case 'email-held':
      return { status: 409, refusal: { code: 'failed' }, cause: 'held', expected };
    case 'limit':
      // Of the two limits of a guardian's request only the one of a day ends.
      return {
        status: 429,
        refusal: { code: 'limit' },
        cause: 'guardian',
        expected,
        ...(page.own.guardian.limit === 'all' ? {} : { retryAfter: ASK_AGAIN_SECONDS }),
      };
    case 'not-found':
      // A guardian is asked for a minor's application that is sent, not decided and holds the details:
      // any other is answered as one that takes no such request.
      return action === 'ask'
        ? { status: 409, refusal: { code: 'not-editable' } }
        : { status: 404, refusal: { code: 'failed' } };
    default:
      return undefined;
  }
}

/** The ring of data keys did not load: answered 503 whatever the reason (ruling 43). */
class KeysFailed extends Error {
  constructor(cause: unknown) {
    super('The ring of data keys did not load', { cause });
    this.name = 'KeysFailed';
  }
}

/** Runs an action whose guards have passed, and gives the address of the page it ends on. */
async function run(
  context: ApplyContext,
  page: OwnPage,
  person: string,
  action: OwnAction,
  post: { submission: string; version: number },
): Promise<string> {
  const { pool, services, season, url, log } = context;
  const application = page.own.id;
  await bringAddress(pool, context.request);
  if (action === 'withdraw') {
    await asOwn(pool, person, (client) =>
      withdrawApplication(client, {
        person,
        application,
        version: post.version,
        settings: services.mail,
      }),
    );
    return statusAddress(season.slug, url, 'withdrawn');
  }
  // The ring before a transaction takes its connection, so that a load never waits for one this post holds.
  const ring = await services.ring.ring().catch((error: unknown) => {
    throw new KeysFailed(error);
  });
  if (action === 'ask') {
    // Asked here and not through `askGuardian`, which logs a refusal and answers nothing: the person who
    // asks is told of the limit, and of details without an email address.
    const asked = await withContext(pool, { system: 'guardian-consent' }, (client) =>
      requestGuardianConsent(client, ring, { person, application, settings: services.mail }),
    );
    // An email that could not be queued is read from the request's own state, on the page itself.
    return statusAddress(season.slug, url, asked === 'no-email' ? 'no-email' : 'asked');
  }
  try {
    // `already` is this same submission, posted twice: the confirmation, as the first post answers.
    await submitApplication(pool, ring, {
      person,
      application,
      version: post.version,
      submission: post.submission,
      settings: services.mail,
      log,
    });
  } catch (error) {
    if (!isApplyError(error, 'already')) throw error;
    return statusAddress(season.slug, url);
  }
  return statusAddress(season.slug, url, 'sent');
}

/**
 * Answers a post named in `OWN_ACTIONS`: the path the browser is sent to, or the view drawn again with the
 * status of its refusal. `visitor` is who the post comes from, counted under the limit per address. A
 * withdrawal without `confirm=yes` changes nothing and draws the question (ruling 46).
 */
export async function performOwn(
  context: ApplyContext,
  page: OwnPage,
  form: URLSearchParams,
  visitor: Visitor,
): Promise<Answered> {
  const log = context.log.child({ requestId: context.requestId });
  const view = page.own.status === 'draft' ? 'review' : 'status';
  const action = form.get(ACTION_FIELD);
  const confirming = action === 'withdraw' && form.get(CONFIRM_FIELD) === CONFIRMED;
  const refuse = (refused: Refused, asking = false): Answered => {
    log.info('application refused', {
      action: isOwnAction(action) ? action : 'none',
      reason: refused.cause ?? refused.refusal.code,
      status: refused.status,
    });
    return { view, ...refused, ...(asking ? { asking: 'withdraw' as const } : {}) };
  };

  if (!isOwnAction(action)) return refuse({ status: 400, refusal: { code: 'token' } });
  const { person } = context.request;
  if (person === undefined) return refuse({ status: 404, refusal: { code: 'failed' } });

  const post = readPost(context, page, form);
  // The question stays drawn when only its answer came too early or too late: the next press answers it.
  if ('refusal' in post) return refuse(post, confirming && view === 'status');
  const taken = takeApply(visitor.from, visitor.trusted, visitor.bucket);
  if (!taken.allowed) {
    return refuse({
      status: 429,
      refusal: { code: 'limit' },
      retryAfter: Math.max(1, taken.retryAfterSeconds),
      expected: post.version,
    });
  }

  if (action === 'withdraw' && !confirming) {
    if (!isWithdrawable(page.own.status)) {
      return refuse({ status: 409, refusal: { code: 'not-editable' } });
    }
    return { view: 'status', status: 200, refusal: undefined, asking: 'withdraw' };
  }

  try {
    const done = await run(context, page, person, action, post);
    log.info('application action', { action });
    return { done };
  } catch (error) {
    const refused = refusalOf(error, action, page, post.version);
    if (refused !== undefined) return refuse(refused);
    const keys = error instanceof KeysFailed;
    const status = keys ? 503 : failureStatus(error);
    log.error('application action failed', {
      action,
      status,
      work: keys ? 'keys' : 'action',
      ...failureFields(keys ? error.cause : error),
    });
    return { view, status, refusal: { code: 'failed' }, expected: post.version };
  }
}

/** Whether the person may withdraw an application of this status (decision 24). */
export function isWithdrawable(status: OwnPage['own']['status']): boolean {
  return WITHDRAWABLE.has(status);
}
