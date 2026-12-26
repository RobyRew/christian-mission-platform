/**
 * What follows "Mark paid" on the record of a person (docs/slices/P1-22.md, 3.1 "Undo"): the line that says it, with the
 * way to take it back for 30 seconds, as after an answer (answered.ts). What the line says is read from the contribution
 * itself: an address that is opened later says nothing.
 *
 * Taking it back is a change of its own, from the version that "Mark paid" left, by the same post: the state is "not
 * paid" again and the amount is what it was, since "Mark paid" sets none of its own. A press after the 30 seconds is no
 * danger: the page of the contributions offers the same change at any time.
 */
import type { ContributionRow, ContributionState } from '@platform/apply/trip/contributions';

import { amountInput } from '../trip/words.ts';

/** What `?done=` says after a contribution was marked paid here, and after that was taken back. */
export const PAID = 'paid';
export const UNPAID = 'undone';

/** The field of the form that takes it back. */
export const UNDO_FIELD = 'undo';

/** How long it can be taken back, in seconds, and the steps the line counts them in. */
const LONGEST = 30;
const STEP = 5;

/** How many seconds are left to take back that it is paid, in steps of five; undefined once there are none. */
export function paidLeft(
  contribution: ContributionRow | null,
  now: Date = new Date(),
): number | undefined {
  if (contribution?.state !== 'paid' || contribution.setBy === null) return undefined;
  const left = LONGEST - (now.getTime() - contribution.setBy.at.getTime()) / 1000;
  return left <= 0 ? undefined : Math.min(Math.ceil(left / STEP) * STEP, LONGEST);
}

/** The fields of a post that sets the state of a contribution and leaves its amount as it is. */
export function stateFields(
  contribution: ContributionRow,
  state: ContributionState,
): [name: string, value: string][] {
  const { application, version, set } = contribution;
  return [
    ['action', 'contribution.set'],
    ['application', application],
    ['state', state],
    ...(version === null ? [] : [['expected', String(version)] as [string, string]]),
    ['amount', set === null ? '' : amountInput(set)],
    ['currency', set?.currency ?? ''],
  ];
}

/**
 * Whether a refused "Mark paid" repeats one of a moment ago: the first of two quick presses made the change, and the
 * browser shows the answer to the second alone, which would be a refusal without the line and its Undo.
 */
export function paidTwice(
  contribution: ContributionRow | null,
  expected: number | null,
  now: Date = new Date(),
): boolean {
  return paidLeft(contribution, now) !== undefined && contribution?.version === (expected ?? 0) + 1;
}
