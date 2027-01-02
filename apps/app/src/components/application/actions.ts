/**
 * The posts on what was sent (docs/slices/P1-12.md, part 3, rulings 46 and 47): `withdraw` and `ask` from the
 * status page, and `travel`, the travel details of somebody who was accepted (docs/slices/P1-22.md, 3.10). Each form
 * carries three hidden fields: `action`, `token` and `expected`, the version of the application it was drawn from.
 *
 * The guards, in the order of decision 16: the form token (of this application, this season and the review,
 * drawn at least 2 seconds and at most 24 hours ago), then the limit per network address. The session or the pass,
 * the origin and the body were held before (the middleware and the page). The application and the person come
 * from the request's own reading and never from the post.
 *
 * Before the action the person's verified address is brought to the session's (ruling 70).
 *
 * A refusal draws the status page again, with its sentence and with the version the post carried (ruling 69): when
 * another device saved in between, the next press is refused as stale, and not taken for answers the person has not
 * seen. A token that is not one of this account and application says nothing of what was seen, so the view is drawn as
 * it is now (ruling 68).
 *
 * A refusal is logged by its code, a failure by its name and code, and no line carries more than the action, the reason
 * and the request's id: what is typed, the travel details alone, stands in none. A post of those that was refused or
 * failed is drawn again with what was typed, but for one of another account or browser, and for details that changed
 * meanwhile, which are drawn as they are now.
 *
 * The travel details are saved for the application the page is of and no other: `saveTravel` looks for the accepted
 * application of the person who acts, by the season of the address. Whoever is here with the code of an email is that
 * person for a day and holds no permission, so this is the only post of a trip they reach.
 */
import { WITHDRAWABLE, withdrawApplication } from '@platform/apply/application';
import { isApplyError } from '@platform/apply/errors';
import { requestGuardianConsent } from '@platform/apply/guardian';
import { issueFormToken, readFormToken } from '@platform/apply/token';
import { TripError } from '@platform/apply/trip/errors';
import { readTravel, saveTravel } from '@platform/apply/trip/travel';
import type { LimitContext, TrustedProxies } from '@platform/core/http/client-address';
import type { TakeResult, TokenBucket } from '@platform/core/http/rate-limit';
import { withContext } from '@platform/db/context';

import { asOwn, submissionId } from '../../applicant.ts';
import { failureFields } from '../../database.ts';
import { takeApply } from '../../limit.ts';
import type { Values } from '../staff/form.ts';
import { travelFieldsOf, travelValuesOf } from '../trip/actions.ts';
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
/** The version of the travel details a form was drawn from, empty for the first ones. */
export const TRAVEL_FIELD = 'travelVersion';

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
  /** What the page took already, before it read the body: no second token is taken for the same post. */
  taken?: TakeResult;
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
 * What a refusal is of, when its code does not say it: an address another person holds (`held`), the limits of asking a
 * guardian (`guardian`) and not the one of the network address, other details of a guardian after a no (`declined`), or
 * fields of the travel details (`travel`).
 */
export type RefusalCause = 'held' | 'guardian' | 'declined' | 'travel';

/**
 * The travel details drawn again after a post: as they were typed, with the version they were drawn from and the fields at
 * fault, or as they are saved when nothing was `typed`.
 */
export interface TravelAgain {
  typed?: { values: Values; version: number | null };
  faults: readonly string[];
}

/** A view drawn again after a post, with what its two components read beside the contract. */
export interface DrawnAgain extends View {
  /** The version the refused post carried, which the form drawn again carries on (ruling 69). */
  expected?: number;
  cause?: RefusalCause;
  /** The travel details of a post that was refused, which are drawn open. */
  travel?: TravelAgain;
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
  travel?: TravelAgain;
}

/** The version a post carries, or `undefined` for anything that is not written as the form writes it. */
function versionOf(form: URLSearchParams): number | undefined {
  const expected = form.get(EXPECTED_FIELD) ?? '';
  return VERSION.test(expected) ? Number(expected) : undefined;
}

/** The version of the travel details a post was drawn from; null for the first ones, and for a text that is none. */
function travelVersionOf(form: URLSearchParams): number | null {
  const text = form.get(TRAVEL_FIELD) ?? '';
  return VERSION.test(text) && text !== '0' ? Number(text) : null;
}

/** What a post of the travel details is drawn again with. */
function typedTravel(form: URLSearchParams, faults: readonly string[] = []): TravelAgain {
  return { typed: { values: travelValuesOf(form), version: travelVersionOf(form) }, faults };
}

/** The version a post names, or why it is refused. */
function readPost(
  context: ApplyContext,
  page: OwnPage,
  form: URLSearchParams,
): { version: number } | Refused {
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
  return { version: expected };
}

/**
 * The refusal of an error of `packages/apply`, or `undefined` for one that is none. What cannot be a person's doing, an input refused for its form
 * or an application that is not there, is a failure with its own status. A refusal that says the application
 * is another one now is drawn with the version it has; any other with the one the post carried.
 */
function refusalOf(
  error: unknown,
  action: OwnAction,
  page: OwnPage,
  expected: number,
  form: URLSearchParams,
): Refused | undefined {
  if (error instanceof TripError) return travelRefusal(error, expected, form);
  if (!isApplyError(error)) return undefined;
  switch (error.code) {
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
    case 'declined':
      return { status: 409, refusal: { code: 'not-editable' }, cause: 'declined', expected };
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

/**
 * The refusal of a post of the travel details. With fields at fault they are drawn again as they were typed. Details that
 * changed meanwhile are drawn as they are now, open: the form carries the version of what it shows, so the fields of
 * this post beside it would write over details nobody has seen, on the next press. A press repeated at once ends here
 * too, and shows what the first one saved. A season in mission takes none any more.
 */
function travelRefusal(error: TripError, expected: number, form: URLSearchParams): Refused {
  switch (error.code) {
    case 'invalid': {
      const travel = typedTravel(form, error.fields);
      return { status: 422, refusal: { code: 'failed' }, cause: 'travel', expected, travel };
    }
    case 'stale':
      return { status: 409, refusal: { code: 'stale' }, expected, travel: { faults: [] } };
    case 'closed':
    case 'archived':
    case 'not_accepted':
      return { status: 409, refusal: { code: 'not-editable' }, expected };
    default:
      return { status: 404, refusal: { code: 'failed' }, expected };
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
  post: { version: number },
  form: URLSearchParams,
): Promise<string> {
  const { pool, services, season, url } = context;
  const application = page.own.id;
  if (action === 'travel') {
    // Nothing is sent to an address here, so none is brought: the details are the person's own row and no more.
    const values = readTravel(travelFieldsOf(form));
    await asOwn(pool, person, (client) =>
      saveTravel(client, person, { slug: season.slug, expected: travelVersionOf(form), values }),
    );
    return statusAddress(season.slug, url, 'travel');
  }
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
  // Asked here and not through `askGuardian`, which logs a refusal and answers nothing: the person who asks is
  // told of the limit, of a no to other details, and of details without an email address of the guardian's own.
  const asked = await withContext(pool, { system: 'guardian-consent' }, (client) =>
    requestGuardianConsent(client, ring, { person, application, settings: services.mail }),
  );
  // An email that could not be queued is read from the request's own state, on the page itself.
  return statusAddress(season.slug, url, asked === 'no-email' ? 'no-email' : 'asked');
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
  const action = form.get(ACTION_FIELD);
  const confirming = action === 'withdraw' && form.get(CONFIRM_FIELD) === CONFIRMED;
  const refuse = (refused: Refused, asking = false): Answered => {
    log.info('application refused', {
      action: isOwnAction(action) ? action : 'none',
      reason: refused.cause ?? refused.refusal.code,
      status: refused.status,
    });
    return { view: 'status', ...refused, ...(asking ? { asking: 'withdraw' as const } : {}) };
  };

  if (!isOwnAction(action)) return refuse({ status: 400, refusal: { code: 'token' } });
  const { person } = context.request;
  if (person === undefined) return refuse({ status: 404, refusal: { code: 'failed' } });

  const post = readPost(context, page, form);
  const typed = action === 'travel' ? { travel: typedTravel(form) } : {};
  // The question stays drawn when only its answer came too early or too late: the next press answers it. What was typed
  // stands there again for the same reason, and never what the form of somebody else held.
  if ('refusal' in post) {
    return refuse(post.refusal.code === 'token' ? post : { ...post, ...typed }, confirming);
  }
  const taken = visitor.taken ?? takeApply(visitor.from, visitor.trusted, visitor.bucket);
  if (!taken.allowed) {
    return refuse({
      status: 429,
      refusal: { code: 'limit' },
      retryAfter: Math.max(1, taken.retryAfterSeconds),
      expected: post.version,
      ...typed,
    });
  }

  if (action === 'withdraw' && !confirming) {
    if (!isWithdrawable(page.own.status)) {
      return refuse({ status: 409, refusal: { code: 'not-editable' } });
    }
    return { view: 'status', status: 200, refusal: undefined, asking: 'withdraw' };
  }

  try {
    const done = await run(context, page, person, action, post, form);
    log.info('application action', { action });
    return { done };
  } catch (error) {
    const refused = refusalOf(error, action, page, post.version, form);
    if (refused !== undefined) return refuse(refused);
    const keys = error instanceof KeysFailed;
    const status = keys ? 503 : failureStatus(error);
    log.error('application action failed', {
      action,
      status,
      work: keys ? 'keys' : 'action',
      ...failureFields(keys ? error.cause : error),
    });
    return {
      view: 'status',
      status,
      refusal: { code: 'failed' },
      expected: post.version,
      ...typed,
    };
  }
}

/** Whether the person may withdraw an application of this status (decision 24). */
export function isWithdrawable(status: OwnPage['own']['status']): boolean {
  return WITHDRAWABLE.has(status);
}
