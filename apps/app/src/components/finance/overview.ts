/**
 * What the overview of a season's money says before its tables (docs/slices/P3-01.md): how much of the budget is
 * spent, what waits for a reviewer and what waits for an answer, each summed over the teams and the season's pot.
 * It adds amounts of one currency only, the budget's, and counts apart the expenses with no figure in it. Pure.
 */
import type { ExpenseState } from '@platform/season/finance/expenses';
import type { Currency } from '@platform/season/finance/money';
import type { Figures } from '@platform/season/finance/summary';

/** The expenses that count as spent: accepted, and those sent that no one has decided on yet. */
const COUNTED: readonly ExpenseState[] = ['accepted', 'submitted', 'queried'];

export interface SeasonSpending {
  acceptedMinor: number;
  /** Sent, and waiting for a reviewer. */
  submittedMinor: number;
  /** With a question open, and waiting for the author. */
  queriedMinor: number;
  /** The expenses left out of both amounts: without a rate yet, or rated in another base currency. */
  uncounted: number;
}

/** What the season spent, in `currency`: the sum of what each part of it spent, by state. */
export function seasonSpending(parts: readonly Figures[], currency: Currency): SeasonSpending {
  const sum: SeasonSpending = {
    acceptedMinor: 0,
    submittedMinor: 0,
    queriedMinor: 0,
    uncounted: 0,
  };
  for (const { state, base, unrated, count } of parts.flatMap((part) => part.spending)) {
    if (!COUNTED.includes(state)) continue;
    if (base.currency !== currency) {
      sum.uncounted += count;
      continue;
    }
    sum.uncounted += unrated;
    if (state === 'accepted') sum.acceptedMinor += base.amountMinor;
    else if (state === 'submitted') sum.submittedMinor += base.amountMinor;
    else sum.queriedMinor += base.amountMinor;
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
