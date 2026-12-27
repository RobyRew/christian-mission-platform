/**
 * By which permission a person reads the expenses, and at which address they have them (docs/slices/P1-22.md, section 4).
 *
 * The expenses are a view of Money, behind `money.view`. Whoever reviews them may see less money than they review, or
 * none: a Treasurer and a Coordinator hand over the review alone (docs/slices/P2-11.md), and a role made in the role
 * editor may hold it alone. They read what the review opens to them (`expense_visible` of migration 0048), and without
 * `money.view` they have the same page at the address the review had, which leads everybody else on. The plan is the
 * same case: a Coordinator hands over `budgets.set` alone, and whoever sees no season's money has the plan at the address
 * the budget had.
 */
import { type Actor, authorize, contextsFor, isPlain } from '@platform/core/access/authorize';
import { ORGANISATION, type Target } from '@platform/core/access/scopes';
import type pg from 'pg';

import { sees } from '../../panel/nav.ts';
import { asStaff, asStaffHolding } from '../../staff.ts';
import { REVIEW_PATH, reviewPath } from './closing/paths.ts';
import { BUDGET_PATH, EXPENSES_PATH, expensePath, MONEY_PATH } from './paths.ts';

/** The permission the expenses are read by. */
export type ExpenseReach = 'money.view' | 'expenses.review';

/** The ways the actor reviews the expenses of the organisation, which are the ways `asStaffHolding` takes. */
const reviewsOf = (actor: Actor) =>
  contextsFor(actor, 'expenses.review').filter(({ permissions }) =>
    permissions.includes('expenses.review'),
  );

/**
 * What the list of a season is read by: the money, the review, or both when neither opens all of the other. A review
 * held plainly opens every expense; one of what a Treasurer entered leaves out the rest of a leader's own team.
 */
export function reachesOf(actor: Actor): readonly ExpenseReach[] {
  if (isPlain(authorize(actor, 'money.view', ORGANISATION))) return ['money.view'];
  const reviews = reviewsOf(actor);
  if (reviews.length === 0) return ['money.view'];
  const all = reviews.some(({ conditions }) => conditions.length === 0);
  return all || !sees(actor, EXPENSES_PATH, {})
    ? ['expenses.review']
    : ['money.view', 'expenses.review'];
}

/** What is told of the expenses of `target` is read by: the money where the actor sees it, else the review. */
export function reachOf(actor: Actor, target: Target): ExpenseReach {
  return isPlain(authorize(actor, 'money.view', target))
    ? 'money.view'
    : (reachesOf(actor).at(-1) ?? 'money.view');
}

/** Runs `work` in one transaction acting for `actor` by `reach`. */
export function asExpenseReader<T>(
  pool: pg.Pool,
  actor: Actor,
  reach: ExpenseReach,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  return reach === 'money.view'
    ? asStaff(pool, actor, reach, work)
    : asStaffHolding(pool, actor, reach, ['entered_by_treasurer'], work);
}

/** The addresses of the list and of one expense of it. */
export interface ExpensesHome {
  list: string;
  of: (expense: string) => string;
}

const IN_MONEY: ExpensesHome = { list: EXPENSES_PATH, of: expensePath };
const IN_REVIEW: ExpensesHome = { list: REVIEW_PATH, of: reviewPath };

/** Where the actor has the expenses; every link to one that a reviewer may follow is written from here. */
export function expensesHome(actor: Actor): ExpensesHome {
  return sees(actor, EXPENSES_PATH, {}) || !sees(actor, REVIEW_PATH, {}) ? IN_MONEY : IN_REVIEW;
}

/** Whether the actor sees the money of `season`, and not only that of a team they lead there. */
export function seesSeasonMoney(actor: Actor, season: string): boolean {
  return isPlain(authorize(actor, 'money.view', { season }));
}

/** Where the actor has the plan of `season`: in Money, or at the address the budget had, which draws it alone. */
export function planHome(actor: Actor, season: string): string {
  return seesSeasonMoney(actor, season) ? MONEY_PATH : BUDGET_PATH;
}
