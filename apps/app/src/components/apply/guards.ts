/**
 * The guards of a post of a step (docs/slices/P1-12.md, decision 16 and ruling 43), as one function over
 * what the page read: no clock, no request and no database, so that their order is read in one place and
 * tested without a service.
 *
 * What comes before is held elsewhere: the session and the origin by the middleware, the body by `readForm`.
 * What comes after is the fields, which `checkStep` and `saveStep` hold. In between, in this order: the form
 * token (its form, its signature, and that it was drawn for this season, this person's application and a
 * step that is posted); the honeypot; the time since the step was drawn; the limit per network address.
 */
import type { FormClaim, readFormToken } from '@platform/apply/token';
import type { TakeResult } from '@platform/core/http/rate-limit';
import type { StepKey } from '@platform/apply/steps';

/** What a step's form may ask for (ruling 43): each saves what was posted, then leads elsewhere. */
export const STEP_ACTIONS = ['next', 'back', 'leave'] as const;
export type StepAction = (typeof STEP_ACTIONS)[number];

export function isStepAction(value: unknown): value is StepAction {
  return typeof value === 'string' && (STEP_ACTIONS as readonly string[]).includes(value);
}

/** What the guards read of a post. */
export interface GuardInput {
  /** The form token as `readFormToken` read it, at the moment of the post. */
  token: ReturnType<typeof readFormToken>;
  /** The slug of the season in the address. */
  season: string;
  /** The person's application for that season; none before the first save. */
  application: string | undefined;
  /** What the field a person leaves empty holds. */
  honeypot: string;
  /**
   * Takes one token of the limit per network address. Called once at most: for a post that filled the
   * honeypot, whose hit is counted whatever the limit answers, and for one that passed every guard before.
   */
  take: () => TakeResult;
}

/**
 * What the guards say of a post. `honeypot` is answered as a save is, so that what filled the field learns
 * nothing; every other refusal draws the step again with its status and its sentence.
 */
export type GuardResult =
  | { pass: true; claim: FormClaim }
  | { pass: false; reason: 'token' | 'fast' | 'old'; status: 400 }
  | { pass: false; reason: 'honeypot'; status: 303 }
  | { pass: false; reason: 'limit'; status: 429; retryAfter: number };

/** The review posts its own actions (`OWN_ACTIONS`), so its token opens no step. */
const NOT_POSTED: StepKey = 'review';

/**
 * Whether a token read in full was drawn for this form. A token without an application is let through while
 * the person has one: it is the first step drawn twice, on two devices or pressed twice, and the save
 * answers it with the draft as it is.
 */
function isOfThisForm(claim: FormClaim, input: GuardInput): boolean {
  if (claim.season !== input.season || claim.step === NOT_POSTED) return false;
  return claim.application === undefined || claim.application === input.application;
}

export function guardPost(input: GuardInput): GuardResult {
  const { token } = input;
  const unread = !token.ok && (token.reason === 'form' || token.reason === 'signature');
  if (unread || (token.ok && !isOfThisForm(token.claim, input))) {
    return { pass: false, reason: 'token', status: 400 };
  }
  if (input.honeypot !== '') {
    input.take();
    return { pass: false, reason: 'honeypot', status: 303 };
  }
  if (!token.ok) {
    return { pass: false, reason: token.reason === 'fast' ? 'fast' : 'old', status: 400 };
  }
  const taken = input.take();
  if (!taken.allowed) {
    return {
      pass: false,
      reason: 'limit',
      status: 429,
      retryAfter: Math.max(1, taken.retryAfterSeconds),
    };
  }
  return { pass: true, claim: token.claim };
}
