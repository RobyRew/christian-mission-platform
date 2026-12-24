/**
 * The guards of a post of the form (docs/slices/P1-12.md, decision 16 and ruling 43; docs/slices/P1-19.md, rule
 * 4), as one function over what the page read: no clock, no request and no database, so that their order is read
 * in one place and tested without a service.
 *
 * What comes before is held elsewhere: the origin by the middleware, the body by the page. In between, in this
 * order: the form token (its form, its signature, which binds it to this browser and account, and that it was
 * drawn for this season and this application); the honeypot; the time since the form was drawn; the limit per
 * network address. What comes after is the answers.
 */
import type { StepKey } from '@platform/apply/steps';
import type { FormClaim, readFormToken } from '@platform/apply/token';
import type { TakeResult } from '@platform/core/http/rate-limit';

/** What the token of the form names as its step, beside `review`, which the forms of the status page name. */
export const FORM_STEP: StepKey = 'about';

/** What the guards read of a post. */
export interface GuardInput {
  /** The form token as `readFormToken` read it, at the moment of the post. */
  token: ReturnType<typeof readFormToken>;
  /** What the token of this form names in the place of the season: its slug, or the page of coming back. */
  season: string;
  /** The person's application for that season; none for someone who has none, or whom nobody knows yet. */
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
 * What the guards say of a post. `honeypot` is answered as the post it looks like is, so that what filled the
 * field learns nothing; every other refusal draws the form again with its status and its sentence.
 */
export type GuardResult =
  | { pass: true; claim: FormClaim }
  | { pass: false; reason: 'token' | 'fast' | 'old'; status: 400 }
  | { pass: false; reason: 'honeypot' }
  | { pass: false; reason: 'limit'; status: 429; retryAfter: number };

/**
 * Whether a token read in full was drawn for this form. One without an application is let through while the
 * person has one: it is the form of someone new, whose address turned out to be a person's who has applied.
 */
function isOfThisForm(claim: FormClaim, input: GuardInput): boolean {
  if (claim.season !== input.season || claim.step !== FORM_STEP) return false;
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
    return { pass: false, reason: 'honeypot' };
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
