/**
 * What the overview of a season's money says before its tables (docs/slices/P3-01.md): how much of the budget is
 * spent, and what waits, each summed over the teams and the season's pot. It adds amounts of one currency only,
 * the budget's, and counts apart the expenses with no figure in it. Pure.
 */
import type { ExpenseState } from '@platform/season/finance/expenses';
import type { Currency } from '@platform/season/finance/money';
import { type Figures, spentIn } from '@platform/season/finance/summary';

/** The expenses that count as spent: accepted, and those sent that no one has decided on yet. */
const COUNTED: readonly ExpenseState[] = ['accepted', 'submitted', 'queried'];

export interface SeasonSpending {
  acceptedMinor: number;
  /** Sent for review, or with a question open. */
  waitingMinor: number;
  /** The expenses left out of both amounts: without a rate yet, or rated in another base currency. */
  uncounted: number;
}

/** What the season spent, in `currency`: the sum of what each part of it spent (`spentIn`). */
export function seasonSpending(parts: readonly Figures[], currency: Currency): SeasonSpending {
  const sum: SeasonSpending = { acceptedMinor: 0, waitingMinor: 0, uncounted: 0 };
  for (const part of parts) {
    const { accepted, waiting } = spentIn(part, currency);
    sum.acceptedMinor += accepted;
    sum.waitingMinor += waiting;
    for (const group of part.spending) {
      if (!COUNTED.includes(group.state)) continue;
      sum.uncounted += group.base.currency === currency ? group.unrated : group.count;
    }
  }
  return sum;
}

/** How many expenses of the season are in `state`. */
export function countIn(parts: readonly Figures[], state: ExpenseState): number {
  return parts
    .flatMap((part) => part.spending)
    .filter((group) => group.state === state)
    .reduce((sum, group) => sum + group.count, 0);
}
