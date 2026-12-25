/**
 * The moves a form offers for an application (docs/slices/P1-13.md, decisions 9, 11, 13 and 28): those of
 * `STAFF_MOVES` from its status, without "Accept" for a minor whose guardian's consent is missing, and none
 * for one's own application or in an archived season.
 *
 * On the record they stand in two places (docs/slices/P1-22.md, 3.1 and 3.4). The answers of an application that
 * waits for one (`answersOf`) are the buttons of the strip at its foot, a sent one's as well as those of one that
 * is being read. What is rare is behind the three dots (`rareMovesOf`): that it is being read, that its applicant
 * withdraws, and the reopening of one that was answered.
 *
 * What ends an application (a decline, a withdrawal) and a change of several at once are asked about before they
 * are made (decision 28). The email of a decision leaves 30 seconds later, and whoever made it can take it back
 * for as long (`undoStatus`); from the list, where no line offers that, a change stays asked about all the same.
 * So is the reopening of an accepted one, which takes its person out of their team; its status is read by
 * `askChange` (actions.ts).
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

/** The answers an application waits for, in the order of the strip: refusing first, accepting last. */
export const ANSWERS = ['declined', 'waitlisted', 'accepted'] as const satisfies readonly Status[];
export type AnswerStatus = (typeof ANSWERS)[number];

/** Whether an application in this status waits for an answer: sent, being read, or on the waiting list. */
export function waits(status: Status): boolean {
  return status === 'submitted' || status === 'in_review' || status === 'waitlisted';
}

/** Whether a move answers the application; after one the next that waits is opened. */
export function answers(to: Status): to is AnswerStatus {
  return (ANSWERS as readonly Status[]).includes(to);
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

/** The answers the strip offers, in its order; none when nothing waits for one. */
export function answersOf(facts: MoveFacts): AnswerStatus[] {
  const moves = movesOf(facts);
  return waits(facts.status) ? ANSWERS.filter((to) => moves.includes(to)) : [];
}

/** The moves that are no answer: what stands behind the three dots of the record. */
export function rareMovesOf(facts: MoveFacts): Status[] {
  const given: readonly Status[] = answersOf(facts);
  return movesOf(facts).filter((to) => !given.includes(to));
}
