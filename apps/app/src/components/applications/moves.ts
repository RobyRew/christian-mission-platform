/**
 * The moves a form offers for an application (docs/slices/P1-13.md, decisions 9, 11, 13 and 28): those of
 * `STAFF_MOVES` from its status, without "Accept" for a minor whose guardian's consent is missing, and none
 * for one's own application or in an archived season. The next step of the process is the screen's primary
 * button: the start of the review while `submitted`, the acceptance while `in_review` or `waitlisted` when it
 * may be accepted.
 */
import { STAFF_MOVES } from '@platform/apply/staff/decide';
import type { Status } from '@platform/apply/staff/view';

/** What the moves of an application depend on. */
export interface MoveFacts {
  status: Status;
  own: boolean;
  archived: boolean;
  consentMissing: boolean;
}

/** The statuses the application may be moved to from a form, in the order of `STAFF_MOVES`. */
export function movesOf(facts: MoveFacts): Status[] {
  if (facts.own || facts.archived) return [];
  return STAFF_MOVES[facts.status].filter((to) => !(to === 'accepted' && facts.consentMissing));
}

/** The move that is the next step of the process, when there is one among `moves`. */
export function nextMove(status: Status, moves: readonly Status[]): Status | undefined {
  if (status === 'submitted' && moves.includes('in_review')) return 'in_review';
  if ((status === 'in_review' || status === 'waitlisted') && moves.includes('accepted')) {
    return 'accepted';
  }
  return undefined;
}
