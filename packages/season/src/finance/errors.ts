/**
 * The refusals of a season's money (docs/slices/P3-01.md). A message names its code and fields, never a value
 * a person typed.
 *
 * - `not_found`: no such season, team, budget, category, advance or expense within reach.
 * - `invalid`: the input does not pass; `fields` says which.
 * - `stale`: the row changed since the caller read it.
 * - `taken`: a category of that name, or an allocation of that team, exists already.
 * - `archived`: the money of an archived season does not change.
 * - `over_budget`: the allocations would pass the budget, and no reason was given.
 * - `under_budget`: the total would fall below the allocations, and no reason was given.
 * - `currency_fixed`: the budget's currency does not change once something is allocated or lined.
 * - `not_leader`: an advance goes to a leader of its team.
 * - `untold`: an advance goes to a leader whose team is open to them (docs/slices/P1-24.md, 2.3).
 * - `self`: nobody records an advance to themselves, and nobody reviews their own expense.
 * - `not_yours`: only the leader confirms an advance; only its author revises, submits or answers an expense.
 * - `done`: the advance was confirmed or voided already.
 * - `state`: the expense is not in a state that moves so.
 * - `category`: the category is archived or hidden for the season.
 * - `correction`: a correcting entry names an accepted original of its own team or season, in its currency,
 *   and only a correcting entry holds a negative amount.
 * - `future`: an expense is not spent in the future.
 * - `full`: an expense has six photographs of receipts at most (docs/slices/P3-02.md).
 * - `pending`: a reconciliation, or a season's close, waits on expenses or advances not yet decided
 *   (docs/slices/P3-04.md).
 * - `locked`: the team's money is held for its reconciliation.
 * - `closed`: the season's money is closed.
 */

export type FinanceErrorCode =
  | 'not_found'
  | 'invalid'
  | 'stale'
  | 'taken'
  | 'archived'
  | 'over_budget'
  | 'under_budget'
  | 'currency_fixed'
  | 'not_leader'
  | 'untold'
  | 'self'
  | 'not_yours'
  | 'done'
  | 'state'
  | 'category'
  | 'correction'
  | 'future'
  | 'full'
  | 'pending'
  | 'locked'
  | 'closed'
  // docs/slices/P4-09.md: a pack of photographs of the season the person asked is still waiting.
  | 'waiting';

const MESSAGES: Readonly<Record<FinanceErrorCode, string>> = {
  not_found: 'There is no such row of money within reach',
  invalid: 'The input does not pass',
  stale: 'The row has changed since it was read',
  taken: 'The name or the team is taken',
  archived: 'The money of an archived season does not change',
  over_budget: 'The allocations would pass the budget without a reason',
  under_budget: 'The total would fall below the allocations without a reason',
  currency_fixed: 'The currency of a budget with allocations or lines does not change',
  not_leader: 'An advance goes to a leader of its team',
  untold: 'An advance goes to a leader whose team is open to them',
  self: 'Nobody records an advance to themselves or reviews their own expense',
  not_yours: 'This is done by the leader or the author alone',
  done: 'The advance is confirmed or voided already',
  state: 'The expense is not in a state that moves so',
  category: 'The category is not used in this season',
  correction: 'A correcting entry does not fit what it corrects',
  future: 'An expense is not spent in the future',
  full: 'An expense has six photographs at most',
  pending: 'Expenses or advances are still waiting',
  locked: 'The team is held for its reconciliation',
  closed: "The season's money is closed",
  waiting: 'A pack of this season asked by this person is still waiting',
};

export class FinanceError extends Error {
  readonly code: FinanceErrorCode;
  readonly fields?: string[];

  constructor(code: FinanceErrorCode, fields?: string[]) {
    super(MESSAGES[code]);
    this.name = 'FinanceError';
    this.code = code;
    if (fields !== undefined) this.fields = fields;
  }
}

/** True when `error` is a `FinanceError`, of `code` when one is given. */
export function isFinanceError(error: unknown, code?: FinanceErrorCode): error is FinanceError {
  return error instanceof FinanceError && (code === undefined || error.code === code);
}

/** What the driver says of a refused statement: its SQLSTATE and the constraint it names. */
interface DatabaseRefusal {
  code?: unknown;
  constraint?: unknown;
}

/** The refusal each named guard of 0048_finance.sql stands for, with the field it names when one does. */
const GUARDS: Readonly<Record<string, [FinanceErrorCode, string?]>> = {
  money_archived: ['archived'],
  allocation_over: ['over_budget', 'reason'],
  budget_under: ['under_budget', 'reason'],
  budget_currency: ['currency_fixed', 'currency'],
  cash_advance_leader: ['not_leader', 'leader'],
  cash_advance_untold: ['untold', 'leader'],
  cash_advance_self: ['self'],
  cash_advance_confirm: ['not_yours'],
  cash_advance_done: ['done'],
  // 0068_money_guards.sql (hardening review H3, P3-01.1): a void in a context that does not reach
  // advances.record for the season, told as what is out of reach; unnamed, it was `invalid`.
  cash_advance_void_reach: ['not_found'],
  expense_author: ['not_yours'],
  expense_state: ['state'],
  expense_self: ['self'],
  expense_stale: ['stale'],
  expense_category: ['category', 'category'],
  expense_amount: ['correction', 'amount'],
  expense_currency: ['correction', 'currency'],
  expense_corrects: ['correction'],
  expense_date: ['future', 'spentOn'],
  expense_revision_note: ['invalid', 'note'],
  expense_event_note: ['invalid', 'note'],
  // docs/slices/P3-03.md: the rates and the conversions of 0052_exchange_rates.sql.
  fx_rate_date: ['invalid', 'day'],
  fx_rate_note: ['invalid', 'note'],
  fx_rate_replaces: ['stale'],
  expense_rate_fixed: ['state'],
  // 0051_receipts.sql (docs/slices/P3-02.md).
  receipt_place: ['not_found'],
  receipt_file_asset: ['not_found'],
  receipt_file_count: ['full', 'photo'],
  receipt_join: ['state'],
  // 0053_money_closing.sql (docs/slices/P3-04.md).
  reconciliation_leader: ['not_leader'],
  reconciliation_pending: ['pending'],
  reconciliation_state: ['state'],
  reconciliation_self: ['self'],
  team_reconciliation_note: ['invalid', 'note'],
  // 0097_cash_returned.sql: who received the cash that came back, and when.
  reconciliation_cash: ['invalid', 'receivedBy'],
  reconciliation_cash_self: ['invalid', 'receivedBy'],
  reconciliation_cash_by: ['invalid', 'receivedBy'],
  reconciliation_cash_on: ['invalid', 'receivedOn'],
  ledger_locked: ['locked'],
  money_closed: ['closed'],
  money_close_pending: ['pending'],
  // 0060_money_export_pack.sql (docs/slices/P4-09.md).
  money_pack_waiting: ['waiting'],
  money_pack_state: ['state'],
};

/** The field of a form each unique constraint or index of 0048 stands for. */
const TAKEN: Readonly<Record<string, string>> = {
  expense_category_name: 'nameEn',
  allocation_once: 'team',
  fx_rate_first: 'day',
  fx_rate_replaced_once: 'rate',
};

/**
 * The refusal a database error stands for, or nothing for one this module does not name: a named guard of
 * 0048 by its constraint, another check (`invalid`), a name or a team taken (`taken`), a missing row or row
 * security (`not_found`: what the context does not reach is not there for it), and a value the database
 * cannot read (`invalid`). The driver's message is never passed on.
 */
export function financeRefusalOf(error: unknown): FinanceError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const { code, constraint } = error as DatabaseRefusal;
  const name = typeof constraint === 'string' ? constraint : '';
  switch (code) {
    case '23514': {
      const guard = GUARDS[name];
      if (guard === undefined) return new FinanceError('invalid');
      const [refusal, field] = guard;
      return new FinanceError(refusal, field === undefined ? undefined : [field]);
    }
    case '23505': {
      const field = TAKEN[name];
      return new FinanceError('taken', field === undefined ? undefined : [field]);
    }
    case '23503':
    case '42501':
      return new FinanceError('not_found');
    default:
      return typeof code === 'string' && code.startsWith('22')
        ? new FinanceError('invalid')
        : undefined;
  }
}

/**
 * Runs `work` and turns a refusal of the database into a `FinanceError`; anything else is thrown on as it
 * came. The caller's transaction is rolled back by whoever opened it.
 */
export async function refusing<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw financeRefusalOf(error) ?? error;
  }
}
