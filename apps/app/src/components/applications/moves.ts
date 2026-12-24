/**
 * The moves a form offers for an application (docs/slices/P1-13.md, decisions 9, 11, 13 and 28): those of
 * `STAFF_MOVES` from its status, without "Accept" for a minor whose guardian's consent is missing, and none
 * for one's own application or in an archived season. The next step of the process is the screen's primary
 * button: the start of the review while `submitted`, the acceptance while `in_review` or `waitlisted` when it
 * may be accepted.
 *
 * What ends an application (a decline, a withdrawal) and a change of several at once are asked about before they
 * are made (decision 28): their email goes out at once and cannot be called back. So is the reopening of an
 * accepted one, which takes its person out of their team; its status is read by `askChange` (actions.ts).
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

/** Whether a move ends the application: the email it sends says so. */
export function leaves(to: Status): boolean {
  return to === 'declined' || to === 'withdrawn';
}

/** Whether a change is asked about whatever it changes: one that ends an application, or one of several. */
export function asksFirst(change: { to: Status; rows: number }): boolean {
  return leaves(change.to) || change.rows > 1;
}

/**
 * The statuses the application may be moved to from a form, in the order of `STAFF_MOVES`, those that end it
 * last.
 */
export function movesOf(facts: MoveFacts): Status[] {
  if (facts.own || facts.archived) return [];
  const moves = STAFF_MOVES[facts.status].filter(
    (to) => !(to === 'accepted' && facts.consentMissing),
  );
  return [...moves.filter((to) => !leaves(to)), ...moves.filter(leaves)];
}

/** The move that is the next step of the process, when there is one among `moves`. */
export function nextMove(status: Status, moves: readonly Status[]): Status | undefined {
  if (status === 'submitted' && moves.includes('in_review')) return 'in_review';
  if ((status === 'in_review' || status === 'waitlisted') && moves.includes('accepted')) {
    return 'accepted';
  }
  return undefined;
}
