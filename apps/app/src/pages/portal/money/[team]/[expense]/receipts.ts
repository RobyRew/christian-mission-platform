/**
 * A photograph added to an expense of a team in the portal (docs/slices/P3-02.md), behind `expenses.enter`
 * for the team the address names: `POST` multipart with the file in `photo`; the database takes it only from
 * the expense's author while it is revised, six at most. The answer leads back to the expense
 * (components/finance/receipts.ts).
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';

import { teamExpensePath } from '../../../../../components/finance/paths.ts';
import { receiveReceiptPhoto } from '../../../../../components/finance/receipts.ts';
import { bare } from '../../../../../components/showcase/pictures.ts';

export const prerender = false;

const ROUTE = '/portal/money/[team]/[expense]/receipts';

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined)
    throw new Error('A photograph of an expense was reached without an actor');
  const team = normalId(context.params['team'] ?? '');
  const expense = normalId(context.params['expense'] ?? '');
  if (team === undefined || expense === undefined) return bare(404);
  return receiveReceiptPhoto(context, {
    route: ROUTE,
    actor,
    expense,
    back: teamExpensePath(team, expense),
  });
}) satisfies APIRoute;
