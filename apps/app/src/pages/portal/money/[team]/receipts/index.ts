/**
 * A new capture of a receipt of one team in the portal (docs/slices/P3-02.md, FIN-07), behind
 * `expenses.enter` for the team the address names: `POST` multipart with the photograph in `photo` and the
 * code's text in `code`. The answer leads to the team's form of a new expense, filled from it
 * (components/finance/receipts.ts).
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';

import { teamNewExpensePath } from '../../../../../components/finance/paths.ts';
import { receiveCapture } from '../../../../../components/finance/receipts.ts';
import { bare } from '../../../../../components/showcase/pictures.ts';

export const prerender = false;

const ROUTE = '/portal/money/[team]/receipts';

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('A capture of a receipt was reached without an actor');
  const team = normalId(context.params['team'] ?? '');
  if (team === undefined) return bare(404);
  return receiveCapture(context, {
    route: ROUTE,
    actor,
    place: () => ({ season: null, team }),
    back: teamNewExpensePath(team),
    next: teamNewExpensePath(team),
  });
}) satisfies APIRoute;
