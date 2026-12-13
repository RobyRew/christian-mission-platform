/**
 * One photograph of a receipt in the control panel (docs/slices/P3-02.md), behind `money.view` in any place:
 * `GET` answers it to a reader whose reach holds it (its expense's readers, or its maker before it joins
 * one), an image as its WebP copy and a PDF as itself; 404 otherwise (components/finance/receipts.ts).
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';

import { serveReceipt } from '../../../../components/finance/receipts.ts';
import { bare } from '../../../../components/showcase/pictures.ts';

export const prerender = false;

const ROUTE = '/admin/money/receipts/[receipt]';

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined)
    throw new Error('A photograph of a receipt was reached without an actor');
  const receipt = normalId(context.params['receipt'] ?? '');
  if (receipt === undefined) return bare(404);
  return serveReceipt(context, { route: ROUTE, actor, receipt });
}) satisfies APIRoute;
