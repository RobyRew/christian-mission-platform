/**
 * What waits for a review (docs/slices/P3-04.md): the queue under `expenses.review`, plainly or under
 * `entered_by_treasurer` (`asStaffHolding`), and what a reader may do with a sum a leader confirmed. The season's teams
 * and their closing are in ../season.ts, a leader's own team in ../leader.ts. The rules are `@platform/season/finance/*`;
 * what a reader may do here only decides whether a form is drawn: each post is guarded on its own, and the database
 * decides.
 */
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import { listCategories } from '@platform/season/finance/categories';
import { FinanceError } from '@platform/season/finance/errors';
import { readExpense } from '@platform/season/finance/expenses';
import { chosenMoneySeason, type MoneySeason } from '@platform/season/finance/money';
import type { TeamLedger } from '@platform/season/finance/reconciliation';
import {
  listReviewQueue,
  listReviewSeasons,
  type WaitingExpense,
} from '@platform/season/finance/review';
import type { Locale, Translate } from '@platform/i18n';
import type pg from 'pg';

import { asStaffHolding } from '../../../staff.ts';
import { expenseName, moneyText } from '../words.ts';

/** The seasons a page may show and the one it shows. */
export interface SeasonChoice {
  seasons: MoneySeason[];
  season: MoneySeason | undefined;
}

export interface ReviewQueue extends SeasonChoice {
  queue: WaitingExpense[];
}

/**
 * The submitted expenses of the season `asked` names that the reader reviews and did not write, under
 * `expenses.review` as the reader holds it: which of the season's expenses wait for them, and since when.
 */
export async function loadReviewQueue(
  pool: pg.Pool,
  actor: Actor,
  asked: string | null,
): Promise<ReviewQueue> {
  return asStaffHolding(
    pool,
    actor,
    'expenses.review',
    ['entered_by_treasurer'],
    async (client) => {
      const seasons = await listReviewSeasons(client);
      const season = chosenMoneySeason(seasons, asked);
      if (season === undefined) {
        return { seasons, season, queue: [] };
      }
      return { seasons, season, queue: await listReviewQueue(client, season.id, actor.person) };
    },
  );
}

/**
 * The expense a decision was about, in the words of the line that says it was taken: its name and its amount.
 * Read in the reader's own reach, as the address that names it may be anyone's; nothing for one out of it.
 */
export async function decidedText(
  pool: pg.Pool,
  actor: Actor,
  t: Translate,
  locale: Locale,
  asked: string | null,
): Promise<string | undefined> {
  const id = normalId(asked ?? '');
  if (id === undefined) return undefined;
  try {
    return await asStaffHolding(
      pool,
      actor,
      'expenses.review',
      ['entered_by_treasurer'],
      async (client) => {
        const { season, current } = await readExpense(client, id);
        const name = expenseName(t, locale, await listCategories(client, season), current);
        return `${name}, ${moneyText(locale, current.money)}`;
      },
    );
  } catch (error) {
    if (error instanceof FinanceError) return undefined;
    throw error;
  }
}

/**
 * The forms a reader of a team's reconciliation may use, from its state, the reader's ways and who
 * confirmed it: nobody reviews or closes what they confirmed (the slice's choice 5).
 */
export function reconciliationChoices(
  ledger: TeamLedger,
  person: string,
  ways: { review: boolean; close: boolean; open: boolean },
): { canReview: boolean; canClose: boolean; canReturn: boolean } {
  const held = ledger.reconciliation;
  const other = held !== null && held.confirmedBy !== person;
  const state = held?.state;
  return {
    canReview: ways.open && other && ways.review && state === 'confirmed',
    canClose: ways.open && other && ways.close && state === 'reviewed',
    canReturn:
      ways.open &&
      other &&
      (ways.review || ways.close) &&
      (state === 'confirmed' || state === 'reviewed'),
  };
}
