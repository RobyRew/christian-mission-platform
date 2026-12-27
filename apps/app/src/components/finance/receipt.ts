/**
 * The receipt that waits for the reader beside the season's money (docs/slices/P1-23.md, picture 32): the one the address
 * names, or the one that waited longest, with its place among the others of their queue. It is read as an open expense is
 * (./expenses/load.ts), which records the read. What cannot be read leaves the page without it.
 */
import type { Actor } from '@platform/core/access/authorize';
import { normalId } from '@platform/core/access/scopes';
import type pg from 'pg';

import { asStaff } from '../../staff.ts';
import { type Around, aroundOf } from './expenses/board.ts';
import {
  loadDouble,
  loadOpened,
  type OpenedExpense,
  readAlike,
  type Where,
} from './expenses/load.ts';
import { refusalOf } from './refusal.ts';
import type { SeasonMoney } from './season.ts';

/** What the address of Money says of the receipt beside it. */
export const RECEIPT_PARAMETER = 'receipt';

export interface WaitingReceipt {
  opened: OpenedExpense;
  around: Around | undefined;
}

export async function loadReceipt(
  pool: pg.Pool,
  actor: Actor,
  money: Pick<SeasonMoney, 'queue' | 'season'>,
  url: URL,
  where: Where,
): Promise<WaitingReceipt | undefined> {
  const order = money.queue.map((each) => each.id);
  const asked = normalId(url.searchParams.get(RECEIPT_PARAMETER) ?? '');
  const id = order.find((each) => each === asked) ?? order[0];
  if (id === undefined) return undefined;
  try {
    const opened = await loadOpened(pool, actor, id, undefined, where);
    if (opened === undefined) return undefined;
    const alike = await asStaff(pool, actor, 'money.view', (client) =>
      readAlike(client, money.season.id),
    );
    return {
      opened: { ...opened, double: await loadDouble(pool, actor, alike.get(id), where) },
      around: aroundOf(order, id),
    };
  } catch (error) {
    refusalOf(error, where);
    return undefined;
  }
}
