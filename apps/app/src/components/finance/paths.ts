/**
 * The addresses of the money pages (docs/slices/P3-01.md, "Routes and guards"). A page keeps `?lang=` through
 * `withQuery` of components/staff/paths.ts.
 */

/** Budget against spending of a season, in the control panel. */
export const MONEY_PATH = '/admin/money';

/** The budget, its lines and its allocations. */
export const BUDGET_PATH = '/admin/money/budget';

/** The cash advances of a season. */
export const ADVANCES_PATH = '/admin/money/advances';

/** The expenses of a season. */
export const EXPENSES_PATH = '/admin/money/expenses';

/** A new expense of any team or of the season's pot. */
export const NEW_EXPENSE_PATH = '/admin/money/expenses/new';

/** The expense categories and the ones a season hides. */
export const CATEGORIES_PATH = '/admin/money/categories';

/** One expense, in the control panel. */
export function expensePath(expense: string): string {
  return `${EXPENSES_PATH}/${encodeURIComponent(expense)}`;
}

/** A leader's teams and their money, in the portal. */
export const PORTAL_MONEY_PATH = '/portal/money';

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
  return `${expensePath(expense)}/receipts`;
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
