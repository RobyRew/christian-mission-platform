/**
 * What the overview of a season's money says before its tables (docs/slices/P3-01.md): how much of the budget is
 * spent, what waits for a reviewer and what waits for an answer, each summed over the teams and the season's pot.
 * It adds amounts of one currency only, the budget's, and counts apart the expenses with no figure in it. Pure.
 */
import type { ExpenseState } from '@platform/season/finance/expenses';
import type { Currency } from '@platform/season/finance/money';
import { type Figures, shareOf } from '@platform/season/finance/summary';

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

/** What became of a season's budget, in its currency: four parts that follow one another, and what is left of it. */
export interface BudgetParts {
  /** The budget less what is accepted and what is to review; below zero when more was spent. */
  leftMinor: number;
  acceptedMinor: number;
  /** Sent and not decided on, a question about it open or not. */
  reviewMinor: number;
  /** The cash the leaders carry: money that is left, and no longer in the season's hands. */
  carriedMinor: number;
  /** What is left and was handed to nobody. */
  restMinor: number;
}

export function budgetParts(
  totalMinor: number,
  spending: SeasonSpending,
  carriedMinor: number,
): BudgetParts {
  const reviewMinor = spending.submittedMinor + spending.queriedMinor;
  const leftMinor = totalMinor - spending.acceptedMinor - reviewMinor;
  return {
    leftMinor,
    acceptedMinor: spending.acceptedMinor,
    reviewMinor,
    carriedMinor,
    restMinor: Math.max(0, leftMinor - carriedMinor),
  };
}

/** What one team, or the pot, has left of its sum: none without a sum, or while an expense has no rate. */
export function leftIn(figures: Figures, currency: Currency): number | undefined {
  const share = shareOf(figures, currency);
  return share !== undefined && 'totalMinor' in share
    ? share.totalMinor - share.spentMinor
    : undefined;
}

/** The sum the teams were given, when it is the same for each that has one. */
export function sameShare(teams: readonly Figures[]): number | undefined {
  const sums = teams.flatMap((each) =>
    each.allocationMinor === null ? [] : [each.allocationMinor],
  );
  const [first] = sums;
  return sums.length > 1 && sums.every((sum) => sum === first) ? first : undefined;
}

/** How many expenses of the season are in `state`. */
export function countIn(parts: readonly Figures[], state: ExpenseState): number {
  return parts
    .flatMap((part) => part.spending)
    .filter((group) => group.state === state)
    .reduce((sum, group) => sum + group.count, 0);
}
