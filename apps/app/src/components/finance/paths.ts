/**
 * The addresses of the money pages (docs/slices/P3-01.md, "Routes and guards"). A page keeps `?lang=` through
 * `withQuery` of components/staff/paths.ts.
 */

/** Money, the place of a season, whose first view it is (docs/slices/P1-23.md, section 4). */
export const MONEY_PATH = '/money';

/** The money of one team of the season, opened beside the table of Money. */
export function moneyTeamPath(team: string): string {
  return `${MONEY_PATH}/teams/${encodeURIComponent(team)}`;
}

/** The budget, its lines and its allocations. */
export const BUDGET_PATH = '/admin/money/budget';

/** The cash advances of a season. */
export const ADVANCES_PATH = '/admin/money/advances';

/** The expenses of a season, a view of Money (docs/slices/P1-23.md, section 4). */
export const EXPENSES_PATH = '/money/expenses';

/** A new expense of any team or of the season's pot. */
export const NEW_EXPENSE_PATH = '/money/expenses/new';

/** The shops the field of a new expense completes from (pages/admin/complete/shops.ts). */
export const SHOPS_PATH = '/admin/complete/shops';

/** Where the forms of the expenses are posted: a post keeps the address and the guard it had. */
const EXPENSE_POSTS = '/admin/money/expenses';

/** Where a new expense is posted. */
export const NEW_EXPENSE_POST = `${EXPENSE_POSTS}/new`;

/** The kinds of expense and the ones a season does not use, beside Money (docs/slices/P1-23.md, section 5). */
export const CATEGORIES_PATH = '/money/kinds';
/** Where a kind is posted, and the address their page had, which leads on. */
export const CATEGORIES_POST = '/admin/money/categories';

/** One expense, open beside the list. */
export function expensePath(expense: string): string {
  return `${EXPENSES_PATH}/${encodeURIComponent(expense)}`;
}

/** Where what its author does to an expense is posted: send it, change it, answer a question. */
export function expensePost(expense: string): string {
  return `${EXPENSE_POSTS}/${encodeURIComponent(expense)}`;
}

/** A leader's teams and their money, in the portal. */
export const PORTAL_MONEY_PATH = '/portal/money';

/** Whether a path is of Money, at the address the place has or at the one a leader had. */
export const ofMoney = (path: string): boolean => /^(?:\/portal)?\/money(?:\/|$)/.test(path);

/** The money of one team, in the portal. */
export function teamMoneyPath(team: string): string {
  return `${PORTAL_MONEY_PATH}/${encodeURIComponent(team)}`;
}

/** A new expense of one team, in the portal. */
export function teamNewExpensePath(team: string): string {
  return `${teamMoneyPath(team)}/new`;
}

/** What the address of a new expense says when the person types it instead of photographing its receipt. */
export const TYPED_PARAMETER = 'typed';

/** What the address of a new expense says when the person gives the link of the receipt's code by hand. */
export const LINK_PARAMETER = 'link';

/** Where the first step of a new expense asks for that link (ReceiptStart.astro). */
export const LINK_ANCHOR = 'receipt-code';

/** What the address after a review's decision names: the expense it was about. */
export const DECIDED_PARAMETER = 'of';

/** One expense of a team, in the portal. */
export function teamExpensePath(team: string, expense: string): string {
  return `${teamMoneyPath(team)}/${encodeURIComponent(expense)}`;
}

/** Where a capture of a receipt is posted in the control panel (docs/slices/P3-02.md). */
export const RECEIPTS_PATH = '/admin/money/receipts';

/** Whether the reading of a capture made in the panel is still awaited (docs/slices/P3-02.md). */
export function readingPath(capture: string): string {
  return `/admin/money/captures/${capture}`;
}

/** Whether the reading of a capture made for a team in the portal is still awaited. */
export function teamReadingPath(team: string, capture: string): string {
  return `${teamMoneyPath(team)}/captures/${capture}`;
}

/** One photograph of a receipt, in the control panel. */
export function receiptPath(receipt: string): string {
  return `${RECEIPTS_PATH}/${encodeURIComponent(receipt)}`;
}

/** Where a photograph is added to an expense, in the control panel. */
export function expenseReceiptsPath(expense: string): string {
  return `${expensePost(expense)}/receipts`;
}

/** Where a capture of a receipt of a team is posted, in the portal. */
export function teamReceiptsPath(team: string): string {
  return `${teamMoneyPath(team)}/receipts`;
}

/** One photograph of a receipt of a team, in the portal. */
export function teamReceiptPath(team: string, receipt: string): string {
  return `${teamReceiptsPath(team)}/${encodeURIComponent(receipt)}`;
}

/** Where a photograph is added to an expense of a team, in the portal. */
export function teamExpenseReceiptsPath(team: string, expense: string): string {
  return `${teamExpensePath(team, expense)}/receipts`;
}
