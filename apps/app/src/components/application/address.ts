/**
 * The address of a person who applies (docs/slices/P1-12.md, part 3, ruling 70): the one their session says is
 * verified, at every post that changes their application. The address kept is the one the next email goes to,
 * and an account whose email was changed at the provider would otherwise be written to at the old one.
 */
import { claimPerson } from '@platform/apply/person';
import type pg from 'pg';

import type { ApplicantVisit } from '../../applicant.ts';

/**
 * Makes the session's verified address the person's own, with nothing written when it is already. An address
 * another person holds verified is refused as `email-held`, an `ApplyError`. The holder of a pass, and a session
 * without a verified address, act by the address a code proved (docs/slices/P1-19.md, rule 6): nothing is brought.
 */
export async function bringAddress(
  pool: pg.Pool,
  request: Pick<ApplicantVisit, 'session' | 'locale'>,
): Promise<void> {
  const { session, locale } = request;
  if (session?.verifiedEmail === undefined) return;
  await claimPerson(pool, { sub: session.sub, email: session.verifiedEmail, locale });
}
