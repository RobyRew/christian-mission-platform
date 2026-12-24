/**
 * Whether the reading of a receipt captured for a team is still awaited (docs/slices/P3-02.md, "The reading
 * service"), behind `expenses.enter` for the team the address names: `GET` answers it to who captured it,
 * 404 to anyone else (components/finance/receipts.ts).
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';

import { serveReading } from '../../../../../components/finance/receipts.ts';
import { bare } from '../../../../../components/showcase/pictures.ts';

export const prerender = false;

const ROUTE = '/portal/money/[team]/captures/[capture]';

export const GET = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('A reading of a receipt was reached without an actor');
  const team = normalId(context.params['team'] ?? '');
  const capture = normalId(context.params['capture'] ?? '');
  if (team === undefined || capture === undefined) return bare(404);
  return serveReading(context, { route: ROUTE, actor, capture, team });
}) satisfies APIRoute;
