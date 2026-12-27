/**
 * The contributions of a season as their view draws them (docs/slices/P1-22.md, 3.6; docs/slices/P1-23.md, section 4):
 * the four groups of the chips, what came and what is still to come in each currency, the regions there are to narrow
 * to, and whom one press reminds. Nothing here reads or writes.
 */
import type { LastReminder } from '@platform/apply/staff/remind';
import {
  type ContributionRow,
  type ContributionState,
  filterContributions,
  NO_REGION,
} from '@platform/apply/trip/contributions';

import { owes } from '../../applications/people.ts';

export interface Groups {
  /** Of whom a sum is asked that has not come. */
  pending: ContributionRow[];
  paid: ContributionRow[];
  scholarship: ContributionRow[];
  waived: ContributionRow[];
  /** Of whom no sum is asked: they are said apart and are not among those who still have to pay. */
  wish: ContributionRow[];
}

/** The one marked last first. */
const lastFirst = (one: ContributionRow, other: ContributionRow): number =>
  (other.setBy?.at.getTime() ?? 0) - (one.setBy?.at.getTime() ?? 0);

export function groupsOf(rows: readonly ContributionRow[]): Groups {
  const of = (state: ContributionState): ContributionRow[] =>
    rows.filter((row) => row.state === state);
  const pending = of('pending');
  return {
    pending: pending.filter(owes),
    wish: pending.filter((row) => !owes(row)),
    paid: of('paid').sort(lastFirst),
    scholarship: of('scholarship').sort(lastFirst),
    waived: of('waived').sort(lastFirst),
  };
}

/** What came and what is still to come in one currency; two currencies are never added. */
export interface CurrencySum {
  currency: string;
  toComeMinor: number;
  cameMinor: number;
  /** How many people it came from. */
  from: number;
}

export function sumsOf({ pending, paid }: Pick<Groups, 'pending' | 'paid'>): CurrencySum[] {
  const sums = new Map<string, CurrencySum>();
  const add = (row: ContributionRow, came: boolean): void => {
    if (row.expected === null || row.expected.amountMinor === 0) return;
    const { currency, amountMinor } = row.expected;
    const sum = sums.get(currency) ?? { currency, toComeMinor: 0, cameMinor: 0, from: 0 };
    if (came) {
      sum.cameMinor += amountMinor;
      sum.from += 1;
    } else sum.toComeMinor += amountMinor;
    sums.set(currency, sum);
  };
  for (const row of pending) add(row, false);
  for (const row of paid) add(row, true);
  return [...sums.values()].sort((one, other) => one.currency.localeCompare(other.currency));
}

/** The regions the season's people are of, and whether some are of none; a list is narrowed only among two or more. */
export function regionsAmong(rows: readonly ContributionRow[]): string[] {
  const ids = new Set(rows.map(({ region }) => region ?? NO_REGION));
  return [...ids];
}

export const inRegion = (
  rows: readonly ContributionRow[],
  region: string | undefined,
): ContributionRow[] => filterContributions(rows, { region });

/** When each application was last reminded of the contribution, by its id. */
export function remindedOn(reminders: readonly LastReminder[]): Map<string, Date> {
  const last = new Map<string, Date>();
  for (const { application, at } of reminders) {
    const known = last.get(application);
    if (known === undefined || known < at) last.set(application, at);
  }
  return last;
}

/**
 * Whom one press reminds of `rows`, as many as one post takes: whoever was never reminded first, then the longest ago.
 * Whoever got one since `today` began is left for tomorrow, since a day holds one email for a person.
 */
export function toRemind(
  rows: readonly ContributionRow[],
  reminded: ReadonlyMap<string, Date>,
  most: number,
  isToday: (at: Date) => boolean,
): string[] {
  return rows
    .map(({ application }) => ({ application, at: reminded.get(application) }))
    .filter(({ at }) => at === undefined || !isToday(at))
    .sort((one, other) => (one.at?.getTime() ?? 0) - (other.at?.getTime() ?? 0))
    .slice(0, most)
    .map(({ application }) => application);
}
