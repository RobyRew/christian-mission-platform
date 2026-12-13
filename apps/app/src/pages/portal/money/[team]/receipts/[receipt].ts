/**
 * One photograph of a receipt of a team in the portal (docs/slices/P3-02.md), behind `money.view` for the
 * team the address names: `GET` answers it when it is of that team and the reader's reach holds it, an image
 * as its WebP copy and a PDF as itself; 404 otherwise (components/finance/receipts.ts).
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';

import { serveReceipt } from '../../../../../components/finance/receipts.ts';
import { bare } from '../../../../../components/showcase/pictures.ts';

export const prerender = false;

const ROUTE = '/portal/money/[team]/receipts/[receipt]';

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined)
    throw new Error('A photograph of a receipt was reached without an actor');
  const team = normalId(context.params['team'] ?? '');
  const receipt = normalId(context.params['receipt'] ?? '');
  if (team === undefined || receipt === undefined) return bare(404);
  return serveReceipt(context, { route: ROUTE, actor, receipt, team });
}) satisfies APIRoute;
