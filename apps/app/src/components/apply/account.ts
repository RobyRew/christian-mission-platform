/**
 * The account of someone who applied with a code (docs/slices/P1-19.md, "The flow", point 6, and rule 8): what
 * the page of what was sent and `/applications` offer, and the tie itself. It needs a browser that holds both the
 * pass and a fresh sign-in; `applicant_pass_tie` decides the rest, and refuses a person who has an account and an
 * account that is another person's with records.
 */
import { IDENTITY_PATHS } from '@platform/core/identity';
import { type Tied, tieAccount } from '@platform/apply/pass';
import { issueFormToken } from '@platform/apply/token';
import type pg from 'pg';

import { type ApplicantVisit, type ApplyServices, submissionId } from '../../applicant.ts';
import type { Session } from '../../guard.ts';
import { APPLICATIONS_PATH } from '../application/paths.ts';
import { withQuery } from '../staff/paths.ts';

import { FORM_STEP } from './guards.ts';
import { hasAccount } from './load.ts';
import type { AccountPart } from './one.ts';

/** How long after a sign-in an account may be tied, in milliseconds: the press follows the sign-in. */
export const FRESH_SIGN_IN_MS = 900_000;

/** What the tokens of `/applications` name in the place of a season. */
export const PLACE = 'applications';

/**
 * The token of a form posted to `/applications`, from that page or from the page of an application, which offers
 * the tie as well: one drawn for a season is refused there.
 */
export function placeToken(services: Pick<ApplyServices, 'secrets'>): string {
  return issueFormToken(services.secrets.form, {
    season: PLACE,
    step: FORM_STEP,
    at: Date.now(),
    submission: submissionId(),
  });
}

function isFresh(session: Session, now: number): boolean {
  return now - session.signedInAt <= FRESH_SIGN_IN_MS;
}

/** What is offered to the holder of a pass whose person has no account; nothing to anyone else. */
export async function accountPart(
  pool: pg.Pool,
  request: Pick<ApplicantVisit, 'session' | 'pass'>,
  url: URL,
  now: number = Date.now(),
): Promise<AccountPart> {
  const { session, pass } = request;
  if (pass === undefined || (await hasAccount(pool, pass))) return { state: 'none' };
  if (session !== undefined && isFresh(session, now)) {
    return { state: 'tie', handle: session.handle };
  }
  // The sign-in leads back to the page of the applications, which then holds both.
  const back = withQuery(APPLICATIONS_PATH, url);
  return { state: 'open', href: `${IDENTITY_PATHS.signIn}?returnTo=${encodeURIComponent(back)}` };
}

/** Ties the person of the pass to the session's account; `closed` without both, or for an old sign-in. */
export async function tie(
  pool: pg.Pool,
  a: { token: string | undefined; session: Session | undefined; now?: number },
): Promise<Tied> {
  const { token, session, now = Date.now() } = a;
  if (token === undefined || session === undefined || !isFresh(session, now)) return 'closed';
  return tieAccount(pool, { pass: token, sub: session.sub });
}
