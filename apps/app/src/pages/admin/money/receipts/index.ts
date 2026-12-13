/**
 * A new capture of a receipt in the control panel (docs/slices/P3-02.md, FIN-07), behind `expenses.enter` in
 * any place: `POST` multipart with the photograph in `photo`, the code's text in `code`, the season in
 * `season` and the team (or `pot`) in `team`; the database takes it only for a team or a season the reader
 * enters expenses for. The answer leads to the form of the new expense it fills
 * (components/finance/receipts.ts).
 */
import type { APIRoute } from 'astro';
import { normalId } from '@platform/core/access/scopes';

import { POT_FIELD } from '../../../../components/finance/actions.ts';
import { NEW_EXPENSE_PATH } from '../../../../components/finance/paths.ts';
import { type CapturePlace, receiveCapture } from '../../../../components/finance/receipts.ts';

export const prerender = false;

/** The route's pattern, the only name of the route a log line carries. */
const ROUTE = '/admin/money/receipts';

/** The season and the team the form names: the pot of the season, or a team. */
function placeOf(form: FormData): CapturePlace {
  const seasonField = form.get('season');
  const teamField = form.get('team');
  const season = typeof seasonField === 'string' ? (normalId(seasonField) ?? null) : null;
  if (teamField === POT_FIELD) return season === null ? undefined : { season, team: null };
  const team = typeof teamField === 'string' ? normalId(teamField) : undefined;
  return team === undefined ? undefined : { season, team };
}

export const POST = (async (context) => {
  const { actor } = context.locals.access;
  if (actor === undefined) throw new Error('A capture of a receipt was reached without an actor');
  const season = normalId(context.url.searchParams.get('season') ?? '');
  return receiveCapture(context, {
    route: ROUTE,
    actor,
    place: placeOf,
    back: NEW_EXPENSE_PATH,
    next: NEW_EXPENSE_PATH,
    keep: season === undefined ? undefined : { season },
  });
}) satisfies APIRoute;
