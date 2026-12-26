/**
 * The saved views of the staff table of applications (docs/slices/P1-S4.md; APL-15; P1-13 decision 27). A
 * view is the table's address without its page (`savedQuery`), under a name, for its owner alone or shared
 * with everyone who holds the table's permission. Each function runs on a client whose transaction carries a
 * context made for `applications.read`: the database gives the owner their own views and everyone the shared
 * ones, and lets only the owner write theirs (0046_newsletter_box_saved_views.sql).
 *
 * Raw SQL with bound values only. A refusal is a `ViewError` that names its reason and never a value.
 */
import type { Queryable } from '@platform/db/context';
import { charCount, normaliseText } from '@platform/forms/text';

import { savedQuery, type View, viewOf } from './view.ts';

/** The screens a view may be of. */
export const VIEW_SCREENS = ['applications'] as const;
export type ViewScreen = (typeof VIEW_SCREENS)[number];

/** The longest name of a view, in code points. */
export const VIEW_NAME_MOST = 80;
/** The most views one person keeps of one screen. */
export const VIEWS_PER_PERSON = 50;
/** The longest saved address, in characters (decision 27 of P1-13). */
export const VIEW_QUERY_MOST = 2_000;

/**
 * - `name`: the name is empty, too long, or holds a control character or markup.
 * - `taken`: the person has a view of that name already (names compare without case).
 * - `limit`: the person keeps `VIEWS_PER_PERSON` views of the screen.
 * - `query`: the view's address is longer than `VIEW_QUERY_MOST`.
 * - `not_found`: no view of the person's own by that id.
 */
export const VIEW_ERROR_REASONS = ['name', 'taken', 'limit', 'query', 'not_found'] as const;
export type ViewErrorReason = (typeof VIEW_ERROR_REASONS)[number];

export class ViewError extends Error {
  readonly reason: ViewErrorReason;

  constructor(reason: ViewErrorReason) {
    super(`Saved view ${reason}`);
    this.name = 'ViewError';
    this.reason = reason;
  }
}

/** One view as a screen lists it. */
export interface SavedView {
  id: string;
  name: string;
  /** The table's address without its page, as `savedQuery` writes it. */
  query: string;
  /** The view as the screen reads its address. */
  view: View;
  shared: boolean;
  /** Whether the reader owns it: only then may they rename or remove it. */
  own: boolean;
  updatedAt: Date;
}

/** A name as typed, normalised (P-91) and held to 1 to `VIEW_NAME_MOST` code points; else `name`. */
export function viewName(value: unknown): string {
  if (typeof value !== 'string') throw new ViewError('name');
  const normalised = normaliseText(value, false);
  if ('error' in normalised) throw new ViewError('name');
  const name = normalised.text;
  if (name === '' || charCount(name) > VIEW_NAME_MOST) throw new ViewError('name');
  return name;
}

/** The address a view is saved under: `savedQuery`, held to `VIEW_QUERY_MOST` characters. */
export function viewAddressOf(view: View): string {
  const query = savedQuery(view);
  if (query.length > VIEW_QUERY_MOST) throw new ViewError('query');
  return query;
}

/** How many filters narrow `view`: the season, the church and the group count one each, a list one per item. */
export function filterCount(view: View): number {
  return (
    (view.season === undefined ? 0 : 1) +
    (view.church === undefined ? 0 : 1) +
    (view.show === undefined ? 0 : 1) +
    [view.status, view.region, view.country, view.age, view.flag, view.missing ?? []].reduce(
      (sum, list) => sum + list.length,
      0,
    )
  );
}

function rowsOf<R>(result: unknown): R[] {
  return (result as { rows: R[] }).rows;
}

/** The SQLSTATE of a failure, or undefined. */
function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined;
}

/** The views of `screen` the context reads: the reader's own first, then the shared ones, each by name. */
export async function listViews(
  client: Queryable,
  screen: ViewScreen = 'applications',
): Promise<SavedView[]> {
  const rows = rowsOf<{
    id: string;
    name: string;
    query: string;
    shared: boolean;
    own: boolean;
    updated_at: Date;
  }>(
    await client.query(
      `select id::text as id, name, query, shared, owner_id = ctx_person() as own, updated_at
         from saved_view
        where screen = $1
        order by owner_id = ctx_person() desc, lower(name), id`,
      [screen],
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    query: row.query,
    view: viewOf(new URLSearchParams(row.query)),
    shared: row.shared,
    own: row.own,
    updatedAt: row.updated_at,
  }));
}

/** Saves `view` under `name` for the acting person, shared or not. Gives the new view's id. */
export async function saveView(
  client: Queryable,
  input: { screen?: ViewScreen; name: unknown; view: View; shared: boolean },
): Promise<string> {
  const screen = input.screen ?? 'applications';
  const name = viewName(input.name);
  const query = viewAddressOf(input.view);
  const [held] = rowsOf<{ count: number }>(
    await client.query(
      `select count(*)::int as count from saved_view where screen = $1 and owner_id = ctx_person()`,
      [screen],
    ),
  );
  if ((held?.count ?? 0) >= VIEWS_PER_PERSON) throw new ViewError('limit');
  try {
    const [made] = rowsOf<{ id: string }>(
      await client.query(
        `insert into saved_view (owner_id, screen, query, name, shared)
         values (ctx_person(), $1, $2, $3, $4)
         returning id::text as id`,
        [screen, query, name, input.shared],
      ),
    );
    if (made === undefined) throw new ViewError('not_found');
    return made.id;
  } catch (error) {
    if (codeOf(error) === '23505') throw new ViewError('taken');
    throw error;
  }
}

/** Renames one of the acting person's views, and shares it or keeps it to them. */
export async function changeView(
  client: Queryable,
  input: { id: string; name: unknown; shared: boolean },
): Promise<void> {
  const name = viewName(input.name);
  let changed: number;
  try {
    const result = await client.query(
      `update saved_view set name = $2, shared = $3, updated_at = now()
        where id::text = $1 and owner_id = ctx_person()`,
      [input.id, name, input.shared],
    );
    changed = (result as { rowCount: number | null }).rowCount ?? 0;
  } catch (error) {
    if (codeOf(error) === '23505') throw new ViewError('taken');
    throw error;
  }
  if (changed === 0) throw new ViewError('not_found');
}

/** Removes one of the acting person's views. */
export async function removeView(client: Queryable, id: string): Promise<void> {
  const result = await client.query(
    `delete from saved_view where id::text = $1 and owner_id = ctx_person()`,
    [id],
  );
  if (((result as { rowCount: number | null }).rowCount ?? 0) === 0) {
    throw new ViewError('not_found');
  }
}
