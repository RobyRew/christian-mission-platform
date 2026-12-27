/**
 * What the posts of the review queue, the reconciliations and the season's close do (docs/slices/P3-04.md):
 * each reads its form, calls one rule of `@platform/season/finance/*` in a transaction under the permission
 * the move asks, and gives the `?done=` the page leads back with. The database refuses whatever the reader
 * may not do; nothing here decides access.
 */
import type { Actor } from '@platform/core/access/authorize';
import { isPlain, authorize } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { FinanceError } from '@platform/season/finance/errors';
import { type Decision, DECISIONS, reviewExpense } from '@platform/season/finance/expenses';
import { readDay } from '@platform/season/finance/money';
import {
  type CashReceived,
  closeReconciliation,
  closeSeasonMoney,
  confirmReconciliation,
  returnReconciliation,
  reviewReconciliation,
} from '@platform/season/finance/reconciliation';
import type { Queryable } from '@platform/db/context';
import type pg from 'pg';

import { asOwn } from '../../../applicant.ts';
import { asStaff } from '../../../staff.ts';

/** The version a form names, or `stale` for one that names none: the page is read again. */
function expectedOf(form: URLSearchParams): number {
  const value = Number(form.get('expected') ?? '');
  if (!Number.isInteger(value) || value < 1) throw new FinanceError('stale');
  return value;
}

/** The decision a form names, or `invalid` on `decision`. */
function decisionOf(form: URLSearchParams): Decision {
  const value = form.get('decision');
  const found = DECISIONS.find((each) => each === value);
  if (found === undefined) throw new FinanceError('invalid', ['decision']);
  return found;
}

/**
 * A decision of a reviewer on expense `id` (FIN-09), in a context made for `expenses.review`: accept, query
 * with a question, reject with a reason. Gives `review.<decision>`.
 */
export async function performReviewDecision(
  client: Queryable,
  id: string,
  form: URLSearchParams,
): Promise<string> {
  const decision = decisionOf(form);
  await reviewExpense(client, {
    expense: id,
    expected: expectedOf(form),
    decision,
    note: form.get('note'),
  });
  return `review.${decision}`;
}

/**
 * Who received the cash a team gave back, and on which day, as the sheet that closes the team asks them; nothing for a
 * team that gives none back, whose sheet has neither field.
 */
function cashOf(form: URLSearchParams): CashReceived | null {
  const [by, on] = [form.get('receivedBy'), form.get('receivedOn')];
  if (by === null && on === null) return null;
  const faults: string[] = [];
  const person = normalId(by ?? '');
  if (person === undefined) faults.push('receivedBy');
  let day: string | undefined;
  try {
    day = readDay(on, 'receivedOn');
  } catch (error) {
    if (!(error instanceof FinanceError)) throw error;
    faults.push('receivedOn');
  }
  if (person === undefined || day === undefined) throw new FinanceError('invalid', faults);
  return { by: person, on: day };
}

/**
 * A move of team `team`'s reconciliation from the control panel (FIN-11): `reconcile.review` under
 * `expenses.review`, `reconcile.close` under `reconciliation.close`, `reconcile.return` under the first of
 * the two the reader holds plainly for the season. Gives the action's name.
 */
export async function performReconciliationAction(
  pool: pg.Pool,
  actor: Actor,
  team: string,
  season: string,
  form: URLSearchParams,
): Promise<string> {
  const action = form.get('action');
  const expected = expectedOf(form);
  switch (action) {
    case 'reconcile.review':
      await asStaff(pool, actor, 'expenses.review', (client) =>
        reviewReconciliation(client, { team, expected, note: form.get('note') }),
      );
      return action;
    case 'reconcile.close': {
      const cash = cashOf(form);
      await asStaff(pool, actor, 'reconciliation.close', (client) =>
        closeReconciliation(client, { team, expected, cash }),
      );
      return action;
    }
    case 'reconcile.return': {
      const permission = isPlain(authorize(actor, 'expenses.review', { season }))
        ? 'expenses.review'
        : 'reconciliation.close';
      await asStaff(pool, actor, permission, (client) =>
        returnReconciliation(client, { team, expected, note: form.get('note') }),
      );
      return action;
    }
    default:
      throw new FinanceError('invalid', ['action']);
  }
}

/**
 * A leader confirms team `team`'s reconciliation in the portal, in their own context: a first confirmation,
 * or again after it was sent back (the form then names the version read). Gives `reconcile.confirm`.
 */
export async function performConfirm(
  pool: pg.Pool,
  person: string,
  team: string,
  form: URLSearchParams,
): Promise<string> {
  const written = form.get('expected') ?? '';
  const expected = written === '' ? null : expectedOf(form);
  await asOwn(pool, person, (client) => confirmReconciliation(client, { team, expected }));
  return 'reconcile.confirm';
}

/**
 * The close of a season's money (the slice's choice 6), in a context made for `reconciliation.close`, with an
 * optional note. Gives `season.close`.
 */
export async function performSeasonClose(
  client: Queryable,
  form: URLSearchParams,
): Promise<string> {
  await closeSeasonMoney(client, { season: form.get('season') ?? '', note: form.get('note') });
  return 'season.close';
}
