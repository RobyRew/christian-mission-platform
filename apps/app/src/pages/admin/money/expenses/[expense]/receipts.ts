/**
 * A photograph added to an expense in the control panel (docs/slices/P3-02.md), behind `expenses.enter` in
 * any place: `POST` multipart with the file in `photo`; the database takes it only from the expense's author
 * while it is revised, six at most. The answer leads back to the expense (components/finance/receipts.ts).
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';

import { expensePath } from '../../../../../components/finance/paths.ts';
import { receiveReceiptPhoto } from '../../../../../components/finance/receipts.ts';
import { bare } from '../../../../../components/showcase/pictures.ts';

export const prerender = false;

const ROUTE = '/admin/money/expenses/[expense]/receipts';

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined)
    throw new Error('A photograph of an expense was reached without an actor');
  const expense = normalId(context.params['expense'] ?? '');
  if (expense === undefined) return bare(404);
  return receiveReceiptPhoto(context, { route: ROUTE, actor, expense, back: expensePath(expense) });
}) satisfies APIRoute;
